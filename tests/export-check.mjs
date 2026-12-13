// 書き出し（export）の往復テスト — 依存パッケージなし
// index.html から buildExportData / validateImport / showToast の
// 本物のコードを抜き出して実行する。コピーをテストするのではない。
// 使い方: node tests/export-check.mjs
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

// --- index.html から関数を抜き出す（中括弧の対応で切り出す） ---
function extractFunction(src, name) {
  const start = src.indexOf(`function ${name}(`);
  if (start === -1) throw new Error(`function ${name} not found`);
  const brace = src.indexOf("{", start);
  let depth = 0;
  for (let i = brace; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`function ${name}: unbalanced braces`);
}

// --- ユーザーの実際の6件（年収600万円・独身）と同じ形の状態 ---
const sampleState = {
  selectedYear: 2026,
  income: "600",
  family: "single",
  depSpecific: "0",
  depGeneral: "0",
  depElderly: "0",
  social: "73",
  socialAuto: true,
  other: "0",
  housing: "0",
  donations: [
    { id: 1, name: "熊本県 玉東町", amount: 10000, date: "2026-09-05", portal: "自治体マイページ", done: true, year: 2026 },
    { id: 2, name: "熊本県 球磨村", amount: 15500, date: "2026-09-05", portal: "自治体マイページ", done: false, year: 2026 },
    { id: 3, name: "北海道 えりも町", amount: 10000, date: "2026-09-05", portal: "ふるまど", done: false, year: 2026 },
    { id: 4, name: "北海道 大樹町", amount: 10000, date: "2026-12-05", portal: "ふるさとPASS", done: false, year: 2026 },
    { id: 5, name: "島根県 浜田市", amount: 12000, date: "2026-12-05", portal: "ふるまど", done: false, year: 2026 },
    { id: 6, name: "熊本県 球磨村", amount: 15500, date: "2026-12-05", portal: "自治体マイページ", done: false, year: 2026 },
  ],
  nextId: 7,
};

// --- buildExportData（本物）を collectState スタブ付きで実行 ---
const buildSrc = extractFunction(html, "buildExportData");
const buildCtx = vm.createContext({
  collectState: () => JSON.parse(JSON.stringify(sampleState)),
  Date,
  JSON,
});
const buildExportData = vm.runInContext(
  `${buildSrc}; buildExportData;`,
  buildCtx,
);
const exported = buildExportData();
const exportedText = JSON.stringify(exported, null, 2);

check("export JSON is valid", (() => { try { JSON.parse(exportedText); return true; } catch { return false; } })());
check("export has app marker", exported.app === "furusato-simulator");
check("export has version 1", exported.version === 1);
check("export has ISO exportedAt", !Number.isNaN(Date.parse(exported.exportedAt)), exported.exportedAt);
check("export keeps income 600", exported.data.income === "600");
check("export keeps family single", exported.data.family === "single");
check("export has 6 donations", Array.isArray(exported.data.donations) && exported.data.donations.length === 6);
const total = exported.data.donations.reduce((s, d) => s + d.amount, 0);
check("export donations total 73,000", total === 73000, `total=${total}`);
check(
  "export keeps names/dates/portals",
  eq(exported.data.donations.map((d) => [d.name, d.date, d.portal]), sampleState.donations.map((d) => [d.name, d.date, d.portal])),
);
check(
  "export keeps the two 球磨村 entries separate",
  exported.data.donations.filter((d) => d.name === "熊本県 球磨村").length === 2 &&
    exported.data.donations.filter((d) => d.name === "熊本県 球磨村").map((d) => d.id).join(",") === "2,6",
);
check("export keeps done flags", exported.data.donations[0].done === true && exported.data.donations.slice(1).every((d) => d.done === false));

