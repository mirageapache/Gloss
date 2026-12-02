// Translation Source：Google 非官方端點（client=gtx）。不用金鑰，但可能失效或被限速。
// 失敗（網路錯誤、非 2xx、逾時、回應不是預期的格式）一律丟出例外，由呼叫端決定怎麼處理。

const ENDPOINT = 'https://translate.googleapis.com/translate_a/single';
const TIMEOUT_MS = 8000;

// 回應的形狀：[[["譯文片段", "原文片段", …], …], null, "en", …]
function extractTranslation(data) {
  const segments = Array.isArray(data) ? data[0] : null;
  if (!Array.isArray(segments)) return '';
  return segments
    .map((segment) => (Array.isArray(segment) && typeof segment[0] === 'string' ? segment[0] : ''))
    .join('');
}

export async function translate(text, targetLang) {
  // 文字放在 POST 內容裡：放在網址上的話，長段落會超過網址長度上限。
  const url = `${ENDPOINT}?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}&dt=t`;
  const response = await fetch(url, {
    method: 'POST',
    body: new URLSearchParams({ q: text }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Google 翻譯回應 HTTP ${response.status}`);
  }

  let data;
  try {
    data = await response.json();
  } catch (error) {
    // 被限速時會回傳驗證頁面（HTML）而不是錯誤碼。逾時則照原樣往上丟。
    if (error.name === 'TimeoutError' || error.name === 'AbortError') throw error;
    throw new Error('Google 翻譯的回應不是 JSON');
  }

  const translation = extractTranslation(data);
  if (!translation.trim()) {
    throw new Error('Google 翻譯的回應格式不符');
  }
  return translation;
}
