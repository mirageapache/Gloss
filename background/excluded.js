// Excluded Site：清單正規化、比對、轉成 content script 的 excludeMatches。
// 清單存在 chrome.storage.local 的 excludedSites，每一筆是正規化後的網域或 IPv4 位址。

export const EXCLUDED_SITES_KEY = 'excludedSites';

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const DOMAIN = /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)*$/;

// 也匯出給 Options 頁面，標示清單裡每一筆是網域還是 IP 位址。
export function isIpv4(host) {
  return IPV4.test(host);
}

// 取出網址的主機名稱（小寫、punycode、不含結尾的點）。無法解析時丟出例外。
// blob: 與 filesystem: 網址把來源網址包在裡面（blob:https://example.org/…），要看的是裡面那一層。
function canonicalHostname(url) {
  const unwrapped = String(url).replace(/^((blob|filesystem|view-source):)+/i, '');
  return new URL(unwrapped).hostname.replace(/\.+$/, '');
}

// 把使用者輸入的一行文字正規化成網域或 IPv4 位址：去掉 http(s) 協定、帳號、連接埠、路徑與開頭的「*.」。
// 無法辨識時回傳 null（不支援 IPv6）。打錯的協定（http:/a.org、http//a.org）也算無法辨識，
// 不能悄悄變成另一個網域。
export function normalizeExcludedSite(input) {
  const match = /^(?:(?:https?|\*):\/\/)?(?:[^\/?#@]*@)?(?:\*\.)?([^\/?#@:]+)(?::\d{1,5})?(?:[\/?#](.*))?$/.exec(
    String(input).trim().toLowerCase(),
  );
  if (!match || match[2]?.startsWith('/')) return null;

  let hostname;
  try {
    hostname = canonicalHostname(`http://${match[1]}`);
  } catch {
    return null;
  }
  return isIpv4(hostname) || DOMAIN.test(hostname) ? hostname : null;
}

// 把輸入框的內容切成一筆一筆：空白、換行與全形的，、；一律是分隔符號；
// 半形的 , 與 ; 只在網址的路徑、查詢字串之前才算，網址後段（a.org/p?a=1,2）裡的逗號不切開。
function splitEntries(text) {
  return String(text)
    .split(/[\s，、；]+/)
    .flatMap((token) => {
      const end = token.search(/[\/?#]/);
      if (end === -1) return token.split(/[,;]+/);
      const parts = token.slice(0, end).split(/[,;]+/);
      parts[parts.length - 1] += token.slice(end);
      return parts;
    });
}

// 解析 Options 頁面輸入框的內容，一次可以輸入多筆（分隔方式見 splitEntries）。
// 回傳正規化且不重複的清單，以及無法辨識的原始片段。
export function parseExcludedSites(text) {
  const sites = [];
  const invalid = [];
  for (const entry of splitEntries(text)) {
    if (!entry) continue;
    const site = normalizeExcludedSite(entry);
    if (site === null) {
      invalid.push(entry);
    } else if (!sites.includes(site)) {
      sites.push(site);
    }
  }
  return { sites, invalid };
}

// 網址是否落在清單內。網域比對本身與所有子網域；IP 位址完全相符才算。
// 無法解析的網址一律視為 Excluded Site：不知道內容來自哪裡時，寧可不查。
export function isExcludedUrl(url, sites) {
  let hostname;
  try {
    hostname = canonicalHostname(url);
  } catch {
    return true;
  }
  return sites.some(
    (site) => hostname === site || (!isIpv4(site) && hostname.endsWith(`.${site}`)),
  );
}

// 轉成 match pattern。「*.example.com」同時涵蓋 example.com 本身與所有子網域；
// 不寫連接埠的 pattern 會比對所有連接埠。
export function toExcludeMatches(sites) {
  return sites.map((site) => (isIpv4(site) ? `*://${site}/*` : `*://*.${site}/*`));
}

// 第二層防護：background 的每個入口在處理前都要先呼叫。
// 傳入這次請求牽涉到的所有網址（例如來源 frame 與所在分頁），任何一個在清單內就算。
export async function isExcluded(...urls) {
  const sites = await loadExcludedSites();
  return urls.some((url) => isExcludedUrl(url, sites));
}

export async function loadExcludedSites() {
  const stored = await chrome.storage.local.get(EXCLUDED_SITES_KEY);
  const sites = stored[EXCLUDED_SITES_KEY];
  return Array.isArray(sites) ? sites : [];
}

export async function saveExcludedSites(sites) {
  await chrome.storage.local.set({ [EXCLUDED_SITES_KEY]: sites });
}
