// 依序執行瀏覽器端測試（每個檔案一個子行程），最後列出結果。
// 用法（在 tests/e2e/ 底下）：npm test，或只跑部分：npm test -- options excluded

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// cold-start 要等 service worker 閒置被停掉，約需 1 分鐘，放最後。
const SUITES = [
  'registration',
  'excluded-sites',
  'translate',
  'trigger-popup',
  'edge-cases',
  'regressions',
  'popup-ui',
  'options-page',
  'dictionary-import',
  'dictionary-lookup',
  'pronunciation',
  'enrich',
  'cold-start',
];

const filters = process.argv.slice(2);
const selected = filters.length ? SUITES.filter((name) => filters.some((f) => name.includes(f))) : SUITES;
if (selected.length === 0) {
  console.error(`沒有符合的測試：${filters.join(' ')}。可用的有：${SUITES.join('、')}`);
  process.exit(1);
}

const results = [];
for (const name of selected) {
  console.log(`\n== ${name}`);
  const started = Date.now();
  const { status } = spawnSync(process.execPath, [`${name}.mjs`], {
    cwd: fileURLToPath(new URL('.', import.meta.url)),
    stdio: 'inherit',
  });
  results.push({ name, ok: status === 0, seconds: Math.round((Date.now() - started) / 1000) });
}

console.log('\n== 結果');
for (const { name, ok, seconds } of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}（${seconds} 秒）`);
process.exitCode = results.every((r) => r.ok) ? 0 : 1;
