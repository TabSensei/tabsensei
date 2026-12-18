# Contributing to TabSensei

A good bug report can be as useful as a patch. Include your Chrome and OS
versions, the command you chose, and which tabs closed or stayed open.
Use made-up URLs and titles. For sensitive issues, follow [SECURITY.md](SECURITY.md).

For example, a duplicate report could describe three unpinned tabs in order:
`/app#/doc/1` (active), `/app#/doc/2`, and a second `/app#/doc/1` on the same
host. **Duplicates in This Window** should close only the last tab.

## Set up

Use Node 24.20.0. With nvm, run `nvm install` and `nvm use` in the checkout.
Run `npm ci` to install the locked dependencies. No API keys, account or
additional source checkout is needed.

Use `npm run dev` to watch the worker, manifest, UI, icons and notices. Wait
for `Build ready`, then reload the unpacked extension in `chrome://extensions`.
Reopen the popup to see UI changes. The watcher only updates `dist/`.

## Where to make changes

| Area | Files |
| --- | --- |
| Command IDs, labels, selection and safety | [src/core](src/core) |
| Converting Chrome tab records into validated snapshots | [src/browser](src/browser) |
| Menu lifecycle, dispatch and removal | [src/background](src/background) |
| Offline help and privacy pages | [src/ui](src/ui) |
| Build, ZIP generation and browser fixtures | [scripts](scripts) and [dev/fixtures](dev/fixtures) |

Before changing a command, review the [command catalog](src/core/commands.ts),
[selection rules](src/core/select-tabs.ts) and [safety checks](src/core/safety.ts).
Add regression coverage for the affected command. Check pinned tabs, multiple
windows, missing metadata and the last remaining tab. Preserve local processing
and explain any requested permission changes. Keep real browsing data out of
tests, logs and screenshots.

## Test a change

```sh
npm run check
npx playwright install chromium
npm run test:browser
```

- `npm run check` runs TypeScript, ESLint, unit and integration tests, builds
  the ZIP and checks its contents, notices and reproducibility.
- Browser tests exercise both `dist/` and the extracted ZIP in temporary profiles.
  They invoke the packaged command handler with real browser tabs. For actual
  context-menu interaction, run `npm run test:native` on a desktop and follow the
  terminal instructions. The [demo](dev/fixtures/README.md) also supports manual testing.
- `npm run test:browser:discard` uses a separate browser protocol fixture for
  discarded tabs. The diagnostic Playwright scenario is separate because some
  browser versions crash when discarding a tab under automation.

## Package and document

`npm run dist` creates a versioned ZIP and an extracted copy in `release/`.
`npm run prepare:release` also verifies license and artwork hashes and regenerates
[the standalone privacy page](docs/privacy/index.html). Edit the policy text in
[src/ui/privacy.html](src/ui/privacy.html) and the website layout in
[privacy.css](dev/website/privacy.css). The [page generator](scripts/privacy-page.ts)
embeds the homepage palette, fonts, licenses and landscape for offline use.
Include the regenerated page if it changes. Run `npm run capture:release` to check
that the two policies agree and to create local screenshots in `output/`.
These commands do not publish.

Submit a focused pull request describing the user-visible change and the checks
you ran. Mention anything you could not test. Leave generated bundles, logs,
profiles and credentials out of commits. Contributions are under the project's
[MIT License](LICENSE). Preserve attribution for third-party material.
