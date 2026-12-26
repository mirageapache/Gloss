import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findEntries, parseInflections, parseSenses } from '../background/dictionary.js';
import { suffixGuesses } from '../background/lemmatizer.js';

test('parseSenses：一行一個意思，取出開頭的詞性標記', () => {
  assert.deepEqual(parseSenses('v. 開處方；規定\nvt. & vi. 開藥方\n[網路] 處方\n\n'), [
    { pos: 'v.', text: '開處方；規定' },
    { pos: 'vt. & vi.', text: '開藥方' },
    { pos: '', text: '[網路] 處方' },
  ]);
  assert.deepEqual(parseSenses('a. 左邊的\nadv. 向左'), [
    { pos: 'a.', text: '左邊的' },
    { pos: 'adv.', text: '向左' },
  ]);
  assert.deepEqual(parseSenses(''), []);
});

test('parseInflections：依固定順序列出不重複的變化形，不含 0: 與 1:', () => {
  assert.deepEqual(parseInflections('p:prescribed/d:prescribed/i:prescribing/3:prescribes'), [
    'prescribed',
    'prescribing',
    'prescribes',
  ]);
  assert.deepEqual(parseInflections('0:leave/1:p/s:lefts'), ['lefts']);
  assert.deepEqual(parseInflections(''), []);
});

test('suffixGuesses：規則變化的原形猜測，依優先順序', () => {
  assert.deepEqual(suffixGuesses('studies'), ['study', 'studie']);
  assert.deepEqual(suffixGuesses('timestamps'), ['timestamp']);
  assert.deepEqual(suffixGuesses('regexes'), ['regexe', 'regex']);
  assert.deepEqual(suffixGuesses('lowercased'), ['lowercase', 'lowercas']);
  assert.deepEqual(suffixGuesses('gzipped'), ['gzippe', 'gzipp', 'gzip']);
  assert.deepEqual(suffixGuesses('lowercasing'), ['lowercas', 'lowercase']);
  assert.deepEqual(suffixGuesses('bugging'), ['bugg', 'bugge', 'bug']);
});

test('suffixGuesses：不猜的情況', () => {
  assert.deepEqual(suffixGuesses('glass'), []); // -ss 不是複數
  assert.deepEqual(suffixGuesses('cjs'), []); // 太短
  assert.deepEqual(suffixGuesses('c++'), []);
  assert.deepEqual(suffixGuesses("don't"), []);
  assert.deepEqual(suffixGuesses('word'), []);
});

// 依 ECDICT 匯入後的格式做的小詞庫：entries 與 candidates 的 key 都是小寫。
const record = (word, translation, exchange = '') => ({ word, phonetic: '', translation, exchange, frequency: 0 });
const ENTRIES = new Map(
  [
    record('prescribe', 'v. 開處方', 'p:prescribed/d:prescribed/i:prescribing/3:prescribes'),
    record('leave', 'v. 離開', 'p:left/d:left'),
    record('leaf', 'n. 葉子', 's:leaves'),
    record('left', 'a. 左邊的'),
    record('Polish', 'a. 波蘭的'),
    record('polish', 'v. 擦亮'),
    record('doctor', 'n. 醫生', 's:doctors'),
    record('e.g.', 'abbr. 例如'),
    record('take off', 'v. 起飛'),
    record('accessor', 'n. 存取子'),
    record('timestamp', 'n. 時間戳記'),
    record('Arg', 'abbr. 精胺酸'),
  ].map((r) => [r.word.toLowerCase(), r]),
);
const CANDIDATES = new Map([
  ['prescribed', ['prescribe']],
  ['leaves', ['leave', 'leaf']],
  ['left', ['leave', 'left']],
  ['polished', ['polish']],
  ['doctors', ['doctor']],
]);
// 和真正的 IndexedDB 一樣是非同步，查不到回傳 undefined；同時記下查過的 key。
function memoryStore() {
  const reads = [];
  return {
    reads,
    entry: async (key) => (reads.push(`entry:${key}`), ENTRIES.get(key)),
    candidates: async (key) => (reads.push(`candidates:${key}`), CANDIDATES.get(key)),
  };
}
const words = (found) => found?.entries.map((entry) => entry.word);

test('findEntries：變化形顯示候選 Lemma 的詞條', async () => {
  const found = await findEntries('prescribed', 'word', memoryStore());
  assert.deepEqual(found, {
    query: 'prescribed',
    guessed: false,
    entries: [
      {
        word: 'prescribe',
        phonetic: '',
        senses: [{ pos: 'v.', text: '開處方' }],
        inflections: ['prescribed', 'prescribing', 'prescribes'],
      },
    ],
  });
  assert.deepEqual(words(await findEntries('leaves', 'word', memoryStore())), ['leave', 'leaf']);
  assert.deepEqual(words(await findEntries('left', 'word', memoryStore())), ['leave', 'left']);
});

test('findEntries：不在候選表的字查它自己', async () => {
  assert.deepEqual(words(await findEntries('timestamp', 'word', memoryStore())), ['timestamp']);
});

test('findEntries：句首大寫、句尾句點、引號、所有格', async () => {
  const sentenceEnd = await findEntries('Prescribed.', 'word', memoryStore());
  assert.equal(sentenceEnd.query, 'Prescribed');
  assert.deepEqual(words(sentenceEnd), ['prescribe']);
  assert.deepEqual(words(await findEntries('“e.g.”', 'word', memoryStore())), ['e.g.']);
  const possessive = await findEntries("doctor's", 'word', memoryStore());
  assert.equal(possessive.query, 'doctor');
  assert.deepEqual(words(possessive), ['doctor']);
});

test('findEntries：大小寫不同的寫法只查一次', async () => {
  const store = memoryStore();
  await findEntries('Zzzq', 'word', store);
  assert.deepEqual(store.reads, ['candidates:zzzq', 'entry:zzzq']);
});

test('findEntries：候選表與原字都查不到時依字尾規則猜，標記 guessed', async () => {
  const found = await findEntries('accessors', 'word', memoryStore());
  assert.equal(found.guessed, true);
  assert.equal(found.query, 'accessors');
  assert.deepEqual(words(found), ['accessor']);
  assert.equal((await findEntries('timestamps', 'word', memoryStore())).guessed, true);
});

test('findEntries：字尾規則只採用全小寫的詞條（args 不是縮寫 Arg 的變化形）', async () => {
  assert.equal(await findEntries('args', 'word', memoryStore()), null);
});

test('findEntries：句尾的句點先去掉', async () => {
  ENTRIES.set('in.', record('in.', 'abbr. 英寸'));
  ENTRIES.set('in', record('in', 'prep. 在…裡面'));
  try {
    assert.deepEqual(words(await findEntries('in.', 'word', memoryStore())), ['in']);
    assert.deepEqual(words(await findEntries('e.g.', 'word', memoryStore())), ['e.g.']);
  } finally {
    ENTRIES.delete('in.');
    ENTRIES.delete('in');
  }
});

test('findEntries：查不到回傳 null', async () => {
  assert.equal(await findEntries('zzzq', 'word', memoryStore()), null);
  assert.equal(await findEntries('—', 'word', memoryStore()), null);
});

test('findEntries：Phrase 整串查，不做詞形還原', async () => {
  const found = await findEntries('Take off,', 'phrase', memoryStore());
  assert.equal(found.query, 'Take off');
  assert.deepEqual(words(found), ['take off']);
  const store = memoryStore();
  assert.equal(await findEntries('took offs', 'phrase', store), null);
  assert.ok(store.reads.every((read) => read.startsWith('entry:')));
});
