// 架構約束的靜態檢查（見 CLAUDE.md 的 Architecture invariants）。
// 這些規則違反了也不會讓單元測試失敗，往往要到真的 Chrome 裡才會出事，所以在這裡直接檢查原始碼。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const exists = (file) => fs.existsSync(path.join(ROOT, file));

// 擴充套件本身的程式碼。data/ 是資料，不算在內。
const EXTENSION_DIRS = ['background', 'content', 'options', 'shared', 'pdf-viewer'];
// 放進 repo 的第三方程式（compromise、PDF.js），不檢查。
const VENDORED = /\/(vendor|pdfjs)\//;

function listFiles(dir, extensions) {
  const full = path.join(ROOT, dir);
  if (!fs.existsSync(full)) return [];
  return fs
    .readdirSync(full, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && extensions.some((ext) => entry.name.endsWith(ext)))
    .map((entry) => path.relative(ROOT, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .filter((file) => !VENDORED.test(`/${file}`));
}

// 去掉整行的註解（// 開頭，或區塊註解裡 * 開頭的行），讓說明規則的註解不會被當成違規。
// 只處理整行：逐字解析 /* 與 // 要分辨字串內容（例如 '*://*/*'），容易誤刪程式碼而漏抓違規。
function stripCommentLines(source) {
  return source
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\/?\*)/.test(line))
    .join('\n');
}

const manifest = JSON.parse(read('manifest.json'));

test('manifest：MV3、background 是 ES module', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background?.type, 'module');
});

test('manifest：沒有靜態 content_scripts（由 service worker 動態註冊）', () => {
  assert.equal(manifest.content_scripts, undefined);
});

test('manifest：沒有 web_accessible_resources（避免網頁偵測到擴充套件）', () => {
  assert.equal(manifest.web_accessible_resources, undefined);
});

test('manifest 提到的檔案都存在', () => {
  const files = [
    manifest.background.service_worker,
    manifest.options_page,
    manifest.options_ui?.page,
    ...Object.values(manifest.icons ?? {}),
    ...Object.values(manifest.action?.default_icon ?? {}),
  ].filter(Boolean);
  for (const file of files) assert.ok(exists(file), `${file} 不存在`);
});

test('service worker 不靜態 import JSON（Chrome 停掉 worker 後會無法重新啟動）', () => {
  for (const file of listFiles('background', ['.js', '.mjs'])) {
    const code = stripCommentLines(read(file));
    assert.doesNotMatch(code, /\b(with|assert)\s*\{\s*type\s*:\s*['"]json['"]/, `${file} 用了 import … with { type: 'json' }，請改用 fetch(new URL(…, import.meta.url))`);
  }
});

test('content script 依序註冊 anchor-tokens.js、popup-ui.js、content.js，檔案都存在', () => {
  const match = /\bjs\s*:\s*\[([^\]]*)\]/.exec(read('background/service-worker.js'));
  assert.ok(match, 'service-worker.js 裡找不到 content script 的 js 清單');
  const files = [...match[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
  assert.deepEqual(files, ['shared/anchor-tokens.js', 'content/popup-ui.js', 'content/content.js']);
  for (const file of files) assert.ok(exists(file), `${file} 不存在`);
});

test('會把資料送出去的訊息都先檢查 Excluded Site（unlessExcluded）', () => {
  const code = stripCommentLines(read('background/service-worker.js'));
  const match = /const MESSAGE_HANDLERS = \{([^}]*)\}/.exec(code);
  assert.ok(match, 'service-worker.js 裡找不到 MESSAGE_HANDLERS');
  const handlers = [...match[1].matchAll(/^\s*(?:'([^']+)'|(\w+))\s*:\s*(.+?),?\s*$/gm)].map((m) => [m[1] ?? m[2], m[3]]);
  const names = handlers.map(([name]) => name);
  for (const name of ['lookup', 'enrich', 'pronunciation', 'is-excluded']) assert.ok(names.includes(name), `MESSAGE_HANDLERS 少了 ${name}`);
  for (const [name, handler] of handlers) {
    // is-excluded 本身就是在回答是不是 Excluded Site，不送出任何資料。
    if (name === 'is-excluded') continue;
    assert.match(handler, /^unlessExcluded\(\w+\)$/, `${name} 訊息沒有用 unlessExcluded 包起來`);
  }
});

test('content script 不自己連線（網路請求一律在 background）', () => {
  for (const file of [...listFiles('content', ['.js']), ...listFiles('shared', ['.js'])]) {
    const code = stripCommentLines(read(file));
    assert.doesNotMatch(code, /\bfetch\s*\(|XMLHttpRequest|new Audio\b|createElement\(\s*['"](audio|video)['"]/, `${file} 直接連線或用網址載入媒體，請改由 background 處理`);
  }
});

test('content script 沒有 CSS 檔（小視窗的樣式只放在 Shadow DOM 裡）', () => {
  assert.deepEqual(listFiles('content', ['.css']), []);
  assert.deepEqual(listFiles('shared', ['.css']), []);
});

test('不使用 OpenCC 的 s2twp／twp（會把正確的台灣用語改壞）', () => {
  const files = [...EXTENSION_DIRS, 'scripts'].flatMap((dir) => listFiles(dir, ['.js', '.mjs', '.py']));
  for (const file of files) {
    assert.doesNotMatch(read(file), /['"](s2twp|twp)(\.json)?['"]/, `${file} 用了 OpenCC s2twp／twp，請改用 data/tw-phrases.json`);
  }
});

// 只檢查人工維護的對照表與 ECDICT 的索引；ECDICT 分片每個數 MB，由建置腳本產生，不在每次測試時解析。
test('tw-phrases.json 是「字串 → 字串」的對照表，ECDICT 索引能解析', () => {
  if (exists('data/ecdict/index.json')) {
    assert.doesNotThrow(() => JSON.parse(read('data/ecdict/index.json')), 'data/ecdict/index.json 不是合法的 JSON');
  }
  const table = JSON.parse(read('data/tw-phrases.json'));
  assert.equal(Object.getPrototypeOf(table), Object.prototype);
  for (const [from, to] of Object.entries(table)) {
    assert.ok(from.length > 0 && typeof to === 'string' && to.length > 0, `tw-phrases.json 的「${from}」格式不對`);
  }
});

// 常見的簡體專用字。只收繁體不會用到的字形（后、种、么這類繁體也用的字不收），避免誤判。
const SIMPLIFIED_ONLY = '软设网页语译词错误关闭这个们为时发选择显结请输储链键络项删历记录单区务档视图标将还对开来过现样国说经题问实验际认识让边达头买卖';

test('擴充套件的程式碼與介面文字沒有簡體字', () => {
  const pattern = new RegExp(`[${SIMPLIFIED_ONLY}]`, 'u');
  const files = EXTENSION_DIRS.flatMap((dir) => listFiles(dir, ['.js', '.mjs', '.html']));
  for (const file of files) {
    read(file)
      .split('\n')
      .forEach((line, i) => {
        const found = pattern.exec(line);
        assert.equal(found, null, `${file}:${i + 1} 有簡體字「${found?.[0]}」：${line.trim()}`);
      });
  }
  // 擴充功能頁面（chrome://extensions）顯示的名稱與說明
  for (const field of ['name', 'description']) {
    const found = pattern.exec(manifest[field] ?? '');
    assert.equal(found, null, `manifest.json 的 ${field} 有簡體字「${found?.[0]}」`);
  }
});
