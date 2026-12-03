import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isExcludedUrl,
  normalizeExcludedSite,
  isIpv4,
  parseExcludedSites,
  toExcludeMatches,
} from '../background/excluded.js';

test('normalizeExcludedSite 去掉協定、帳號、連接埠、路徑與萬用字元', () => {
  assert.equal(normalizeExcludedSite('example.org'), 'example.org');
  assert.equal(normalizeExcludedSite('  HTTPS://User@Example.ORG:8443/path?q=1#x  '), 'example.org');
  assert.equal(normalizeExcludedSite('*.example.org'), 'example.org');
  assert.equal(normalizeExcludedSite('example.org.'), 'example.org');
  assert.equal(normalizeExcludedSite('10.1.2.3:8080/his'), '10.1.2.3');
  assert.equal(normalizeExcludedSite('http://intranet/'), 'intranet');
  assert.equal(normalizeExcludedSite('his_server.local'), 'his_server.local');
  assert.equal(normalizeExcludedSite('*://*.example.org/*'), 'example.org');
  assert.equal(normalizeExcludedSite('example.org/a//b?u=http://x.com'), 'example.org');
});

test('normalizeExcludedSite 不把打錯的協定當成網域', () => {
  for (const input of ['http:/example.org', 'http//example.org', 'chrome://extensions', 'ftp://example.org', 'example.org:abc']) {
    assert.equal(normalizeExcludedSite(input), null, JSON.stringify(input));
  }
});

test('normalizeExcludedSite 把中文網域轉成 punycode', () => {
  const site = normalizeExcludedSite('醫院.tw');
  assert.match(site, /^xn--[a-z0-9]+\.tw$/);
  assert.equal(isExcludedUrl('https://醫院.tw/', [site]), true);
});

test('normalizeExcludedSite 拒絕無法辨識的輸入', () => {
  for (const input of ['', '   ', 'not a domain', '*', 'exa*mple.org', '[::1]', '-bad-.org', 'a..b', 'http://']) {
    assert.equal(normalizeExcludedSite(input), null, JSON.stringify(input));
  }
});

test('parseExcludedSites 以空白、換行或逗號分隔，去除重複並回報無效的片段', () => {
  const { sites, invalid } = parseExcludedSites(
    'example.org\r\n\n  https://example.org/a , 10.1.2.3，a.example.org、b.org；exa*mple.org;c.org\tbad!',
  );
  assert.deepEqual(sites, ['example.org', '10.1.2.3', 'a.example.org', 'b.org', 'c.org']);
  assert.deepEqual(invalid, ['exa*mple.org', 'bad!']);
});

test('parseExcludedSites 不切開網址路徑與查詢字串裡的逗號、分號', () => {
  for (const input of ['https://a.org/p?a=1&b=2,3', 'https://a.org/x;b.com', 'https://a.org/search?q=x,y=z']) {
    assert.deepEqual(parseExcludedSites(input), { sites: ['a.org'], invalid: [] }, input);
  }
  assert.deepEqual(parseExcludedSites('a.org,https://b.org/x,y;c.org/p'), { sites: ['a.org', 'b.org'], invalid: [] });
  assert.deepEqual(parseExcludedSites('a.org;b.org,,c.org'), { sites: ['a.org', 'b.org', 'c.org'], invalid: [] });
});

test('parseExcludedSites 對空白輸入回傳空清單', () => {
  assert.deepEqual(parseExcludedSites('  ,， \n'), { sites: [], invalid: [] });
});

test('isIpv4 區分 IP 位址與網域', () => {
  assert.equal(isIpv4('10.1.2.3'), true);
  assert.equal(isIpv4('example.org'), false);
});

test('isExcludedUrl 比對網域本身與所有子網域', () => {
  const sites = ['example.org'];
  assert.equal(isExcludedUrl('https://example.org/', sites), true);
  assert.equal(isExcludedUrl('http://a.b.example.org:8080/x', sites), true);
  assert.equal(isExcludedUrl('https://EXAMPLE.org./', sites), true);
  assert.equal(isExcludedUrl('https://example.org../', sites), true);
  assert.equal(isExcludedUrl('https://notexample.org/', sites), false);
  assert.equal(isExcludedUrl('https://example.org.evil.com/', sites), false);
  assert.equal(isExcludedUrl('https://example.com/?u=example.org', sites), false);
});

test('isExcludedUrl 看 blob: 與 filesystem: 網址裡包著的來源', () => {
  const sites = ['example.org'];
  assert.equal(isExcludedUrl('blob:https://example.org/0b6f6c1e-8a53', sites), true);
  assert.equal(isExcludedUrl('filesystem:https://a.example.org/temporary/a.pdf', sites), true);
  assert.equal(isExcludedUrl('view-source:https://example.org/', sites), true);
  assert.equal(isExcludedUrl('blob:https://example.com/0b6f6c1e-8a53', sites), false);
});

test('isExcludedUrl 的 IP 位址要完全相符', () => {
  const sites = ['10.1.2.3'];
  assert.equal(isExcludedUrl('http://10.1.2.3:8080/his', sites), true);
  assert.equal(isExcludedUrl('http://110.1.2.3/', sites), false);
  assert.equal(isExcludedUrl('http://x.10.1.2.3.example/', sites), false);
});

test('isExcludedUrl 清單是空的時候不排除任何網站', () => {
  assert.equal(isExcludedUrl('https://example.org/', []), false);
  assert.equal(isExcludedUrl('file:///C:/a.html', ['example.org']), false);
});

test('isExcludedUrl 無法解析的網址視為 Excluded Site', () => {
  assert.equal(isExcludedUrl(undefined, []), true);
  assert.equal(isExcludedUrl('', []), true);
  assert.equal(isExcludedUrl('not a url', ['example.org']), true);
});

test('toExcludeMatches 產生 match pattern', () => {
  assert.deepEqual(toExcludeMatches(['example.org', '10.1.2.3', 'intranet']), [
    '*://*.example.org/*',
    '*://10.1.2.3/*',
    '*://*.intranet/*',
  ]);
  assert.deepEqual(toExcludeMatches([]), []);
});
