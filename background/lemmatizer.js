// 詞形還原的備援（dev_plan.md 4.3、ADR 0005）。候選 Lemma 表（建置時由 ECDICT 與 lemma.en.txt 算好）
// 查不到時，才依字尾規則猜原形：複數、過去式、進行式的規則變化。
// 只產生猜測，呼叫端只採用 ECDICT 裡真的有的原形，猜錯的寫法查不到詞條就自然被略過。

const MIN_LENGTH = 3; // 太短的猜測（cjs → cj）多半是縮寫，不採用
const DOUBLED_ED = /([b-df-hj-np-tv-z])\1ed$/; // gzipped → gzip
const DOUBLED_ING = /([b-df-hj-np-tv-z])\1ing$/; // bugging → bug

// word 是小寫的字。回傳依優先順序排列的猜測原形，不含原字。
export function suffixGuesses(word) {
  if (!/^[a-z][a-z-]*$/.test(word)) return [];
  const guesses = [];
  const strip = (count, add = '') => guesses.push(word.slice(0, -count) + add);

  if (word.endsWith('ies')) {
    strip(3, 'y'); // studies → study
    strip(1);
  } else if (word.endsWith('s') && !word.endsWith('ss')) {
    strip(1); // timestamps → timestamp、newlines → newline
    if (word.endsWith('es')) strip(2); // regexes → regex
  } else if (word.endsWith('ied')) {
    strip(3, 'y');
  } else if (word.endsWith('ed')) {
    strip(1); // lowercased → lowercase
    strip(2); // versioned → version
    if (DOUBLED_ED.test(word)) strip(3);
  } else if (word.endsWith('ing')) {
    strip(3); // linting → lint
    strip(3, 'e'); // lowercasing → lowercase
    if (DOUBLED_ING.test(word)) strip(4);
  }
  return [...new Set(guesses)].filter((guess) => guess.length >= MIN_LENGTH && guess !== word);
}
