// AI経由インポートのテスト — 依存パッケージなし
// index.html から extractAiJson / normalizeAiDonation / matchMunicipality /
// isDuplicateDonation と、ワンストップ申請先の確認済みデータ・判定
// （ONESTOP_PORTALS / normalizeDonationSite / lookupOneStopPortal）の
// 本物のコードを抜き出して実行する。
// 使い方: node tests/ai-import-check.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import vm from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(root, "index.html"), "utf8");

let failures = 0;
function check(name, ok, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
}
function eq(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// --- index.html から純粋関数ブロックを抜き出す ---
// extractAiJson から isDuplicateDonation までは連続して置いてある。
// 正規表現リテラル内の中括弧があるため、中括弧の対応では切り出さない。
const blockStart = html.indexOf("function extractAiJson(");
const blockEnd = html.indexOf("var aiPreviewItems=", blockStart);
if (blockStart === -1 || blockEnd === -1) throw new Error("AI import function block not found");
const ctx = vm.createContext({ JSON, Date, Math, String, Array, Object, isFinite, parseFloat });
const api = vm.runInContext(
  html.slice(blockStart, blockEnd) +
    "\n({ extractAiJson, normalizeAiDonation, matchMunicipality, isDuplicateDonation });",
  ctx,
);
const { extractAiJson, normalizeAiDonation, matchMunicipality, isDuplicateDonation } = api;

// --- 自治体データ（本物）を抜き出す ---
const muniStart = html.indexOf("var MUNICIPALITIES=");
const muniEnd = html.indexOf("};", muniStart);
const MUNICIPALITIES = vm.runInContext(
  "(" + html.slice(muniStart + "var MUNICIPALITIES=".length, muniEnd + 1) + ")",
  vm.createContext({}),
);
check("municipality data extracted", Object.keys(MUNICIPALITIES).length === 47);

// --- extractAiJson: 配列そのまま ---
const sample = [
  { municipality: "熊本県球磨村", date: "2026-09-05", amount: 15500, site: "楽天ふるさと納税", gift: "シカ肉" },
  { municipality: "北海道大樹町", date: "2026-12-05", amount: 10000, site: null, gift: "アイスセット" },
];
check("plain JSON array", eq(extractAiJson(JSON.stringify(sample)), sample));

// --- extractAiJson: コードブロック付き ---
const fenced = "```json\n" + JSON.stringify(sample, null, 2) + "\n```";
check("code-fenced JSON", eq(extractAiJson(fenced), sample));

// --- extractAiJson: 前後に説明文あり ---
const withProse =
  "メールから抽出しました。結果は以下のとおりです。\n" +
  JSON.stringify(sample) +
  "\n以上、2件です。他に必要な情報があれば教えてください。";
check("JSON with prose before/after", eq(extractAiJson(withProse), sample));

// --- extractAiJson: 単一オブジェクト ---
const single = { municipality: "島根県浜田市", date: "2026-12-05", amount: 12000, site: "ふるまど", gift: null };
check("single object", eq(extractAiJson(JSON.stringify(single)), single));
check("single object in prose", eq(extractAiJson("こちらです: " + JSON.stringify(single)), single));

// --- extractAiJson: 末尾カンマ ---
check(
  "trailing commas tolerated",
  eq(extractAiJson('[{"municipality":"熊本県球磨村","amount":15500,},]'), [
    { municipality: "熊本県球磨村", amount: 15500 },
  ]),
);

// --- extractAiJson: 説明文中の無関係なJSONより寄付JSONを優先 ---
const mixed = '形式は {"key": "value"} です。\n' + JSON.stringify(sample);
check("donation JSON wins over unrelated JSON", eq(extractAiJson(mixed), sample));

// --- extractAiJson: 壊れたJSON・JSONなし ---
check("broken JSON returns null", extractAiJson('[{"municipality":"熊本県球磨村","amount":]') === null);
check("no JSON returns null", extractAiJson("寄付は2件ありました。") === null);
check("empty text returns null", extractAiJson("") === null);
check("unrelated JSON only returns null", extractAiJson('{"key":"value"}') === null);

// --- normalizeAiDonation ---
check(
  "normalize full item",
  eq(normalizeAiDonation(sample[0]), {
    municipality: "熊本県球磨村",
    date: "2026-09-05",
    amount: 15500,
    site: "楽天ふるさと納税",
    gift: "シカ肉",
    problems: [],
  }),
);
check(
  "normalize string amount with comma/yen",
  normalizeAiDonation({ municipality: "熊本県球磨村", amount: "15,500円" }).amount === 15500,
);
check(
  "normalize slash date",
  normalizeAiDonation({ municipality: "x", amount: 1000, date: "2026/9/5" }).date === "2026-09-05",
);
check(
  "normalize Japanese date",
  normalizeAiDonation({ municipality: "x", amount: 1000, date: "2026年9月5日" }).date === "2026-09-05",
);
check(
  "missing date is empty, not a problem",
  eq(normalizeAiDonation({ municipality: "x", amount: 1000, date: null }), {
    municipality: "x",
    date: "",
    amount: 1000,
    site: null,
    gift: null,
    problems: [],
  }),
);
check(
  "invalid date flagged",
  normalizeAiDonation({ municipality: "x", amount: 1000, date: "2026-13-40" }).problems.includes("date"),
);
check(
  "missing amount flagged",
  normalizeAiDonation({ municipality: "x", amount: null }).problems.includes("amount"),
);
check(
  "missing municipality flagged",
  normalizeAiDonation({ amount: 1000 }).problems.includes("municipality"),
);

// --- matchMunicipality ---
check(
  "match pref+name",
  eq(matchMunicipality("熊本県球磨村", MUNICIPALITIES), {
    status: "matched",
    pref: "熊本県",
    name: "球磨村",
    display: "熊本県 球磨村",
  }),
);
check("match pref+space+name", matchMunicipality("熊本県 球磨村", MUNICIPALITIES).display === "熊本県 球磨村");
check("match short pref", matchMunicipality("熊本球磨村", MUNICIPALITIES).display === "熊本県 球磨村");
check("match unique name only", matchMunicipality("球磨村", MUNICIPALITIES).display === "熊本県 球磨村");
check("match with ward suffix", matchMunicipality("神奈川県横浜市港北区", MUNICIPALITIES).display === "神奈川県 横浜市");
check("match town hall suffix stripped", matchMunicipality("熊本県球磨村役場", MUNICIPALITIES).display === "熊本県 球磨村");
{
  const amb = matchMunicipality("府中市", MUNICIPALITIES);
  check(
    "same-name municipality is ambiguous",
    amb.status === "ambiguous" &&
      amb.candidates.map((c) => c.display).sort().join(",") === "広島県 府中市,東京都 府中市",
    JSON.stringify(amb),
  );
}
check("match ambiguous resolved by pref", matchMunicipality("東京都府中市", MUNICIPALITIES).display === "東京都 府中市");
check("unmatched name", matchMunicipality("存在しない市", MUNICIPALITIES).status === "unmatched");
check("empty name unmatched", matchMunicipality("", MUNICIPALITIES).status === "unmatched");

// --- isDuplicateDonation ---
const existing = [
  { name: "熊本県 球磨村", amount: 15500, date: "2026-09-05" },
  { name: "北海道 大樹町", amount: 10000, date: "" },
];
check(
  "duplicate: same name/amount/date",
  isDuplicateDonation({ name: "熊本県 球磨村", amount: 15500, date: "2026-09-05" }, existing),
);
check(
  "not duplicate: different date",
  !isDuplicateDonation({ name: "熊本県 球磨村", amount: 15500, date: "2026-12-05" }, existing),
);
check(
  "not duplicate: different amount",
  !isDuplicateDonation({ name: "熊本県 球磨村", amount: 10000, date: "2026-09-05" }, existing),
);
check(
  "possible duplicate: candidate date missing",
  isDuplicateDonation({ name: "熊本県 球磨村", amount: 15500, date: "" }, existing),
);
check(
  "possible duplicate: existing date missing",
  isDuplicateDonation({ name: "北海道 大樹町", amount: 10000, date: "2026-12-05" }, existing),
);

// --- プロンプト生成（本物のコードを抜き出して実行） ---
const promptStart = html.indexOf("function aiPromptFieldLines(");
const promptEnd = html.indexOf("function extractAiJson(", promptStart);
if (promptStart === -1 || promptEnd === -1) throw new Error("AI prompt function block not found");
const prompts = vm.runInContext(
  html.slice(promptStart, promptEnd) + "\n({ aiMailConnectedPrompt, aiPastePrompt });",
  vm.createContext({}),
);
const mailPrompt = prompts.aiMailConnectedPrompt(2026);
const mailPromptOtherYear = prompts.aiMailConnectedPrompt(2025);
const pastePrompt = prompts.aiPastePrompt();
check("mail prompt asks AI to search its mailbox", mailPrompt.includes("あなたの接続しているメールから、ふるさと納税の寄付完了メールを検索してください"));
check("mail prompt targets the selected year", mailPrompt.includes("対象は2026年分（2026年1月1日〜2026年12月31日の寄付）"));
check("mail prompt year follows selection", mailPromptOtherYear.includes("対象は2025年分") && !mailPromptOtherYear.includes("対象は2026年分"));
for (const term of ["ふるさと納税 寄付完了", "受領証明書", "楽天ふるさと納税", "さとふる", "ふるなび"]) {
  check(`mail prompt search example: ${term}`, mailPrompt.includes(term));
}
check("mail prompt asks for all donations found", mailPrompt.includes("見つけた全件をJSON配列で出力する"));
check("mail prompt merges duplicate emails", mailPrompt.includes("は1件にまとめる"));
check("mail prompt excludes unconfirmed donations", mailPrompt.includes("寄付完了が確認できないもの") && mailPrompt.includes("は含めない"));
check("mail prompt empty result is []", mailPrompt.includes("[] だけを出力する"));
check("paste prompt asks to process pasted email", pastePrompt.includes("次に貼るメール本文を処理してください"));
for (const [label, prompt] of [["mail", mailPrompt], ["paste", pastePrompt]]) {
  check(`${label} prompt asks JSON array only`, prompt.includes("出力はJSON配列のみ"));
  check(`${label} prompt forbids guessing`, prompt.includes("推測せずnull"));
  check(`${label} prompt forbids municipality codes`, prompt.includes("自治体コードは出力しない"));
  check(`${label} prompt amount is donation amount`, prompt.includes("ポイント利用や割引後の支払額ではない"));
  for (const field of ["municipality", "date", "amount", "site", "gift"]) {
    check(`${label} prompt includes ${field}`, prompt.includes(`- ${field}:`));
  }
}

// --- ワンストップ申請先の自動設定（確認済みデータのみ） ---
const portalStart = html.indexOf("var ONESTOP_PORTALS=");
const portalEnd = html.indexOf("var fPref=", portalStart);
if (portalStart === -1 || portalEnd === -1) throw new Error("one-stop portal block not found");
const portalApi = vm.runInContext(
  html.slice(portalStart, portalEnd) +
    "\n({ ONESTOP_PORTALS, normalizeDonationSite, lookupOneStopPortal });",
  vm.createContext({}),
);
const { ONESTOP_PORTALS, normalizeDonationSite, lookupOneStopPortal } = portalApi;
check("verified portal entries embedded: 229", ONESTOP_PORTALS.length === 229);
check(
  "verified portal municipalities embedded: 225",
  new Set(ONESTOP_PORTALS.map((e) => e.city_code)).size === 225,
);
check(
  "every portal entry keeps source and checked date",
  ONESTOP_PORTALS.every((e) => e.source_url && e.checked_at && e.candidates.length >= 1),
);
check(
  "portal data source noted in code",
  html.includes("furusato-onestop-api/data/onestop.json") && html.includes("unverified pending candidates are intentionally not included"),
);

// 寄付サイト名の正規化：確実なものだけ
check("site normalize rakuten", normalizeDonationSite("楽天ふるさと納税") === "rakuten");
check("site normalize rakuten key", normalizeDonationSite("rakuten") === "rakuten");
check("site normalize satofull", normalizeDonationSite("さとふる") === "satofull");
check("site normalize yahoo", normalizeDonationSite("Yahoo!ふるさと納税") === "yahoo");
check("site normalize yahoo fullwidth", normalizeDonationSite("Yahoo！ふるさと納税") === "yahoo");
check("site normalize mymegaphone", normalizeDonationSite("マイメガホン") === "mymegaphone");
check("site normalize null", normalizeDonationSite(null) === null);
check("site normalize empty", normalizeDonationSite("") === null);
check("site normalize bare rakuten not guessed", normalizeDonationSite("楽天") === null);
check("site normalize rakuten market not guessed", normalizeDonationSite("楽天市場") === null);
check("site normalize portal name is not a site", normalizeDonationSite("ふるまど") === null);

// 一意に決まる組み合わせは自動設定
for (const [display, site, portal] of [
  ["熊本県 玉東町", "楽天ふるさと納税", "自治体マイページ"],
  ["熊本県 球磨村", "楽天ふるさと納税", "自治体マイページ"],
  ["北海道 えりも町", "楽天ふるさと納税", "ふるまど"],
  ["北海道 大樹町", "楽天ふるさと納税", "ふるさとPASS"],
  ["島根県 浜田市", "楽天ふるさと納税", "ふるまど"],
  ["静岡県 磐田市", "楽天ふるさと納税", "ふるさとPASS"],
  ["静岡県 磐田市", "さとふる", "さとふるアプリdeワンストップ申請"],
  ["静岡県 磐田市", "マイメガホン", "自治体マイページ"],
  ["群馬県 太田市", "さとふる", "さとふるアプリdeワンストップ申請"],
  ["群馬県 太田市", "Yahoo!ふるさと納税", "Yahoo!ショッピングアプリでワンストップ電子申請"],
  // 政令指定都市は市レベルで保持し、区名は市に変換して引く
  ["福岡県 福岡市", "楽天ふるさと納税", "ふるまど"],
  ["福岡県 福岡市博多区", "楽天ふるさと納税", "ふるまど"],
  ["愛知県 名古屋市中区", "楽天ふるさと納税", "自治体マイページ"],
  ["神奈川県 川崎市川崎区", "楽天ふるさと納税", "ふるまど"],
  ["埼玉県 さいたま市浦和区", "楽天ふるさと納税", "自治体マイページ"],
]) {
  const r = lookupOneStopPortal(display, site);
  check(`portal auto: ${display} x ${site}`, r.status === "auto" && r.portal === portal, JSON.stringify(r));
}
check(
  "portal auto keeps checked date",
  lookupOneStopPortal("熊本県 球磨村", "楽天ふるさと納税").checkedAt === "2026-12-13",
);

// 候補が複数ある場合は推測しない
{
  const r = lookupOneStopPortal("群馬県 太田市", "楽天ふるさと納税");
  check(
    "portal multiple candidates not guessed",
    r.status === "multiple" && r.portal === "" &&
      eq(r.candidates, ["自治体マイページ", "ふるさとPASS"]),
    JSON.stringify(r),
  );
}

// データに無い組み合わせ・site不明は自動設定しない
check(
  "portal unknown municipality",
  eq(lookupOneStopPortal("新潟県 新潟市", "楽天ふるさと納税"),
    { status: "unknown", portal: "", candidates: [], reason: "no-data" }),
);
check(
  "portal unknown site combination",
  lookupOneStopPortal("静岡県 磐田市", "Yahoo!ふるさと納税").reason === "no-data",
);
check(
  "portal site null not guessed",
  lookupOneStopPortal("熊本県 球磨村", null).reason === "site-unknown",
);
check(
  "portal site variant not guessed",
  lookupOneStopPortal("熊本県 球磨村", "楽天").reason === "site-unknown",
);
check(
  "portal municipality unresolved",
  lookupOneStopPortal("", "楽天ふるさと納税").reason === "municipality-unknown",
);

// 区レベルの直接エントリがあれば市レベルより優先する（将来の例外用）
{
  ONESTOP_PORTALS.push({
    city_code: "40132", prefecture: "福岡県", municipality: "福岡市博多区",
    donation_site: "rakuten", candidates: ["自治体マイページ"],
    checked_at: "2026-12-24", source_url: "https://example.invalid/",
  });
  const direct = lookupOneStopPortal("福岡県 福岡市博多区", "楽天ふるさと納税");
  check("portal ward direct entry wins over city", direct.status === "auto" && direct.portal === "自治体マイページ", JSON.stringify(direct));
  const viaCity = lookupOneStopPortal("福岡県 福岡市東区", "楽天ふるさと納税");
  check("portal other ward falls back to city", viaCity.status === "auto" && viaCity.portal === "ふるまど", JSON.stringify(viaCity));
  ONESTOP_PORTALS.pop();
}

// 候補の窓口はすべて申請窓口プルダウンの選択肢にある（保存形式 portal に入る）
for (const e of ONESTOP_PORTALS) {
  for (const c of e.candidates) {
    check(`portal option exists: ${c}`, html.includes(`<option value="${c}">`));
  }
}
check("preview auto portal message exists", html.includes("申請先を自動設定しました"));
check("preview multiple portal message exists", html.includes("申請先の候補が複数あります"));
check("manual form donation site select exists", html.includes('id="fDonationSite"') && html.includes('for="fDonationSite"'));

// --- UI の静的チェック ---
check("AI import details section exists", html.includes('id="aiImportBox"'));
check("mail-connected prompt copy button exists", html.includes('id="aiMailPromptCopyBtn"') && html.includes("メール接続AI用プロンプトをコピー"));
check("paste prompt copy button exists", html.includes('id="aiPromptCopyBtn"') && html.includes("メールを貼る用プロンプトをコピー"));
check(
  "mail-connected method shown before paste method",
  html.indexOf('id="aiMailPromptCopyBtn"') !== -1 &&
    html.indexOf('id="aiMailPromptCopyBtn"') < html.indexOf('id="aiPromptCopyBtn"'),
);
check("paste method is collapsed", html.includes('<details class="ai-import-sub" id="aiPastePromptBox">'));
check("mail prompt uses selected year", html.includes("aiMailConnectedPrompt(selectedYear)"));
check("paste textarea labelled", /<label for="aiImportText">/.test(html));
check("preview area exists", html.includes('id="aiPreview"') && html.includes('id="aiPreviewRows"'));

// --- 結果フィードバックとスクロール ---
check(
  "result message sits directly above preview",
  html.indexOf('id="aiImportMsg"') !== -1 &&
    html.indexOf('id="aiImportMsg"') < html.indexOf('id="aiPreview"'),
);
check("parse success message with count", html.includes('取り込みました："+aiPreviewItems.length+"件を読み取りました。内容を確認して追加してください。'));
check("parse success toast with count", html.includes('showToast(aiPreviewItems.length+"件を取り込みました",false)'));
check("parse empty failure message", html.includes("取り込みに失敗しました。AIの出力を貼り付けてください。"));
check("parse invalid JSON failure message", html.includes("取り込みに失敗しました。JSONが読み取れませんでした。"));
check("parse no donations failure message", html.includes("取り込みに失敗しました。取り込める寄付が見つかりませんでした。"));
check("parse failure toast", html.includes('showToast("取り込みに失敗しました",true)'));
check("confirm success message with count", html.includes('追加しました："+chosen.length+"件の寄付を追加しました。'));
check("confirm success toast with count", html.includes('showToast(chosen.length+"件の寄付を追加しました",false)'));
check("confirm no-selection failure message", html.includes("追加に失敗しました。追加する寄付にチェックを入れてください。"));
check("confirm ambiguous failure message", html.includes("追加に失敗しました。同じ名前の自治体が複数ある寄付は、候補から自治体を選んでください。"));
check("confirm failure toast", html.includes('showToast("追加に失敗しました",true)'));
check("result message success styling", html.includes(".ai-import-msg.ok{color:var(--green)}") && html.includes('msg.classList.toggle("ok",!!text&&!isErr)'));
check(
  "smooth scroll helper exists",
  html.includes("function scrollToAiImportResult(el)") &&
    html.includes('el.scrollIntoView({behavior:reduced?"auto":"smooth",block:"start"})'),
);
check(
  "scroll respects reduced motion",
  html.includes('window.matchMedia("(prefers-reduced-motion: reduce)")'),
);
check(
  "parse result scrolls to message above preview",
  html.includes('scrollToAiImportResult($("aiImportMsg"))') &&
    html.includes("showAiImportResult(msg,false)"),
);
check(
  "confirm success scrolls to donation list",
  html.includes('scrollToAiImportResult($("donationList"))'),
);
check(
  "scroll targets clear fixed mobile bar",
  html.includes("#aiImportMsg,#aiPreview,#donationList{scroll-margin-top:16px;scroll-margin-bottom:calc(96px + env(safe-area-inset-bottom, 0px))}"),
);
check("no mail-import prototype UI", !/mail-import|メールインポート/.test(html));

if (failures) {
  console.error(`\n${failures} AI import check(s) failed`);
  process.exit(1);
}
console.log("\nAll AI import checks passed");
