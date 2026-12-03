// 把 Anchor UI 的設計 token（shared/anchor-tokens.js）套用到 Options 頁面的 :root。
// 在 <head> 裡同步載入，頁面第一次繪製前就有顏色，不會閃一下預設樣式。
// 擴充套件頁面的 CSP 不允許 inline script，所以獨立成檔案。

{
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(GlossTokens.css(':root'));
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
}
