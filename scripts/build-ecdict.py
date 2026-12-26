#!/usr/bin/env python3
"""把 ECDICT 轉成 Gloss 用的繁體中文（台灣用語）詞庫，輸出到 data/ecdict/。

做的事（dev_plan.md 3.1、4.3、ADR 0002、ADR 0004）：
- 只保留有中文釋義的詞條；只留音標、中文釋義、詞形變化與詞頻，不依詞頻篩選。
  英文釋義不留，由 Free Dictionary API 補上（dev_plan.md 4.4）。
- 中文（釋義與少數音標裡的註記）先用 OpenCC 的 s2tw 只轉字形，再套用 data/tw-phrases.json 的
  台灣用語（最長比對替換）。不用 s2twp：它會把台灣也正確的詞改壞（ADR 0002）。
- 建立「查詢的字 → 候選 Lemma」表（lemmas.json），候選已排序、最多 2 個，執行時直接使用。
- 詞條切成數 MB 的分片（part-NNN.json）並產生 index.json，讓 Options 頁面分批匯入、可以續傳。

用法（在 repo 根目錄）：
    pip install -r scripts/requirements.txt
    python scripts/build-ecdict.py

ECDICT 原始檔會下載到 .cache/ecdict/（不進版控），固定使用 ECDICT_COMMIT 那個版本並核對 SHA-256，
同樣的輸入每次產生的輸出都相同。
"""

import argparse
import csv
import hashlib
import json
import re
import sys
import urllib.request
from pathlib import Path

import opencc

ECDICT_REPO = 'skywind3000/ECDICT'
ECDICT_COMMIT = '39cfb9672c0906b63569e0453c2e6abfb9ab182a'
SOURCE_SHA256 = {
    'ecdict.csv': 'd1ecbdf9ee2b920afb6f430ca6b6bb9f559588cf0dff86e04bd255f9390843cc',
    'lemma.en.txt': 'e255b097404e3e0052060e2ddf6e15a1414f577071d63d51d2ca0ce9dacee0fc',
    'LICENSE': 'f8552dd246f61a4e064569eae6194a01c6b3d63b03bf27c6ca863593c549ed0f',
}

ROOT = Path(__file__).resolve().parent.parent
PHRASE_TABLE = ROOT / 'data' / 'tw-phrases.json'

# 每個分片的大約大小。太大匯入時一次佔太多記憶體，太小則檔案太多。
PART_TARGET_BYTES = 4_000_000

# 彈窗最多顯示幾個候選 Lemma（dev_plan.md 4.3）。
MAX_CANDIDATES = 2

# exchange 欄位裡代表「這個字的變化形」的類型：
# p 過去式、d 過去分詞、i 現在分詞、3 第三人稱單數、s 複數、r 比較級、t 最高級、f 其他寫法。
# 0 是「這個字的原形」，1 是它屬於原形的哪種變化，不是變化形本身。
INFLECTION_TYPES = {'p', 'd', 'i', '3', 's', 'r', 't', 'f'}


