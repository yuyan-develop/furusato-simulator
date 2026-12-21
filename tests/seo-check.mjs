// SEO / OGP / 構造化データの静的チェック（ゼロ依存、Node 標準機能のみ）
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
let pass = 0, fail = 0;
function check(name, ok) {
  if (ok) { pass++; } else { fail++; console.error('FAIL:', name); }
}

const SITE = 'https://furusato-simulator-9yv.pages.dev/';
check('canonical が公開URL', html.includes(`<link rel="canonical" href="${SITE}" />`));
check('og:image が公開URLの og-image.png',
  html.includes(`<meta property="og:image" content="${SITE}og-image.png" />`));
check('og:image サイズ 1200x630',
  html.includes('<meta property="og:image:width" content="1200" />') &&
  html.includes('<meta property="og:image:height" content="630" />'));
check('twitter:card が summary_large_image',
  html.includes('<meta name="twitter:card" content="summary_large_image" />'));
check('twitter:image が公開URLの og-image.png',
  html.includes(`<meta name="twitter:image" content="${SITE}og-image.png" />`));

// og-image.png が存在し、PNG ヘッダの寸法が 1200x630
const ogPath = join(root, 'og-image.png');
check('og-image.png が存在する', existsSync(ogPath));
if (existsSync(ogPath)) {
  const buf = readFileSync(ogPath);
  const isPng = buf.length > 24 && buf.toString('ascii', 1, 4) === 'PNG';
  check('og-image.png が PNG', isPng);
  if (isPng) {
    check('og-image.png の寸法が 1200x630',
      buf.readUInt32BE(16) === 1200 && buf.readUInt32BE(20) === 630);
  }
}

// JSON-LD がパースでき、WebApplication と FAQPage を含む
const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
check('JSON-LD ブロックがある', !!m);
if (m) {
  let data = null;
  try { data = JSON.parse(m[1]); } catch { /* 下で失敗として記録 */ }
  check('JSON-LD が JSON としてパースできる', !!data);
  if (data) {
    const graph = Array.isArray(data['@graph']) ? data['@graph'] : [data];
    const types = graph.map((n) => n['@type']);
    check('WebApplication を含む', types.includes('WebApplication'));
    const faq = graph.find((n) => n['@type'] === 'FAQPage');
    check('FAQPage を含む', !!faq);
    if (faq) {
      const qs = faq.mainEntity || [];
      check('FAQ が3件', qs.length === 3);
      // 構造化データの質問文は、ページ上に表示される FAQ と一致していること
      for (const q of qs) {
        check(`FAQ「${q.name}」が本文にもある`, html.includes(q.name));
        check(`FAQ「${q.name}」の回答が本文にもある`,
          !!q.acceptedAnswer && html.includes(q.acceptedAnswer.text));
      }
    }
  }
}

// ブランチ専用プロトタイプの混入がないこと
check('mail-import プロトタイプの参照がない', !html.includes('mail-import'));

console.log(`seo-check: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
