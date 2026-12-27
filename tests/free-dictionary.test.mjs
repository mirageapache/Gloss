import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_DEFINITIONS_PER_PART,
  MAX_PARTS_OF_SPEECH,
  MAX_SYNONYMS,
  fetchEnrichment,
  parseFreeDictionary,
} from '../background/free-dictionary.js';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const AUDIO = 'https://api.dictionaryapi.dev/media/pronunciations/en/';
const COMMONS = 'https://commons.wikimedia.org/w/index.php?curid=';

// API 實際回應的形狀（2026-12 的 prescribe，刪掉用不到的欄位）。
const PRESCRIBE = [
  {
    word: 'prescribe',
    phonetic: '/pɹɪˈskɹaɪb/',
    phonetics: [{ text: '/pɹɪˈskɹaɪb/', audio: `${AUDIO}prescribe-uk.mp3`, sourceUrl: `${COMMONS}9028859` }],
    meanings: [
      {
        partOfSpeech: 'verb',
        definitions: [
          { definition: 'To order (a drug or medical device) for use by a particular patient.', synonyms: [], antonyms: [], example: 'The doctor prescribed aspirin.' },
          { definition: 'To specify by writing as a required procedure or ritual.', synonyms: ['dictate'], antonyms: [] },
        ],
        synonyms: ['order', 'Prescribe'],
        antonyms: [],
      },
    ],
  },
];

test('parseFreeDictionary：定義、例句、同義詞、音標與錄音', () => {
  assert.deepEqual(parseFreeDictionary(PRESCRIBE, 'prescribe'), {
    phonetic: 'pɹɪˈskɹaɪb',
    meanings: [
      {
        pos: 'v.',
        definitions: [
          { text: 'To order (a drug or medical device) for use by a particular patient.', example: 'The doctor prescribed aspirin.' },
          { text: 'To specify by writing as a required procedure or ritual.' },
        ],
      },
    ],
    // 詞性底下與定義底下的同義詞合併；這個字自己（不分大小寫）不算
    synonyms: ['order', 'dictate'],
    audio: { url: `${AUDIO}prescribe-uk.mp3`, commonsPageId: 9028859 },
  });
});

test('parseFreeDictionary：多個字源的同一個詞性合併，每個詞性與詞性數量都有上限', () => {
  const definitions = (prefix, count) => Array.from({ length: count }, (_, i) => ({ definition: `${prefix}${i + 1}` }));
  const data = [
    { meanings: [{ partOfSpeech: 'verb', definitions: definitions('first verb ', 1) }] },
    {
      meanings: [
        { partOfSpeech: 'noun', definitions: definitions('noun ', 5) },
        { partOfSpeech: 'verb', definitions: definitions('second verb ', 5) },
        { partOfSpeech: 'adjective', definitions: definitions('adjective ', 1) },
        { partOfSpeech: 'adverb', definitions: definitions('adverb ', 1) },
        { partOfSpeech: 'interjection', definitions: definitions('interjection ', 1) },
        { partOfSpeech: 'particle', definitions: [{ definition: '   ' }] },
      ],
    },
  ];
  const { meanings } = parseFreeDictionary(data, 'run');
  assert.equal(meanings.length, MAX_PARTS_OF_SPEECH);
  assert.deepEqual(meanings.map((meaning) => meaning.pos), ['v.', 'n.', 'adj.', 'adv.']);
  assert.deepEqual(meanings[0].definitions, [{ text: 'first verb 1' }, { text: 'second verb 1' }]);
  assert.ok(meanings.every((meaning) => meaning.definitions.length <= MAX_DEFINITIONS_PER_PART));
});

test('parseFreeDictionary：表裡沒有的詞性照原樣，同義詞有上限', () => {
  const synonyms = Array.from({ length: 20 }, (_, i) => `synonym${i}`);
  const data = [{ meanings: [{ partOfSpeech: 'Phrasal Verb', definitions: [{ definition: 'To remove.' }], synonyms }] }];
  const parsed = parseFreeDictionary(data, 'take off');
  assert.equal(parsed.meanings[0].pos, 'phrasal verb');
  assert.deepEqual(parsed.synonyms, synonyms.slice(0, MAX_SYNONYMS));
});

