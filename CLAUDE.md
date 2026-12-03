# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project state

Gloss (隨註) is a personal-use Chrome extension (Manifest V3, loaded unpacked via developer mode, primarily used on macOS) that shows Traditional Chinese (Taiwan usage) dictionary info or translations for English text the user deliberately selects.

Stages 0–1 of the plan (the MVP: Alt/Option + select → translation popup, Excluded Sites, Taiwan-usage conversion) are implemented; stages 2–6 are not. The source of truth for what to build is:

- [docs/dev_plan.md](docs/dev_plan.md) — architecture, file layout, `manifest.json` draft, design rules (§4), phased task lists (§5), Note format and Notes System contract (§6), risks (§7), test checklist (§9). When implementing, follow the phase checklists in order and tick items off there.
- [docs/GLOSSARY.md](docs/GLOSSARY.md) — domain language. Use these terms (Trigger, Lookup, Word / Phrase / Passage, Lemma, Context, Translation Source, Excluded Site, Note, Snapshot, Pending Note) in code identifiers, comments, and discussion; avoid the synonyms each entry lists under _Avoid_.
- [docs/adr/](docs/adr/) — architecture decisions. Record new decisions here as numbered ADRs in the same style.

All docs are written in Traditional Chinese; keep that when editing them. Every Chinese string the extension outputs must be Traditional Chinese with Taiwan usage (e.g. 軟體, not 软件).

## Commands

