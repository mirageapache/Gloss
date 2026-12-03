// 設計 token：取自 Anchor UI（https://github.com/mirageapache/Anchor_UI，commit b73e6a9，src/tokens/）。
// 名稱與數值和 Anchor UI 相同，只收 Gloss 用到的部分；Anchor UI 調整配色時同步更新這裡。
//
// 與 Anchor UI 的差異：
// - 深色模式跟著系統設定（prefers-color-scheme），不用 [data-theme="dark"]。
// - --font-ui 補上中文字型（Anchor UI 的 Inter 不含中文字）；--font-mono 補上 Windows 的 Consolas。
//
// 一般腳本（不是 ES module）：content script 與 Options 頁面都要用，只對外留下 GlossTokens 一個名稱。
// content script 把它放進小視窗的 Shadow DOM；Options 頁面用 <script> 載入。

const GlossTokens = (() => {
  const LIGHT = `
    --color-brand-50: #f0f6fa;
    --color-brand-100: #ddecf6;
    --color-brand-500: #1b6ca8;
    --color-brand-600: #0f4c81;
    --color-brand-700: #0a3356;
    --color-brand-dim: color-mix(in srgb, var(--color-brand-600) 12%, transparent);
    --color-brand-border: color-mix(in srgb, var(--color-brand-600) 25%, transparent);
    --color-brand-text: var(--color-brand-600);

    --color-base: #ffffff;
    --color-bg: #f8fafc;
    --color-surface: #f1f5f9;
    --color-border: #e2e8f0;
    --color-error-bg: #fef2f2;
    --color-warning-bg: #fffbeb;

    --color-text-primary: #0f172a;
    --color-text-secondary: #475569;
    --color-text-muted: #64748b;
    --color-on-solid: #ffffff;

    --color-danger: #ef4444;
    --color-danger-text: #b91c1c;
    --color-danger-dim: color-mix(in srgb, var(--color-danger) 10%, transparent);
    --color-danger-border: color-mix(in srgb, var(--color-danger) 25%, transparent);

    --color-warning: #f59e0b;
    --color-warning-text: #92400e;
    --color-warning-border: color-mix(in srgb, var(--color-warning) 30%, transparent);

    --color-success-text: #047857;
  `;

  const DARK = `
    --color-brand-50: #0b1f33;
    --color-brand-100: #102f4c;
    --color-brand-500: #38bdf8;
    --color-brand-600: #0369a1;
    --color-brand-700: #025584;
    --color-brand-dim: color-mix(in srgb, var(--color-brand-500) 15%, transparent);
    --color-brand-border: color-mix(in srgb, var(--color-brand-500) 30%, transparent);
    --color-brand-text: #bae6fd;

    --color-base: #1e293b;
    --color-bg: #0f172a;
    --color-surface: #1e293b;
    --color-border: #334155;
    --color-error-bg: #450a0a;
    --color-warning-bg: #451a03;

    --color-text-primary: #f8fafc;
    --color-text-secondary: #94a3b8;
    --color-text-muted: #8494ab;

    --color-danger: #f87171;
    --color-danger-text: #fecaca;
    --color-danger-dim: color-mix(in srgb, var(--color-danger) 15%, transparent);
    --color-danger-border: color-mix(in srgb, var(--color-danger) 30%, transparent);

    --color-warning: #fbbf24;
    --color-warning-text: #fde68a;
    --color-warning-border: color-mix(in srgb, var(--color-warning) 35%, transparent);

    --color-success-text: #a7f3d0;
  `;

  // 與深淺模式無關的 token。
  const SHARED = `
    --radius-sm: 6px;
    --radius-md: 8px;
    --radius-lg: 12px;
    --radius-pill: 9999px;

    --shadow-sm: 0 1px 3px rgb(0 0 0 / 8%);
    --shadow-popover: 0 4px 12px rgb(0 0 0 / 28%);

    --font-ui: 'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, 'PingFang TC', 'Noto Sans TC', 'Microsoft JhengHei', sans-serif;
    --font-mono: 'JetBrains Mono', ui-monospace, 'SF Mono', 'Menlo', Consolas, monospace;

    --text-xs: 0.75rem;
    --text-sm: 0.875rem;
    --text-base: 1rem;
    --text-2xl: 1.5rem;
    --weight-medium: 500;
    --weight-semibold: 600;
    --weight-bold: 700;
    --leading-tight: 1.25;
    --leading-normal: 1.5;
    --leading-relaxed: 1.625;

    --space-xs: 4px;
    --space-sm: 8px;
    --space-ms: 12px;
    --space-md: 16px;
    --space-lg: 24px;
    --space-xl: 40px;

    --transition-fast: 100ms ease;
    --transition-base: 150ms ease;
  `;

  return {
    // 回傳把 token 定義在 selector 上的 CSS（Options 頁面用 :root，小視窗用 .panel）。
    css(selector) {
      return `
        ${selector} { color-scheme: light; ${SHARED} ${LIGHT} }
        @media (prefers-color-scheme: dark) {
          ${selector} { color-scheme: dark; ${DARK} }
        }
      `;
    },
  };
})();
