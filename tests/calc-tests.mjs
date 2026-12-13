// ふるさと納税シミュレーターの限度額計算のテスト（Node、依存なし）
//
// 使い方: リポジトリのルートで `node tests/calc-tests.mjs`
// GitHub Actions (.github/workflows/test.yml) が push / PR で同じコマンドを実行する。
//
// 検証するもの:
//   1. calc2026（2026年分・令和8年分の参照実装）が tests/cases.json の期待値と一致すること。
//   2. calcCurrent（index.html の calc() から写した現行ロジック）が
//      2026年分の期待値と一致すること。= サイトの計算式が最新であること。
//      2026-12-13 の修正で現行ロジックを2026年分に更新し、テストは合格する。
//      修正前はこのテストは失敗していた（それが目的だった）。
//   3. 写しが index.html と同期していること（下の SYNC_MARKERS）。
//      index.html を修正したら、このファイルの calcCurrent も同じ修正に更新すること。
//      同期ずれがあるとテストは失敗して知らせる。
//
// 計算式の根拠と2026年分の変更点は NOTES-formula-2026.md を参照。
// 確認日を更新したら FORMULA_AS_OF と cases.json の formulaAsOf も更新すること。

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FORMULA_VERSION = "2026年分（令和8年分）";
const FORMULA_AS_OF = "2026-12-13";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const cases = JSON.parse(readFileSync(join(ROOT, "tests", "cases.json"), "utf8"));
const indexHtml = readFileSync(join(ROOT, "index.html"), "utf8");

// ---------------------------------------------------------------------------
// 共通の小さな関数（index.html と同じもの）
// ---------------------------------------------------------------------------
function estimateSocial(income) {
  return Math.min(Math.round(income * 0.145), 1500000);
}
function marginalRate(t) {
  if (t <= 0) return 0;
  if (t <= 1949000) return 0.05;
  if (t <= 3299000) return 0.10;
  if (t <= 6949000) return 0.20;
  if (t <= 8999000) return 0.23;
  if (t <= 17999000) return 0.33;
  if (t <= 39999000) return 0.40;
  return 0.45;
}
function floor1000(n) {
  return Math.floor(Math.max(0, n) / 1000) * 1000;
}
function limitFromLevy(levy, rate) {
  const denom = 0.90 - rate * 1.021;
  if (levy <= 0 || denom <= 0) return 2000;
  return Math.floor(((levy * 0.20) / denom + 2000) / 100) * 100;
}