test('parseFreeDictionary：錄音以美式優先，其次英式、澳洲', () => {
  const phonetics = [
    { audio: `${AUDIO}run-au.mp3`, sourceUrl: `${COMMONS}1` },
    { text: '/ɹʊn/', audio: '' },
    { text: '/ɹʌn/', audio: `${AUDIO}run-uk.mp3`, sourceUrl: `${COMMONS}2` },
    { text: '/ɹʌn/', audio: `${AUDIO}run-us.mp3`, sourceUrl: `${COMMONS}3` },
  ];
  assert.deepEqual(parseFreeDictionary([{ phonetics }], 'run').audio, { url: `${AUDIO}run-us.mp3`, commonsPageId: 3 });
  assert.deepEqual(parseFreeDictionary([{ phonetics: phonetics.slice(0, 3) }], 'run').audio, { url: `${AUDIO}run-uk.mp3`, commonsPageId: 2 });
  assert.deepEqual(parseFreeDictionary([{ phonetics: phonetics.slice(0, 2) }], 'run').audio, { url: `${AUDIO}run-au.mp3`, commonsPageId: 1 });
  // 沒有 phonetic 欄位時，用 phonetics 裡第一個有內容的音標
  assert.equal(parseFreeDictionary([{ phonetics }], 'run').phonetic, 'ɹʊn');
});

test('parseFreeDictionary：有 Commons 出處的錄音優先於沒有的，口音其次', () => {
  // 沒有出處的只能靠 Free Dictionary 自己的音檔網址，目前都下載不到
  const phonetics = [
    { audio: `${AUDIO}x-au.mp3`, sourceUrl: `${COMMONS}7` },
    { audio: `${AUDIO}x-uk.mp3`, sourceUrl: `${COMMONS}5` },
    { audio: `${AUDIO}x-us.mp3` },
  ];
  assert.deepEqual(parseFreeDictionary([{ phonetics }], 'x').audio, { url: `${AUDIO}x-uk.mp3`, commonsPageId: 5 });
  // 都沒有出處時照口音挑
  const withoutSource = phonetics.map(({ audio }) => ({ audio }));
  assert.deepEqual(parseFreeDictionary([{ phonetics: withoutSource }], 'x').audio, { url: `${AUDIO}x-us.mp3` });
});

test('parseFreeDictionary：出處不是 Commons 的檔案頁面時不帶 commonsPageId', () => {
  for (const sourceUrl of [undefined, '', 'not a url', 'http://commons.wikimedia.org/w/index.php?curid=5', 'https://evil.example/w/index.php?curid=5', `${COMMONS}abc`, `${COMMONS}0`]) {
    const parsed = parseFreeDictionary([{ phonetics: [{ audio: `${AUDIO}leaf-us.mp3`, sourceUrl }] }], 'leaf');
    assert.deepEqual(parsed.audio, { url: `${AUDIO}leaf-us.mp3` }, String(sourceUrl));
  }
});

test('parseFreeDictionary：沒有錄音時 audio 是 null', () => {
  const parsed = parseFreeDictionary([{ phonetics: [], meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'High blood pressure.' }] }] }], 'hypertension');
  assert.equal(parsed.audio, null);
  assert.equal(parsed.phonetic, '');
});

test('parseFreeDictionary：不是預期的形狀或沒有內容時回傳 null', () => {
  for (const data of [null, undefined, 'text', {}, { title: 'No Definitions Found' }, [], [null, 3, 'x'], [{}], [{ meanings: 'x', phonetics: 5 }], [{ meanings: [{ definitions: [{}] }] }]]) {
    assert.equal(parseFreeDictionary(data, 'word'), null, JSON.stringify(data));
  }
});

function stubFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return handler(url, options);
  };
  return calls;
}

test('fetchEnrichment：字放在網址裡（已編碼），不帶 cookie 與 referrer', async () => {
  const calls = stubFetch(() => new Response(JSON.stringify(PRESCRIBE)));
  const enrichment = await fetchEnrichment('take off');
  assert.equal(enrichment.meanings[0].pos, 'v.');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.dictionaryapi.dev/api/v2/entries/en/take%20off');
  assert.equal(calls[0].options.credentials, 'omit');
  assert.equal(calls[0].options.referrerPolicy, 'no-referrer');
  assert.ok(calls[0].options.signal instanceof AbortSignal);
});

test('fetchEnrichment：查不到（404）回傳 null，其他錯誤丟出例外', async () => {
  stubFetch(() => new Response(JSON.stringify({ title: 'No Definitions Found' }), { status: 404 }));
  assert.equal(await fetchEnrichment('metformin'), null);
  stubFetch(() => new Response('slow down', { status: 429 }));
  await assert.rejects(fetchEnrichment('run'), /HTTP 429/);
  stubFetch(() => new Response('<html>not json</html>'));
  await assert.rejects(fetchEnrichment('run'));
  stubFetch(() => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(fetchEnrichment('run'), /Failed to fetch/);
});