// --- validateImport（本物）で往復 ---
const validateSrc = extractFunction(html, "validateImport");
const validateCtx = vm.createContext({ JSON });
const validateImport = vm.runInContext(`${validateSrc}; validateImport;`, validateCtx);
check("validateImport accepts the exported JSON", validateImport(JSON.parse(exportedText)) === null);
const roundTripped = JSON.parse(exportedText).data;
check("round-trip restores the same state", eq(roundTripped, sampleState));
check("validateImport rejects wrong app", validateImport({ app: "other", version: 1, data: {} }) !== null);
check("validateImport rejects version 2", validateImport({ app: "furusato-simulator", version: 2, data: {} }) !== null);
check("validateImport rejects missing data", validateImport({ app: "furusato-simulator", version: 1 }) !== null);
check("validateImport rejects zero amount", validateImport({ app: "furusato-simulator", version: 1, data: { donations: [{ name: "x", amount: 0 }] } }) !== null);
check("validateImport rejects nameless donation", validateImport({ app: "furusato-simulator", version: 1, data: { donations: [{ name: "", amount: 1000 }] } }) !== null);
check("validateImport rejects null", validateImport(null) !== null);

// --- 書き出しの実装（本物のコード）の静的チェック ---
const exportFnSrc = extractFunction(html, "exportToFile");
check("download anchor is added to the DOM", exportFnSrc.includes("document.body.appendChild(a)"));
check("download attribute is set", exportFnSrc.includes("a.download="));
const revoke = /revokeObjectURL\(url\)\},(\d+)\)/.exec(exportFnSrc);
check("Blob URL lives long enough for iOS Safari (>=30s)", !!revoke && Number(revoke[1]) >= 30000, revoke ? `${revoke[1]}ms` : "not found");
check("export shows a toast on success", exportFnSrc.includes('showToast("書き出しました"'));
check("export shows a toast on failure", exportFnSrc.includes('showToast("書き出せませんでした"'));
check("export warns iOS tab-open case", exportFnSrc.includes("iPhone") && exportFnSrc.includes("ファイルに保存"));
const copyFnSrc = extractFunction(html, "exportToClipboard");
check("copy checks execCommand return value", copyFnSrc.includes('ok=document.execCommand("copy")'));
check("copy shows a toast on success", copyFnSrc.includes('showToast("コピーしました"'));
check("copy shows a toast on failure", copyFnSrc.includes('showToast("コピーできませんでした"'));

// --- トースト（本物）の動作チェック ---
check("toast element exists with role=status", /<div id="toast" class="toast" role="status" aria-live="polite">/.test(html));
check("toast never traps focus (pointer-events:none)", /\.toast\{[^}]*pointer-events:none/.test(html));
check("toast has a success colour distinct from error", /\.toast\{[^}]*background:#0f4d2e/.test(html) && /\.toast\.err\{background:#b3261e\}/.test(html));
{
  // fake DOM element + fake timers, run the real showToast
  const classes = new Set();
  const el = {
    textContent: "",
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c, force) => { if (force) classes.add(c); else classes.delete(c); },
    },
  };
  let timerCb = null;
  const toastSrc = "var toastTimer=null;\n" + extractFunction(html, "showToast");
  const ctx = vm.createContext({
    $: () => el,
    setTimeout: (cb) => { timerCb = cb; return 1; },
    clearTimeout: () => { timerCb = null; },
    setDataIoMsg: () => {},
  });
  const showToast = vm.runInContext(`${toastSrc}; showToast;`, ctx);
  showToast("コピーしました", false);
  check("toast shows success text", el.textContent === "コピーしました");
  check("toast becomes visible", classes.has("show"));
  check("toast success is not error-styled", !classes.has("err"));
  showToast("コピーできませんでした", true);
  check("toast shows error text", el.textContent === "コピーできませんでした");
  check("toast error is error-styled", classes.has("err"));
  timerCb();
  check("toast auto-hides after the timer", !classes.has("show"));
}

if (failures) {
  console.error(`\n${failures} export check(s) failed`);
  process.exit(1);
}
console.log("\nAll export checks passed");
