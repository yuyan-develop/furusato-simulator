// ふるさと納税シミュレーターの静的アクセシビリティチェック
// 依存パッケージなし。index.html を読み、代表的な a11y の抜けを検出する。
// 使い方: node tests/a11y-check.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(root, "index.html"), "utf8");
const failures = [];
const check = (name, ok, detail = "") => {
  if (!ok) failures.push(`${name}${detail ? ` (${detail})` : ""}`);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
};

// 1. html lang="ja"
check('html lang="ja"', /<html[^>]*\blang="ja"/.test(html));
// 2. スキップリンク
check("skip link", /skip-link/.test(html) && /本文へスキップ/.test(html));
// 3. main ランドマーク
check("main landmark", /<main[^>]*\bid="main"/.test(html));
// 4. すべての input に label / aria-label / aria-labelledby のいずれか
const htmlLines = html.split("\n");
const wrappedLabels = [...html.matchAll(/<label[^>]*>[\s\S]*?<\/label>/g)].map((m) => m[0]);
const inputs = [...html.matchAll(/<input\b[^>]*>/g)];
const unlabeled = inputs.filter((m) => {
  const tag = m[0];
  // JS テンプレート文字列の中で生成される input は対象外（実行時の aria-label は別途確認）
  const lineNo = html.slice(0, m.index).split("\n").length - 1;
  if (/innerHTML=|\'\+/.test(htmlLines[lineNo] || "")) return false;
  const id = /id="([^"]+)"/.exec(tag)?.[1];
  const hasLabel = id && new RegExp(`<label[^>]*\\bfor="${id}"`).test(html);
  const wrapped = wrappedLabels.some((seg) => seg.includes(tag));
  return !hasLabel && !wrapped && !/aria-label=/.test(tag) && !/aria-labelledby=/.test(tag);
});
check("all inputs labelled", unlabeled.length === 0, unlabeled.length ? `${unlabeled.length} unlabeled` : "");
// 5. すべての select に label
const selects = [...html.matchAll(/<select\b[^>]*>/g)];
const unlabeledSel = selects.filter((m) => {
  const tag = m[0];
  const id = /id="([^"]+)"/.exec(tag)?.[1];
  return !(id && new RegExp(`<label[^>]*\\bfor="${id}"`).test(html)) && !/aria-label=/.test(tag);
});
check("all selects labelled", unlabeledSel.length === 0, unlabeledSel.length ? `${unlabeledSel.length} unlabeled` : "");
// 6. button はテキストか aria-label を持つ
const buttons = [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)];
const unnamed = buttons.filter((m) => !m[1].replace(/<[^>]+>/g, "").trim() && !/aria-label=/.test(m[0]));
check("all buttons named", unnamed.length === 0, unnamed.length ? `${unnamed.length} unnamed` : "");
// 7. img には alt
const imgs = [...html.matchAll(/<img\b[^>]*>/g)];
check("all images have alt", imgs.every((m) => /alt=/.test(m[0])), `${imgs.length} images`);
// 8. progressbar には aria-valuenow
const bars = [...html.matchAll(/role="progressbar"[^>]*>/g)];
check("progressbars have aria-valuenow", bars.length > 0 && bars.every((m) => /aria-valuenow=/.test(m[0])), `${bars.length} bars`);
// 9. 補助テキスト色 --ink-3 が WCAG AA (4.5:1) を満たす濃さであること
const luminance = (hex) => {
  const c = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
};
const ink3 = [...html.matchAll(/--ink-3:\s*(#[0-9a-f]{6})/g)].map((m) => m[1]);
for (const [i, [mode, bg]] of [["light", "#f2f5f1"], ["dark", "#0f1410"]].entries()) {
  const v = ink3[i];
  check(`--ink-3 contrast on ${mode} >= 4.5`, !!v && contrast(v, bg) >= 4.5, v ? `${v} = ${contrast(v, bg).toFixed(2)}:1` : "not found");
}
// 10. 見出し順 (h1 が1つ、h2 の前に h1 がある)
const headings = [...html.matchAll(/<h([1-6])[^>]*>/g)].map((m) => +m[1]);
check("single h1, heading order", headings.filter((h) => h === 1).length === 1 && headings.every((h, i) => i === 0 || h <= headings[i - 1] + 1), headings.join(","));
// 11. スクリプトが参照する要素は <script> より前に存在すること
// 2026-12-13 の不具合: 設定ボトムシートのマークアップが </script> の後にあり、
// 初期化が null 参照で落ちて設定ボタンが反応しなくなった。その再発防止。
// formulaYear は存在しない要素だが参照が `if(fy)` で null ガードされているため例外とする。
const scriptStart = html.indexOf("<script>");
const scriptEnd = html.indexOf("</script>", scriptStart);
const beforeScript = scriptStart === -1 ? "" : html.slice(0, scriptStart);
const scriptBody = scriptStart === -1 || scriptEnd === -1 ? "" : html.slice(scriptStart, scriptEnd);
const scriptIds = new Set([
  ...scriptBody.matchAll(/\$\("([^"]+)"\)/g),
  ...scriptBody.matchAll(/getElementById\(["']([^"']+)["']\)/g),
].map((m) => m[1]));
const missingIds = [...scriptIds].filter(
  (id) => id !== "formulaYear" && !beforeScript.includes(`id="${id}"`)
);
check(
  "all script-referenced ids exist before <script>",
  scriptStart !== -1 && missingIds.length === 0,
  missingIds.length ? `missing before <script>: ${missingIds.join(", ")}` : `${scriptIds.size} ids`
);
for (const [name, needle] of [
  ["sheet overlay", '<div class="sheet-overlay" id="settingsOverlay"'],
  ["sheet status", '<div id="sheetStatus"'],
  ["toast", '<div id="toast"'],
]) {
  const pos = html.indexOf(needle);
  check(`${name} is before <script>`, pos !== -1 && pos < scriptStart);
}
// 12. 初期化は DOM 準備後に行うこと（inline <script> に defer は使えないため）
// マークアップの配置が将来変わっても、要素参照が null で落ちないようにする。
check(
  "init runs after DOM ready (readyState + DOMContentLoaded guard)",
  /document\.readyState/.test(scriptBody) && /DOMContentLoaded/.test(scriptBody),
  "no DOMContentLoaded guard in inline script"
);

// 13. 折りたたみ見出しのアイコン（装飾SVG）
// すべての <summary> が aria-hidden のインラインSVGアイコンと見出しテキストを持ち、
// 開閉インジケーター（シェブロン回転／＋回転）があること。アイコンは currentColor で
// ダークモードに追随し、ラベルは flex:1 + min-width:0 でモバイル幅でもはみ出さないこと。
const summaries = [...html.matchAll(/<summary>([\s\S]*?)<\/summary>/g)];
check("accordion summaries found", summaries.length >= 10, `${summaries.length} summaries`);
const summaryText = (inner) => inner.replace(/<[^>]+>/g, "").replace(/[＋]/g, "").trim();
check(
  "every summary has a decorative svg icon and a label",
  summaries.every((m) =>
    /class="[^"]*\bsum-icon\b[^"]*" aria-hidden="true"><svg[^>]*focusable="false"/.test(m[1]) &&
    /class="sum-label">[^<]+</.test(m[1]) &&
    summaryText(m[1]).length > 0
  )
);
check(
  "every summary has an open/close indicator",
  summaries.every((m) => /sum-chevron|class="plus |sum-plus/.test(m[1])) &&
    /details\[open\]>summary \.sum-chevron\{transform:rotate\(180deg\)\}/.test(html) &&
    /\.add-details\[open \] summary \.plus\{transform:rotate\(45deg\)\}/.test(html) &&
    /details\.advanced\[open\]>summary \.sum-plus\{transform:rotate\(45deg\)\}/.test(html)
);
check(
  "accordion icons use currentColor (dark mode follows text)",
  summaries.every((m) => !/stroke="#|fill="#/.test(m[1])) &&
    /\.sum-icon\{[^}]*color:var\(--green\)/.test(html) &&
    /\.sum-icon--on-green\{[^}]*color:#fff/.test(html)
);
check(
  "accordion labels cannot overflow on mobile",
  /\.sum-label\{flex:1;min-width:0\}/.test(html) && /\.sum-icon\{flex:none/.test(html) &&
    /\.sum-chevron\{flex:none/.test(html)
);
check(
  "no mail-import prototype UI",
  !/mail-import|mailImport/.test(html)
);

// 14. dl の中身は dt / dd（とそれらを包む div）だけであること
// 2026-12-21 の PageSpeed Insights で、dl.quick-facts 内の p 要素が
// ユーザー補助 97 点の要因として指摘された。補足文は dd.qf-note に置く。
const dlBlocks = [...html.matchAll(/<dl\b[^>]*>([\s\S]*?)<\/dl>/g)].map((m) => m[1]);
check(
  "dl contains only dt/dd/div (no p)",
  dlBlocks.length > 0 && dlBlocks.every((inner) => !/<p[\s>]/.test(inner)),
  `${dlBlocks.length} dl blocks`
);

if (failures.length) {
  console.error(`\n${failures.length} a11y check(s) failed`);
  process.exit(1);
}
console.log("\nAll a11y checks passed");