// ---------------------------------------------------------------------------
// calcCurrent: index.html の calc() から写した現行ロジック（2026-12-13 修正後）。
// 給与所得控除は旧速算表＋年収220万円以下で最低74万円のクランプ、
// 基礎控除（所得税）は合計所得金額別の表（国税庁 No.1199）、
// 調整控除は法定の計算、住宅ローン控除（住民税分）は所得割額から引かない。
// 実効上限は index.html と同じ式で別途表示する。
// index.html を修正したらここも同じ修正に更新すること。
// ---------------------------------------------------------------------------
function salaryDeductionCurrent(income) {
  let d;
  if (income <= 1625000) d = 550000;
  else if (income <= 1800000) d = income * 0.4 - 100000;
  else if (income <= 3600000) d = income * 0.3 + 80000;
  else if (income <= 6600000) d = income * 0.2 + 440000;
  else if (income <= 8500000) d = income * 0.1 + 1100000;
  else d = 1950000;
  if (income <= 2200000 && d < 740000) d = 740000;
  return d;
}
function basicDeductionITCurrent(totalIncome) {
  if (totalIncome <= 4890000) return 1040000;
  if (totalIncome <= 6550000) return 670000;
  if (totalIncome <= 23500000) return 620000;
  if (totalIncome <= 24000000) return 480000;
  if (totalIncome <= 24500000) return 320000;
  if (totalIncome <= 25000000) return 160000;
  return 0;
}
function calcCurrent(inp) {
  const income = inp.income;
  const social = inp.socialAuto ? estimateSocial(income) : inp.social || 0;
  const spouseIT = inp.spouse ? 380000 : 0;
  const spouseRes = inp.spouse ? 330000 : 0;
  const depIT = (inp.depSpecific || 0) * 630000 + (inp.depGeneral || 0) * 380000 + (inp.depElderly || 0) * 480000;
  const depRes = (inp.depSpecific || 0) * 450000 + (inp.depGeneral || 0) * 330000 + (inp.depElderly || 0) * 380000;
  const empIncome = income - salaryDeductionCurrent(income);
  const taxableIT = floor1000(empIncome - (basicDeductionITCurrent(empIncome) + social + spouseIT + depIT + (inp.other || 0)));
  const taxableRes = floor1000(empIncome - (430000 + social + spouseRes + depRes + (inp.other || 0)));
  const rate = marginalRate(taxableIT);
  const diffTotal =
    50000 +
    (spouseIT > 0 ? 50000 : 0) +
    (inp.depGeneral || 0) * 50000 +
    (inp.depSpecific || 0) * 180000 +
    (inp.depElderly || 0) * 100000;
  let adjDed = 0;
  if (taxableRes > 0) {
    if (taxableRes <= 2000000) adjDed = Math.min(diffTotal, taxableRes) * 0.05;
    else adjDed = Math.max(2500, (diffTotal - (taxableRes - 2000000)) * 0.05);
  }
  // 所得割額は住宅ローン控除を引く前の額（地方税法第314条の7第11項）。
  const levy = Math.max(0, taxableRes * 0.10 - adjDed);
  const denom = 0.90 - rate * 1.021;
  const limit = limitFromLevy(levy, rate);
  // 実効上限: index.html と同じ修正後の式（2026-12-13 修正）。
  // 住民税の寄附金控除（基本分＋特例分）は住宅ローン控除後の所得割の残りを
  // 超えられないため、2,000円 ＋ 残り ÷ (1 − 税率×1.021) でキャップし、
  // 名目上の上限（limit）を上回らない。NOTES-formula-2026.md の導出と同じ。
  const housing = inp.housingRes || 0;
  let effectiveLimit = 2000;
  const levyAfterHousing = Math.max(0, levy - housing);
  const effDenom = 1 - rate * 1.021;
  if (levyAfterHousing > 0 && effDenom > 0) {
    effectiveLimit = Math.min(limit, Math.floor((2000 + levyAfterHousing / effDenom) / 100) * 100);
  }
  return { empIncome, taxableIT, taxableRes, rate, levy, limit, effectiveLimit };
}
// index.html 内の目印の行。写しと食い違うと同期ずれとして失敗する。
const SYNC_MARKERS = [
  "if(income<=2200000&&d<740000)d=740000",
  "basicDeductionIT(empIncome)+social+spouseIT+depIT+other",
  "taxableRes*0.10-adjDed",
  "2000+levyAfterHousing/effDenom",
];

// ---------------------------------------------------------------------------
// calc2026: 2026年分（令和8年分）の参照実装（国税庁 No.1199 / No.1410）。
// ---------------------------------------------------------------------------
function salaryDeduction2026(income) {
  if (income <= 2200000) return 740000;
  if (income <= 3600000) return income * 0.3 + 80000;
  if (income <= 6600000) return income * 0.2 + 440000;
  if (income <= 8500000) return income * 0.1 + 1100000;
  return 1950000;
}
// 合計所得金額（給与だけの人では給与所得）で決まる所得税の基礎控除。
function basicDeductionIT2026(totalIncome) {
  if (totalIncome <= 4890000) return 1040000;
  if (totalIncome <= 6550000) return 670000;
  if (totalIncome <= 23500000) return 620000;
  if (totalIncome <= 24000000) return 480000;
  if (totalIncome <= 24500000) return 320000;
  if (totalIncome <= 25000000) return 160000;
  return 0;
}
// 調整控除の人的控除額の差の合計（法定の表。実際の所得税・住民税の差そのものではない）。
function personalDeductionDiff(inp) {
  return (
    50000 +
    (inp.spouse ? 50000 : 0) +
    (inp.depSpecific || 0) * 180000 +
    (inp.depGeneral || 0) * 50000 +
    (inp.depElderly || 0) * 100000
  );
}
function adjustmentDeduction(taxableRes, inp) {
  const diff = personalDeductionDiff(inp);
  if (taxableRes <= 2000000) return Math.min(diff, taxableRes) * 0.05;
  return Math.max(2500, (diff - (taxableRes - 2000000)) * 0.05);
}
function calc2026(inp) {
  const income = inp.income;
  const social = inp.socialAuto ? estimateSocial(income) : inp.social || 0;
  const spouseIT = inp.spouse ? 380000 : 0;
  const spouseRes = inp.spouse ? 330000 : 0;
  const depIT = (inp.depSpecific || 0) * 630000 + (inp.depGeneral || 0) * 380000 + (inp.depElderly || 0) * 480000;
  const depRes = (inp.depSpecific || 0) * 450000 + (inp.depGeneral || 0) * 330000 + (inp.depElderly || 0) * 380000;
  const empIncome = income - salaryDeduction2026(income);
  const basicIT = basicDeductionIT2026(empIncome);
  const taxableIT = floor1000(empIncome - (basicIT + social + spouseIT + depIT + (inp.other || 0)));
  const taxableRes = floor1000(empIncome - (430000 + social + spouseRes + depRes + (inp.other || 0)));
  const rate = marginalRate(taxableIT);
  // 所得割額は住宅ローン控除を引く前の額（地方税法第314条の7第11項）。
  const levy = Math.max(0, taxableRes * 0.10 - adjustmentDeduction(taxableRes, inp));
  const limit = limitFromLevy(levy, rate);
  // 実効上限: 住宅ローン控除を引いた後の所得割の残りで寄附金控除を引ききれる範囲。
  const housing = inp.housingRes || 0;
  let effectiveLimit = limit;
  if (housing > 0) {
    const remaining = levy - housing;
    const byLevy =
      remaining <= 0
        ? 2000
        : 2000 + Math.floor(remaining / (1 - rate * 1.021) / 100) * 100;
    effectiveLimit = Math.min(limit, byLevy);
  }
  return { empIncome, basicIT, taxableIT, taxableRes, rate, levy, limit, effectiveLimit };
}