There is no build step, and the extension has no dependencies (the only package.json is the e2e harness's, in `tests/e2e/`). Run commands from the repo root unless noted.

Requires Node 22.12+ (CI uses 24).

- Unit tests (Node's built-in runner, no dependencies): `node --test "tests/*.test.mjs"`. CI (`.github/workflows/ci.yml`) runs exactly this on PRs and on pushes to `main`. Pass the glob rather than a bare `node --test`, which would also run any `*.test.*` / `test/` files it finds in vendored code.
- One file: `node --test tests/excluded.test.mjs`; one test by name: `node --test --test-name-pattern="blob" "tests/*.test.mjs"`
- Browser tests, from `tests/e2e/`: `npm install` once, then `npm test` (all suites, a few minutes) or `npm test -- options excluded` (suites whose name contains a filter). They drive the locally installed Chrome through `puppeteer-core` (set `CHROME_PATH` if it is not in the default location), call the real Google Translate API, and save screenshots to `tests/e2e/screenshots/`. Local only, not in CI.
- Run the extension: `chrome://extensions` → enable developer mode → "Load unpacked" → select the repo root. After changing code, press the extension's reload button **and** refresh the tabs you test in (already-open tabs keep the old content script, which can no longer reach the background).

Unit tests cover the pure background modules. `tests/invariants.test.mjs` statically checks the invariants below that a broken change would otherwise only reveal in Chrome; add a check there when you add such a rule. Anything touching `chrome.*`, the content script or the popup is covered by the browser tests or has to be checked by hand in a real Chrome.

## Architecture invariants

These span several files and are easy to violate:

- **All network calls happen in the background service worker** (translation, dictionary, Claude, Notes System), never in the content script, to avoid CORS. Content script ↔ background talk only via `chrome.runtime.sendMessage` / `onMessage`.
- **No static `content_scripts` in the manifest.** The service worker registers the content script dynamically (`allFrames: true`), converting the Excluded Site list (domains with all subdomains, or IP addresses) to `excludeMatches`. Register only on `onInstalled` and when the list changes, checking `getRegisteredContentScripts()` first — registrations persist across sessions, so re-registering on every worker start throws.
- **Excluded Sites are enforced twice** (dev_plan.md §4.6): no injection, *and* every background entry point (content-script messages, context menu, shortcut, action click, PDF viewer messages) calls `isExcluded(url)` before doing anything. The second layer covers tabs opened before a list change and the triggers that bypass the content script. For the PDF viewer, check the PDF's source URL, not the `chrome-extension://` URL. The default list is empty; never hard-code real intranet domains.
- **Message flow.** `content/content.js` detects the Trigger and sends `{ type: 'lookup', requestId, text, ancestorOrigins }`; `background/service-worker.js` runs the Excluded Site check and hands over to `background/lookup.js`, which answers `{ ok: true, translation }` or `{ ok: false, error }` (error codes are listed above `handleLookup`). The content script shows nothing at all for `excluded` and `no-english`. A content script that is already injected asks the background with an `is-excluded` message when the list changes (and, in iframes, on load) and goes fully inert if the answer is yes; it never matches the list itself.
- **One message, one response.** Staged popup content uses two messages (`lookup`, then `enrich`), each carrying a `requestId`; the content script drops responses whose ID is not the current Lookup's.
- **Lookup kind depends only on the text**, never on how it was triggered (gesture, context menu, or shortcut all produce the same Lookup). Text with no English letters produces no Lookup. Classification rules: dev_plan.md §4.2.
- **The service worker is ephemeral (MV3).** Keep state in `chrome.storage` (settings, keys, Pending Notes in `storage.local`; lookup cache in `storage.session`) or IndexedDB (ECDICT), never in module globals. Pending Note retries run on `chrome.alarms`. Long-running work (the ECDICT import) runs in the Options page, in resumable batches. Never import JSON statically into the worker (`import … with { type: 'json' }`): the worker then fails to restart after Chrome terminates it (observed in Chrome 158), and every message gets "Receiving end does not exist". Read packaged data with `fetch(new URL('…', import.meta.url))` on first use. To catch this class of bug in Chrome, let the worker go idle (~30 s, with no DevTools attached to it) before triggering a Lookup.
- **Translation Sources share one interface**, `translate(text, targetLang)`, and are tried in the user-configured order with fallback; the popup shows which source answered. Passages are truncated to 3,000 characters with a notice.
- **Taiwan usage comes from one curated table** (ADR 0002, dev_plan.md §3.3). `data/tw-phrases.json` is applied by longest-match replacement to every translation result before display and to ECDICT at build time. Never use OpenCC `s2twp` / `twp`: its phrase dictionary corrupts valid Taiwan terms (局部麻醉 → 區域性麻醉, 程序 → 程式). Add only unambiguous entries to the table.
- **The extension does not own notes** (ADR 0001). It writes a Pending Note locally, POSTs it to the separate Notes System, and deletes it only after success. No dedup, no vocab page, no CSV export. The Note JSON shape and response handling (dev_plan.md §6) are a contract with the Notes System; changing them requires changing both sides and bumping `schemaVersion`. Every Note carries a client-generated `id` so that resends are idempotent.
- **Popup UI lives in a closed Shadow DOM**, styled through `adoptedStyleSheets` from a string in `content/popup-ui.js`. The panel is a `popover="manual"` element so it renders in the top layer above page dialogs and fullscreen elements; it is positioned in viewport coordinates from an anchor function and repositions on scroll. Colours, fonts, radii and spacing come from `shared/anchor-tokens.js` (ADR 0003), a copy of the user's own Anchor UI design tokens with the same names and values (the few deviations are listed in the ADR); the popup and the Options page both consume it, and dark mode follows `prefers-color-scheme`. Style new UI with those tokens, matching the corresponding Anchor UI component, rather than introducing new colour values. There is deliberately no CSS file and no `web_accessible_resources`: exposing a file would let any page detect the extension.
- **No bundler.** Third-party code (PDF.js prebuilt viewer, `compromise`) is vendored into the repo. The background is an ES module; content scripts are classic scripts listed in order (`shared/anchor-tokens.js`, `content/popup-ui.js`, `content/content.js`) and are not injected into extension pages, so the PDF viewer loads them with `<script>` tags in that same order.
- **Trigger**: default is Alt/Option + double-click or drag-select; plain selection must not trigger. Never offer Ctrl as a modifier on macOS (Ctrl+click is right-click). While the modifier is held, `preventDefault()` link clicks. Merge the `dblclick` + `mouseup` pair into one Lookup.

## Data pipeline

`data/ecdict/` is generated, not hand-edited, and committed (ADR 0004). Regenerate with `pip install -r scripts/requirements.txt` then `python scripts/build-ecdict.py` (downloads the pinned ECDICT commit into `.cache/`; same input → byte-identical output). `scripts/build-ecdict.py` converts the ECDICT CSV (keeps only entries with Chinese definitions, no frequency filtering), converts Chinese fields with OpenCC `s2tw` (glyphs only) followed by the hand-curated Taiwan phrase table `data/tw-phrases.json`, builds the inflection → candidate-Lemma table from the `exchange` field and `lemma.en.txt`, and writes the entries as chunk files plus an index so the import can resume. At most 2 candidate Lemmas are shown, ordered by ECDICT frequency, each with its own save-as-Note button; ambiguity is left to the AI explanation rather than resolved heuristically.
