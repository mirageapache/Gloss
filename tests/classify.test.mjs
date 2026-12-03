import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyLookup, dictionaryQueryForms } from '../background/classify.js';
import { normalizeSelection } from '../background/lookup.js';

const classify = (text) => classifyLookup(normalizeSelection(text));

test('classifyLookup：1 個字是 Word', () => {
  for (const text of ['prescribed', "don't", 'well-being', 'e.g.', 'U.S.', 'COVID-19', 'C++', '"antibiotics,"', '(see', 'word...']) {
    assert.equal(classify(text), 'word', text);
  }
});

test('classifyLookup：2～4 個字是 Phrase', () => {
  assert.equal(classify('take off'), 'phrase');
  assert.equal(classify('in spite of'), 'phrase');
  assert.equal(classify('as a matter of'), 'phrase');
  assert.equal(classify('高血壓 hypertension'), 'phrase');
});

test('classifyLookup：5 個字以上是 Passage', () => {
  assert.equal(classify('as a matter of fact'), 'passage');
  assert.equal(classify('The doctor prescribed antibiotics for the infection.'), 'passage');
});

test('classifyLookup：只有標點或表情符號的片段不算一個字', () => {
  assert.equal(classify('word —'), 'word');
  assert.equal(classify('great 👍'), 'word');
  assert.equal(classify('“ take off ”'), 'phrase');
  assert.equal(classify('a - b - c - d'), 'phrase');
});

test('classifyLookup：換行、不間斷空格與零寬空格經過 normalizeSelection 後不影響字數', () => {
  assert.equal(classify('take\noff'), 'phrase');
  assert.equal(classify('take\u00A0off'), 'phrase');
  assert.equal(classify('take\u200Boff'), 'word');
});

test('dictionaryQueryForms：去掉外層的引號、括號與標點，依序嘗試去掉結尾句點、原樣、轉小寫', () => {
  assert.deepEqual(dictionaryQueryForms('Antibiotics.'), ['Antibiotics', 'Antibiotics.', 'antibiotics', 'antibiotics.']);
  assert.deepEqual(dictionaryQueryForms('"prescribed,"'), ['prescribed']);
  assert.deepEqual(dictionaryQueryForms('(see)'), ['see']);
  assert.deepEqual(dictionaryQueryForms('word.)'), ['word', 'word.']);
  assert.deepEqual(dictionaryQueryForms('word...'), ['word', 'word...']);
  assert.deepEqual(dictionaryQueryForms('word…'), ['word']);
  assert.deepEqual(dictionaryQueryForms('¿Qué?'), ['Qué', 'qué']);
  assert.deepEqual(dictionaryQueryForms('— hello —'), ['hello']);
  assert.deepEqual(dictionaryQueryForms('( see )'), ['see']);
});

test('dictionaryQueryForms：句尾的句點先去掉，不會先查到 in.、No. 這類縮寫', () => {
  assert.deepEqual(dictionaryQueryForms('in.'), ['in', 'in.']);
  assert.deepEqual(dictionaryQueryForms('No.'), ['No', 'No.', 'no', 'no.']);
});

test('dictionaryQueryForms：縮寫保留句點', () => {
  assert.deepEqual(dictionaryQueryForms('e.g.'), ['e.g.', 'e.g']);
  assert.deepEqual(dictionaryQueryForms('U.S.'), ['U.S.', 'U.S', 'u.s.', 'u.s']);
});

test('dictionaryQueryForms：字本身的符號不去掉', () => {
  assert.deepEqual(dictionaryQueryForms('C++'), ['C++', 'c++']);
  assert.deepEqual(dictionaryQueryForms('C#'), ['C#', 'c#']);
  assert.deepEqual(dictionaryQueryForms('.NET'), ['.NET', '.net']);
  assert.deepEqual(dictionaryQueryForms('-ing'), ['-ing']);
  assert.deepEqual(dictionaryQueryForms('COVID-19'), ['COVID-19', 'covid-19']);
  assert.deepEqual(dictionaryQueryForms('3.5'), ['3.5']);
});

test('dictionaryQueryForms：撇號統一成直撇號，所有格另外嘗試去掉 \'s', () => {
  assert.deepEqual(dictionaryQueryForms('don’t'), ["don't"]);
  assert.deepEqual(dictionaryQueryForms('don\u02BCt'), ["don't"]);
  assert.deepEqual(dictionaryQueryForms('‘Don’t’'), ["Don't", "don't"]);
  assert.deepEqual(dictionaryQueryForms('doctor’s'), ["doctor's", 'doctor']);
  assert.deepEqual(dictionaryQueryForms("Doctor's,"), ["Doctor's", "doctor's", 'Doctor', 'doctor']);
});

test('dictionaryQueryForms：Phrase 也去掉外層的標點', () => {
  assert.deepEqual(dictionaryQueryForms('“take off,”'), ['take off']);
  assert.deepEqual(dictionaryQueryForms('Take Off.'), ['Take Off', 'Take Off.', 'take off', 'take off.']);
});

test('dictionaryQueryForms：沒有字母或數字時回傳空陣列', () => {
  assert.deepEqual(dictionaryQueryForms('—'), []);
  assert.deepEqual(dictionaryQueryForms('...'), []);
  assert.deepEqual(dictionaryQueryForms('"()"'), []);
});