// ---------------------------------------------------------------------------
// calc2025: 2025年分（令和7年分）の参照実装。改正の効果の比較用（ケース6）。
// ---------------------------------------------------------------------------
function salaryDeduction2025(income) {
  if (income <= 1900000) return 650000;
  if (income <= 3600000) return income * 0.3 + 80000;
  if (income <= 6600000) return income * 0.2 + 440000;
  if (income <= 8500000) return income * 0.1 + 1100000;
  return 1950000;
}
function basicDeductionIT2025(totalIncome) {
  if (totalIncome <= 1320000) return 950000;
  if (totalIncome <= 3360000) return 880000;
  if (totalIncome <= 4890000) return 680000;
  if (totalIncome <= 6550000) return 630000;
  if (totalIncome <= 23500000) return 580000;
  if (totalIncome <= 24000000) return 480000;
  if (totalIncome <= 24500000) return 320000;
  if (totalIncome <= 25000000) return 160000;
  return 0;
}
function calc2025(inp) {
  const income = inp.income;
  const social = inp.socialAuto ? estimateSocial(income) : inp.social || 0;
  const spouseIT = inp.spouse ? 380000 : 0;
  const spouseRes = inp.spouse ? 330000 : 0;
  const depIT = (inp.depSpecific || 0) * 630000 + (inp.depGeneral || 0) * 380000 + (inp.depElderly || 0) * 480000;
  const depRes = (inp.depSpecific || 0) * 450000 + (inp.depGeneral || 0) * 330000 + (inp.depElderly || 0) * 380000;
  const empIncome = income - salaryDeduction2025(income);
  const taxableIT = floor1000(empIncome - (basicDeductionIT2025(empIncome) + social + spouseIT + depIT + (inp.other || 0)));
  const taxableRes = floor1000(empIncome - (430000 + social + spouseRes + depRes + (inp.other || 0)));
  const rate = marginalRate(taxableIT);
  const levy = Math.max(0, taxableRes * 0.10 - adjustmentDeduction(taxableRes, inp));
  return { taxableIT, taxableRes, rate, levy, limit: limitFromLevy(levy, rate) };
}

// 厳密法の税率（情報用）: 住民税の課税総所得金額から人的控除差調整額を控除した金額で判定。
// 調整額は所得税の基礎控除額 − 48万円 ＋ 配偶者・扶養の差で読む（NOTES-formula-2026.md 参照）。
function strictRate(inp, ref) {
  const adjAmount =
    (ref.basicIT - 480000) +
    (inp.spouse ? 50000 : 0) +
    (inp.depSpecific || 0) * 180000 +
    (inp.depGeneral || 0) * 50000 +
    (inp.depElderly || 0) * 100000;
  return marginalRate(floor1000(ref.taxableRes - adjAmount));
}

// ---------------------------------------------------------------------------
// 実行
// ---------------------------------------------------------------------------
let failures = 0;
const yen = (n) => n.toLocaleString("ja-JP") + "円";

console.log(`ふるさと納税シミュレーター 計算テスト（${FORMULA_VERSION}・確認日 ${FORMULA_AS_OF}）`);
if (cases.formulaVersion !== FORMULA_VERSION || cases.formulaAsOf !== FORMULA_AS_OF) {
  console.log(`FAIL: cases.json の formulaVersion/formulaAsOf がテストと一致しない。`);
  failures++;
}

