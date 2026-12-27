import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_ENRICH_WORDS, handleEnrich } from '../background/enrich.js';

function stubFreeDictionary(results) {
  const calls = [];
  const fetchEnrichment = async (word) => {
    calls.push(word);
    const result = results[word];
    if (result instanceof Error) throw result;
    return result ?? null;
  };
  return { calls, dependencies: { fetchEnrichment } };
}

const LEAF = { phonetic: 'liːf', meanings: [{ pos: 'n.', definitions: [{ text: 'Part of a plant.' }] }], synonyms: [], audio: null };

test('handleEnrich：每個 Lemma 各查一次，回應的順序與 words 相同', async () => {
  const { calls, dependencies } = stubFreeDictionary({ leaf: LEAF });
  const response = await handleEnrich({ type: 'enrich', requestId: 'r', words: ['leave', 'leaf'] }, dependencies);
  assert.deepEqual(response, { ok: true, enrichments: [null, LEAF] });
  assert.deepEqual(calls, ['leave', 'leaf']);
});

test('handleEnrich：某個字查詢失敗時該字回空值，不影響其他字', async () => {
  const { dependencies } = stubFreeDictionary({ leave: new Error('HTTP 500'), leaf: LEAF });
  assert.deepEqual(await handleEnrich({ words: ['leave', 'leaf'] }, dependencies), { ok: true, enrichments: [null, LEAF] });
});

test('handleEnrich：Phrase 也查，前後空白與看不見的字元先去掉', async () => {
  const { calls, dependencies } = stubFreeDictionary({});
  assert.deepEqual(await handleEnrich({ words: [' take\u00A0off\u200B '] }, dependencies), { ok: true, enrichments: [null] });
  assert.deepEqual(calls, ['take off']);
});

test('handleEnrich：不是 1～2 個 Word 或 Phrase 就不送出任何請求', async () => {
  const invalid = [
    undefined,
    'prescribe',
    [],
    Array.from({ length: MAX_ENRICH_WORDS + 1 }, () => 'word'),
    [42],
    [''],
    ['中文'],
    ['12345'],
    ['prescribe', null],
    // Passage 不送到 Free Dictionary
    ['The doctor prescribed antibiotics yesterday'],
    ['leaf', 'one two three four five'],
  ];
  for (const words of invalid) {
    const { calls, dependencies } = stubFreeDictionary({});
    assert.deepEqual(await handleEnrich({ words }, dependencies), { ok: false, error: 'invalid' }, JSON.stringify(words));
    assert.equal(calls.length, 0, JSON.stringify(words));
  }
});
