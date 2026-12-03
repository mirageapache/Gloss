import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPhraseConverter, toTaiwanUsage as toTaiwanUsageViaFetch } from '../background/tw-usage.js';

const table = JSON.parse(readFileSync(new URL('../data/tw-phrases.json', import.meta.url), 'utf8'));
// 實際的 toTaiwanUsage 在 service worker 裡用 fetch 讀對照表；這裡直接用同一份對照表建立轉換函式。
const toTaiwanUsage = createPhraseConverter(table);

test('createPhraseConverter 由左到右做最長比對', () => {
  const convert = createPhraseConverter({ 視頻: '影片', 視頻會議: '視訊會議', 會議: '開會' });
  assert.equal(convert('視頻會議的視頻'), '視訊會議的影片');
  assert.equal(convert('沒有要換的字'), '沒有要換的字');
  assert.equal(convert(''), '');
});

test('createPhraseConverter 的保護詞條整串原樣保留', () => {
  const convert = createPhraseConverter({ 內存: '記憶體', 海內存知己: '海內存知己' });
  assert.equal(convert('海內存知己，內存不足'), '海內存知己，記憶體不足');
});

test('createPhraseConverter 接受空的對照表', () => {
  assert.equal(createPhraseConverter({})('軟件'), '軟件');
});

test('大陸用語轉成台灣用語', () => {
  assert.equal(toTaiwanUsage('伺服器將用戶資訊儲存在記憶體中。'), '伺服器將使用者資訊儲存在記憶體中。');
  assert.equal(toTaiwanUsage('優化演算法'), '最佳化演算法');
  assert.equal(toTaiwanUsage('軟件、視頻、默認、阿司匹林'), '軟體、影片、預設、阿斯匹靈');
  assert.equal(toTaiwanUsage('唐氏綜合症與代謝綜合徵'), '唐氏症與代謝症候群');
});

test('在台灣也正確的用語不被改掉', () => {
  for (const text of [
    '手術在局部麻醉下進行。',
    '運動可改善血液循環。',
    '研究遵循標準手術程序。',
    '請參閱這份文件的模型參數。',
    '藥物交互作用',
    '直接口服給藥',
    '他在線上等候',
    '界面活性劑',
    '前列腺素',
    '智能障礙',
  ]) {
    assert.equal(toTaiwanUsage(text), text);
  }
});

test('跨詞邊界的字串不被誤判', () => {
  for (const text of [
    '藥物在體內存在的時間',
    '電視頻道',
    '刺激光感受器',
    '評估綜合症狀',
    '不勝枚舉',
    '適用戶外活動',
    '螢光標記抗體',
    '小鼠標本',
    '致死機率',
    '不應忽視頻尿症狀',
    '醫師相信息肉是良性的',
    '修正電子病歷',
    '體重改變量',
    '左炔諾孕酮',
    '劑量計算法',
    '細胞內存取',
    '完成許多任務',
    '中文檔案',
    '連線程式',
    '醫療團隊列出',
    '帕金森病理',
    '兼容並蓄',
    '法屬圭亞那',
  ]) {
    assert.equal(toTaiwanUsage(text), text);
  }
});

test('對照表：轉換結果再轉一次不會變（value 裡不含會被替換的 key）', () => {
  for (const [key, value] of Object.entries(table)) {
    assert.equal(toTaiwanUsage(value), value, `${key} → ${value}`);
  }
});

test('對照表：key 與 value 都是非空字串，而且沒有簡體字形的常見字', () => {
  for (const [key, value] of Object.entries(table)) {
    assert.ok(key.length > 0 && typeof value === 'string' && value.length > 0, key);
    assert.doesNotMatch(key + value, /[软视频网络认务综调数据码]/, key);
  }
});

test('toTaiwanUsage 用 fetch 讀對照表，讀取失敗不快取，下次重試', async () => {
  const realFetch = globalThis.fetch;
  const tableText = readFileSync(new URL('../data/tw-phrases.json', import.meta.url), 'utf8');
  let calls = 0;
  try {
    globalThis.fetch = async (url) => {
      calls++;
      assert.match(String(url), /\/data\/tw-phrases\.json$/);
      return calls === 1 ? new Response('', { status: 500 }) : new Response(tableText);
    };
    await assert.rejects(toTaiwanUsageViaFetch('軟件'), /HTTP 500/);
    assert.equal(await toTaiwanUsageViaFetch('軟件'), '軟體');
    assert.equal(await toTaiwanUsageViaFetch('視頻'), '影片');
    assert.equal(calls, 2); // 成功之後就快取，不再讀取
  } finally {
    globalThis.fetch = realFetch;
  }
});