// 1. 写しの同期チェック
for (const marker of SYNC_MARKERS) {
  if (!indexHtml.includes(marker)) {
    console.log(`SYNC FAIL: index.html に目印が見つからない（写しと同期ずれ）: ${marker}`);
    console.log(`  -> index.html を修正した場合は tests/calc-tests.mjs の calcCurrent も更新すること。`);
    failures++;
  }
}

for (const c of cases.cases) {
  const ref = calc2026(c.inputs);
  const cur = calcCurrent(c.inputs);
  const exp = c.expected2026;
  const problems = [];

  // 参照実装が期待値と一致するか
  for (const key of ["limit", "rate", "levy", "taxableIT", "taxableRes"]) {
    if (ref[key] !== exp[key]) {
      problems.push(`参照実装の ${key} が期待値と不一致: 計算値 ${ref[key]} / 期待値 ${exp[key]}`);
    }
  }
  if (exp.effectiveLimit !== undefined && ref.effectiveLimit !== exp.effectiveLimit) {
    problems.push(`参照実装の effectiveLimit が期待値と不一致: 計算値 ${ref.effectiveLimit} / 期待値 ${exp.effectiveLimit}`);
  }
  // 写しが期待どおりの現行値を出すか（写しの忠実さの確認）
  if (cur.limit !== c.expectedCurrentLimit) {
    problems.push(`写し（calcCurrent）の限度額が想定と不一致: 計算値 ${cur.limit} / 想定 ${c.expectedCurrentLimit}（写しが index.html と食い違っている）`);
  }
  // 2025年分との比較ケース
  if (c.expected2025) {
    const old = calc2025(c.inputs);
    for (const key of ["limit", "rate", "taxableIT"]) {
      if (old[key] !== c.expected2025[key]) {
        problems.push(`2025年分参照実装の ${key} が期待値と不一致: 計算値 ${old[key]} / 期待値 ${c.expected2025[key]}`);
      }
    }
    console.log(`  [情報] ${c.id}: 2025年分 ${yen(old.limit)} → 2026年分 ${yen(ref.limit)}（改正の効果 ${yen(ref.limit - old.limit)}）`);
  }
  // 税率の厳密法との比較（情報のみ。失敗にはしない）
  if (c.strictMethod) {
    const sr = strictRate(c.inputs, ref);
    const strictLimit = limitFromLevy(ref.levy, sr);
    console.log(
      `  [情報] ${c.id}: 簡易法 税率${sr === ref.rate ? "と同じ" : ""} ${ref.rate * 100}% → ${yen(ref.limit)} / ` +
        `厳密法 税率 ${sr * 100}% → ${yen(strictLimit)}（期待する厳密法の値 ${yen(c.strictMethod.limit)}${strictLimit === c.strictMethod.limit ? " と一致" : " と不一致"}）`
    );
  }

  // サイトの現行ロジックが2026年分の期待値と一致するか
  if (cur.limit !== exp.limit) {
    problems.push(
      `OUT OF DATE: index.html の限度額 ${yen(cur.limit)} は2026年分の期待値 ${yen(exp.limit)} と不一致（差 ${yen(cur.limit - exp.limit)}）。NOTES-formula-2026.md の修正が必要。`
    );
  }
  // 実効上限も写しで比較する（住宅ローン控除がある場合の表示値）。
  // 期待値がないケース（住宅ローン控除なし）は比較しない。
  if (exp.effectiveLimit !== undefined && cur.effectiveLimit !== exp.effectiveLimit) {
    problems.push(
      `OUT OF DATE: index.html の実効上限 ${yen(cur.effectiveLimit)} は2026年分の期待値 ${yen(exp.effectiveLimit)} と不一致。実効上限の式（2,000円 ＋ 残り ÷ (1 − 税率×1.021)、名目上限でキャップ）が index.html と写しで食い違っている。`
    );
  }

  if (problems.length === 0) {
    console.log(`PASS: ${c.id}（${c.title}）限度額 ${yen(ref.limit)}`);
  } else {
    failures += problems.length;
    console.log(`FAIL: ${c.id}（${c.title}）`);
    for (const p of problems) console.log(`  - ${p}`);
  }
}

console.log("");
if (failures === 0) {
  console.log(`全ケース合格。サイトの計算式は ${FORMULA_VERSION}（${FORMULA_AS_OF}確認）に合っている。`);
} else {
  console.log(`${failures} 件の問題がある。詳細は NOTES-formula-2026.md を参照。`);
  console.log(`現行の index.html は2026年分のルールに合っていないケースがあるため、公開前に修正が必要。`);
}
process.exit(failures === 0 ? 0 : 1);
