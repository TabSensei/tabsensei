# Development demo pages

The shared `demoPage(title)` renderer supplies the cream/teal research and reading
presentation used by the browser harness and native command/file-surface tools.
`demo.css` lives here and is inlined by the renderer so local file fixtures also
work without an asset server. There are no scripts, remote fonts, images or requests
in the rendered demo. Narrow windows stack the two cards.

Northbank Fieldnotes, Mira Chen, the library and the reading content are
fictional. The demo uses only local files and a temporary loopback server.

## Manual demo

Run `npm run demo` after installing the development browser. It creates one pinned
page, two copies of a research page, a link to a specific note on that page,
and a different reading page, plus a second window.
All windows belong to a fresh disposable browser profile. Type `quit` or Ctrl+C in
that terminal to close the demo and its local server. `TABSENSEI_DEMO_HEIGHT`
can set a 600–1400px window height (default 800); the native region capture used
1000px. This affects only the disposable demo window.

The demo opens `/pinned`, `/same/`, `/same`, `/same#note`,
`/other`, and `/same` in the other window. Research pages keep the title “Research
notes”; the others keep “Reading list”. Ports are ephemeral to avoid conflicts.
The printed IDs are assigned by Chrome and then held by the fixture; they are never
replaced merely to change page presentation.

After an actual page-menu command, type `verify-right` or `verify-duplicates` in
the terminal. The latter expects Duplicates in This Window (the same survivor set also
results from Duplicates of This Page in this fixture). Only `/same/` closes.
The active `/same` and the distinct `/same#note` stay open. The assertion checks exact
remaining IDs across all demo windows. Use a fresh `npm run demo` per operation.
These terminal commands verify state; they do not invoke cleanup themselves.

## Existing test identities

The main browser harness retains `/PIN-keep`, `/LEFT-keep`, `/CLICKED-keep`,
`/RIGHT-one-close`, `/RIGHT-two-close`, `/OTHER-window-keep` and its original title
sanitization. Native all-command tools retain their existing request-derived
titles, uppercase routes, grouped IDs, audio and discarded fixtures. Native access
tools retain the `SURFACE-ANCHOR` title and file URL. Only presentation changed.
Minimal data-URL idle/crash probes remain diagnostic fixtures, not demo pages.

`npm run capture:release` verifies IDs, URLs, pins, window IDs, title, responsive
layout and colors, then captures actual pages. Existing browser/native tests still
check cleanup. The package's explicit runtime allowlist excludes all of `dev/`,
`docs/`, `tests/`, `scripts/` and `output/`; exact membership is tested.
