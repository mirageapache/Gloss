// service worker 閒置被 Chrome 停掉後，下一次 Lookup 仍要能叫醒它（曾因靜態 import JSON 而無法重新啟動）。
// 不連 DevTools 到 worker，否則它永遠不會閒置。
import { launch, startServer, check, done, sleep } from './lib.mjs';
import { popupState, visible, textOf, wordPoint, altDoubleClick } from './helpers.mjs';
const { srv, port } = await startServer();
const { browser } = await launch({ watchWorker: false, protocolTimeout: 30000 });
const swAlive = async () => (await browser.targets()).some((t) => t.type() === 'service_worker' && t.url().includes('service-worker.js'));
const trigger = async (page, label) => {
  await page.mouse.click(600, 700);
  const c = await wordPoint(page, '#p1', 'prescribed');
  await altDoubleClick(page, c.x, c.y);
  let st = [];
  for (let i = 0; i < 60 && visible(st).length === 0; i++) { await sleep(50); st = await popupState(page); }
  const t = visible(st)[0] ? textOf(visible(st)[0]) : '(none)';
  console.log(`    ${label}: ${t}`);
  return t;
};
try {
  await sleep(1500);
  const page = await browser.newPage();
  const logs = [];
  page.on('console', (m) => logs.push(m.text()));
  await page.setViewport({ width: 1000, height: 800 });
  await page.goto(`http://127.0.0.1:${port}/`);
  await sleep(600);
  check('warm worker: translation', /[一-鿿]/.test(await trigger(page, 'warm')) && !(await trigger(page, 'warm2')).includes('重新'));
  console.log('waiting for the service worker to go idle…');
  for (let i = 0; i < 90 && (await swAlive()); i++) await sleep(1000);
  check('service worker was terminated', !(await swAlive()));
  const cold = await trigger(page, 'cold');
  check('cold worker: translation, not the reload message', /[一-鿿]/.test(cold) && !cold.includes('重新'), cold);
  console.log(logs.filter((l) => l.includes('Gloss')).join('\n'));
} finally { await browser.close(); srv.close(); }
done();
