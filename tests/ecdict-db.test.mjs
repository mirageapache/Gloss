import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { CANDIDATES, ENTRIES, importSteps, planImport } from '../background/ecdict-db.js';

const index = {
  version: 'v2',
  parts: [{ file: 'part-000.json' }, { file: 'part-001.json' }],
  lemmas: { file: 'lemmas.json' },
};

test('importSteps：每個分片一步，最後是候選 Lemma 表', () => {
  assert.deepEqual(importSteps(index), [
    { store: ENTRIES, file: 'part-000.json' },
    { store: ENTRIES, file: 'part-001.json' },
    { store: CANDIDATES, file: 'lemmas.json' },
  ]);
});

test('planImport：沒匯入過或版本不同就從頭開始', () => {
  assert.deepEqual(planImport(index, null), { startStep: 0, total: 3 });
  assert.deepEqual(planImport(index, { version: 'v1', stepsDone: 3 }), { startStep: 0, total: 3 });
});

test('planImport：同一個版本從上次完成的下一步繼續，startStep 等於 total 就是完成', () => {
  assert.deepEqual(planImport(index, { version: 'v2', stepsDone: 0 }), { startStep: 0, total: 3 });
  assert.deepEqual(planImport(index, { version: 'v2', stepsDone: 2 }), { startStep: 2, total: 3 });
  assert.deepEqual(planImport(index, { version: 'v2', stepsDone: 3 }), { startStep: 3, total: 3 });
});

test('planImport：進度格式不對就從頭開始，不會當成已完成', () => {
  for (const stepsDone of [undefined, null, '2', 1.5, -1, 4, 99, NaN]) {
    assert.deepEqual(planImport(index, { version: 'v2', stepsDone }), { startStep: 0, total: 3 }, String(stepsDone));
  }
  assert.deepEqual(planImport(index, {}), { startStep: 0, total: 3 });
});

test('實際的 index.json：分片與候選表的檔案都存在，筆數加總一致', () => {
  const real = JSON.parse(readFileSync(new URL('../data/ecdict/index.json', import.meta.url), 'utf8'));
  const steps = importSteps(real);
  assert.equal(steps.length, real.parts.length + 1);
  for (const step of steps) {
    assert.ok(existsSync(new URL(`../data/ecdict/${step.file}`, import.meta.url)), step.file);
  }
  assert.equal(real.parts.reduce((sum, part) => sum + part.entries, 0), real.entryCount);
});