def sha256_of(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            digest.update(chunk)
    return digest.hexdigest()


def download_sources(source_dir):
    """下載缺少或內容不符的原始檔。先寫到 .part，核對 SHA-256 後才改名，中斷的下載不會被當成完整的檔案。"""
    source_dir.mkdir(parents=True, exist_ok=True)
    for name, expected in SOURCE_SHA256.items():
        path = source_dir / name
        if path.exists() and sha256_of(path) == expected:
            continue
        url = f'https://raw.githubusercontent.com/{ECDICT_REPO}/{ECDICT_COMMIT}/{name}'
        print(f'下載 {url}')
        partial = path.with_name(name + '.part')
        with urllib.request.urlopen(url, timeout=60) as response, open(partial, 'wb') as out:
            while chunk := response.read(1 << 20):
                out.write(chunk)
        actual = sha256_of(partial)
        if actual != expected:
            partial.unlink()
            raise SystemExit(f'{name} 的 SHA-256 不符（{actual}），請確認 ECDICT_COMMIT 與 SOURCE_SHA256')
        partial.replace(path)


def create_phrase_converter(table):
    """與 background/tw-usage.js 的 createPhraseConverter 相同的規則：
    由左到右，在每個位置找最長的 key 替換，找不到就原樣保留一個字元。
    key 與 value 相同的保護詞條會整串原樣保留。"""
    max_key_length = max((len(key) for key in table), default=0)
    first_chars = {key[0] for key in table}

    def convert(text):
        result = []
        index = 0
        while index < len(text):
            matched = 0
            if text[index] in first_chars:
                for length in range(min(max_key_length, len(text) - index), 0, -1):
                    replacement = table.get(text[index:index + length])
                    if replacement is not None:
                        result.append(replacement)
                        matched = length
                        break
            if matched == 0:
                result.append(text[index])
                matched = 1
            index += matched
        return ''.join(result)

    return convert


# ECDICT 的 CSV 用反斜線跳脫：\n 換行、\r（多餘的，去掉）、\\ 反斜線本身。
ESCAPES = {'n': '\n', 'r': '', 't': ' ', '\\': '\\'}


def unescape(text):
    return re.sub(r'\\(.)', lambda m: ESCAPES.get(m.group(1), m.group(0)), text)


def clean_translation(text):
    # 跳脫還原後還剩的反斜線是原始資料的錯誤（例如 fan mail 的「影迷\\\\,」），中文釋義用不到反斜線
    lines = (line.strip() for line in unescape(text).replace('\\', '').split('\n'))
    return '\n'.join(line for line in lines if line)


def clean_phonetic(text):
    phonetic = unescape(text).strip()
    # 約 1,300 筆音標夾著成串的反斜線，是原始資料的錯誤，寧可不顯示音標
    return '' if '\\' in phonetic else phonetic


def frequency_rank(row):
    """詞頻排名（數字越小越常用）。優先用當代語料的 frq，沒有時用 BNC；都沒有時回傳 0，代表未知。"""
    for field in ('frq', 'bnc'):
        value = int(row[field] or 0)
        if value > 0:
            return value
    return 0


def parse_exchange(exchange):
    """'d:prescribed/i:prescribing' → [('d', 'prescribed'), ('i', 'prescribing')]"""
    pairs = []
    for part in exchange.split('/'):
        kind, sep, value = part.partition(':')
        if sep and value:
            pairs.append((kind, value))
    return pairs


def build_entries(csv_path, to_taiwan):
    """回傳詞條清單，每一筆是 [word, phonetic, translation, exchange, frequency]。"""
    entries = []
    with open(csv_path, encoding='utf-8', newline='') as f:
        for row in csv.DictReader(f):
            translation = clean_translation(row['translation'])
            if not translation:
                continue
            entries.append([
                row['word'],
                to_taiwan(clean_phonetic(row['phonetic'])),
                to_taiwan(translation),
                row['exchange'],
                frequency_rank(row),
            ])
    return entries


def inflections_of(word, exchange):
    """這個字自己的變化形（不含指回自己的，例如 prescribed 的 d:prescribed）。"""
    forms = []
    for kind, value in parse_exchange(exchange):
        if kind in INFLECTION_TYPES:
            forms.extend(form.strip() for form in value.split(',') if form.strip() and form.strip() != word)
    return forms


def is_base_form(word, exchange):
    """dev_plan.md 4.3：沒有 0: 原形標記，或有自己的詞形變化，就是原形（例如 saw 既是 see 的過去式，也是名詞「鋸子」）。"""
    has_lemma = any(kind == '0' for kind, _ in parse_exchange(exchange))
    return not has_lemma or bool(inflections_of(word, exchange))


# 釋義裡有形容詞或副詞的意思：left（左邊的）、used（二手的）、lying（橫躺的）這類字雖然是變化形，
# 本身也是常用的字，要和原形一起列為候選。名詞不算，否則 doctors 這類複數也會重複列出自己。
OWN_MEANING = re.compile(r'^(a|adj|adv)\.', re.MULTILINE)


def build_candidate_table(entries, lemma_txt_path):
    """回傳 {小寫的查詢字: [候選 Lemma…]}，最多 MAX_CANDIDATES 個，已依詞頻排序。

    候選 = 反查得到的 Lemma，加上這個字本身（如果它也是原形，或有自己的形容詞、副詞意思）。只列出反查得到 Lemma 的字；
    不在表裡的字，執行時候選就是它自己。比對不分大小寫（ECDICT 沒有只差在大小寫的重複詞條，
    但 Polish、China 這類常用字只有大寫的詞條）；候選用詞庫裡的原始寫法。"""
    canonical = {word.lower(): word for word, *_ in entries}
    # 匯入時以小寫的字當 IndexedDB 的 key，只差在大小寫的詞條會互相覆蓋
    assert len(canonical) == len(entries), 'ECDICT 出現只差在大小寫的重複詞條'
    frequency = {word: freq for word, _, _, _, freq in entries}
    base = {word for word, _, _, exchange, _ in entries if is_base_form(word, exchange)}
    own_meaning = {word for word, _, translation, _, _ in entries if OWN_MEANING.search(translation)}
    candidates = {}

    def add(form, lemma):
        lemma = canonical.get(lemma.lower())
        if lemma is not None and lemma.lower() != form.lower():
            candidates.setdefault(form.lower(), set()).add(lemma)

    for word, _, _, exchange, _ in entries:
        for kind, value in parse_exchange(exchange):
            if kind == '0':
                add(word, value)
        for form in inflections_of(word, exchange):
            add(form, word)

    # lemma.en.txt：「lemma/詞頻 -> 變化形,變化形」，分號開頭是註解。
    # 只用來補 ECDICT 沒有標出原形的字：這個字在 ECDICT 是原形時不採用，
    # 否則 they → it、princess → princes 這類錯誤的對應會蓋過字本身。
    with open(lemma_txt_path, encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith(';') or '->' not in line:
                continue
            head, forms = line.split('->', 1)
            lemma = head.split('/')[0].strip()
            for form in (form.strip() for form in forms.split(',')):
                if form and canonical.get(form.lower()) not in base:
                    add(form, lemma)

    def sort_key(word):
        freq = frequency[word]
        return (freq == 0, freq, word)  # 未知詞頻排最後；同詞頻依字母排，輸出才穩定

    table = {}
    for form, lemmas in sorted(candidates.items()):
        own = canonical.get(form)
        if own in base or own in own_meaning:
            lemmas = lemmas | {own}
        table[form] = sorted(lemmas, key=sort_key)[:MAX_CANDIDATES]
    return table


def to_json(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def split_parts(entries):
    parts, current, size = [], [], 2  # 2：陣列的方括號
    for entry in entries:
        encoded = len(to_json(entry).encode('utf-8')) + 1  # +1：逗號
        if current and size + encoded > PART_TARGET_BYTES:
            parts.append(current)
            current, size = [], 2
        current.append(entry)
        size += encoded
    if current:
        parts.append(current)
    return parts


def write_output(out_dir, entries, candidates, license_text):
    out_dir.mkdir(parents=True, exist_ok=True)
    for old in out_dir.glob('part-*.json'):
        old.unlink()

    digest = hashlib.sha256()
    part_info = []
    for number, part in enumerate(split_parts(entries)):
        name = f'part-{number:03d}.json'
        data = to_json(part).encode('utf-8')
        (out_dir / name).write_bytes(data)
        digest.update(data)
        part_info.append({'file': name, 'entries': len(part), 'bytes': len(data)})

    lemma_data = to_json(candidates).encode('utf-8')
    (out_dir / 'lemmas.json').write_bytes(lemma_data)
    digest.update(lemma_data)

    (out_dir / 'LICENSE-ECDICT.txt').write_text(license_text, encoding='utf-8', newline='\n')

    index = {
        'format': 1,
        # 內容的雜湊：詞庫內容改變時版本才會變，Options 頁面據此判斷要不要重新匯入
        'version': digest.hexdigest()[:16],
        'source': {
            'name': 'ECDICT',
            'url': f'https://github.com/{ECDICT_REPO}',
            'commit': ECDICT_COMMIT,
            'license': 'MIT（見 LICENSE-ECDICT.txt）',
        },
        # frequency 是詞頻排名，數字越小越常用，0 代表未知
        'fields': ['word', 'phonetic', 'translation', 'exchange', 'frequency'],
        'entryCount': len(entries),
        'parts': part_info,
        # {小寫的查詢字: [候選 Lemma…]}，已排序（詞頻排名由小到大，未知排最後，同名次依字母）
        'lemmas': {'file': 'lemmas.json', 'forms': len(candidates), 'bytes': len(lemma_data)},
    }
    (out_dir / 'index.json').write_text(to_json(index) + '\n', encoding='utf-8', newline='\n')
    return index


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--source', type=Path, default=ROOT / '.cache' / 'ecdict', help='ECDICT 原始檔的資料夾')
    parser.add_argument('--out', type=Path, default=ROOT / 'data' / 'ecdict', help='輸出資料夾')
    args = parser.parse_args()

    download_sources(args.source)

    s2tw = opencc.OpenCC('s2tw')
    to_phrases = create_phrase_converter(json.loads(PHRASE_TABLE.read_text(encoding='utf-8')))

    def to_taiwan(text):
        return to_phrases(s2tw.convert(text)) if text else text

    print('轉換詞條…')
    entries = build_entries(args.source / 'ecdict.csv', to_taiwan)
    print('建立候選 Lemma 表…')
    candidates = build_candidate_table(entries, args.source / 'lemma.en.txt')
    index = write_output(args.out, entries, candidates, (args.source / 'LICENSE').read_text(encoding='utf-8'))

    total = sum(part['bytes'] for part in index['parts']) + index['lemmas']['bytes']
    print(f"詞條 {index['entryCount']:,} 筆，分成 {len(index['parts'])} 片；候選 Lemma 表 {index['lemmas']['forms']:,} 個字")
    print(f'總大小 {total / 1e6:.1f} MB（超過約 60 MB 時依 dev_plan.md 3.1 討論是否篩選）')
    print(f"版本 {index['version']}")


if __name__ == '__main__':
    sys.exit(main())
