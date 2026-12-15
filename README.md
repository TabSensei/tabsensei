# <img src="public/icons/icon-128.png" width="44" height="44" alt=""> TabSensei

Preview a set of tabs from the Chrome toolbar or close them immediately
from the page’s right-click menu. All commands run locally in one window. No account, analytics or background cleanup.

**Chrome 123+** · **Manifest V3** · [MIT license](LICENSE) · [Contributing](CONTRIBUTING.md)

<img src="docs/assets/toolbar.png" width="350" alt="Choose a cleanup command in the toolbar"> <img src="docs/assets/review.png" width="350" alt="Review duplicate tabs with fictional examples">

## Try it

- **Preview first.** Click the toolbar icon, then **Duplicates in This Window**. Review the copies, uncheck any you want to keep and confirm the count. **All commands** opens the full list. **Help** includes an interactive example, privacy information and support.
- **Close immediately.** Right-click an empty part of a web page and choose **Tab Cleanup → Close Tabs to the Right**. The tab you clicked and those to its left stay open.

| To close… | Choose |
| --- | --- |
| Tabs on either side of the current page | Tabs to the Left, Tabs to the Right, or All Other Tabs |
| Related pages | Same Host and Port or Domain and Subdomains |
| Repeated pages | Duplicates of This Page or Duplicates in This Window |
| Tabs by group membership | Other Tabs in This Group or Ungrouped Tabs |
| Tabs by last activation | Last Activated → Over 1 Hour Ago, Over 24 Hours Ago, or Over 7 Days Ago |
| Tabs Chrome has unloaded, or tabs playing sound | Unloaded Tabs or Tabs Playing Sound |

Right-click keeps the clicked and active tabs. The toolbar lets you include the
current tab individually when eligible. Bulk selection skips it. Pinned tabs
stay open. If the list changes, review it again. New and navigated tabs start
unchecked on refresh. Chrome can still change tabs during cleanup.

**Last Activated** measures from when you switched to a tab or opened it in the
background. Even a page you just left can qualify after a long read. These
commands skip the active tab and tabs Chrome reports as audible.

A right-click result appears briefly on the pinned toolbar icon. If Chrome
asks about unsaved work, answer the prompt and check the remaining tabs.
TabSensei stops waiting after five seconds per removal. Chrome may still
finish the request. Use **⌘ Shift T** on macOS or **Ctrl Shift T** on Windows
and Linux to reopen a tab. Repeat for more tabs. Chrome may lose unsaved
changes and cannot reopen closed Incognito tabs.

Duplicate cleanup keeps different fragments such as `#/doc/1` and `#/doc/2`
separate. **Duplicates in This Window** keeps the active unpinned copy, or the leftmost
unpinned copy when none is active. Pinned copies stay open too.
For example, `http://www.example.com/notes/` and `https://example.com/notes`
count as copies. Adding `?page=2` to just one of them keeps the pages separate.

## Build and install locally

Use Node.js **24.20.0** (see [the pinned version](.nvmrc)) and npm.
From the repository root, run the following commands.

```sh
npm ci
npm run build
```

`npm ci` installs the versions in the lockfile. The build creates `dist/`.

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select the generated **dist** folder.
3. Try the menu on an HTTP or HTTPS page in a window with disposable tabs.
   The menu also works on file pages. It does not appear on the tab strip
   or Chrome settings pages.

For a guided test in a separate browser profile, see the [local demo](dev/fixtures/README.md).

## Permissions and privacy

- **tabs** lets TabSensei compare open URLs and tab state when you choose a command and show titles during review.
  Chrome may show a browsing history warning. TabSensei never reads the history
  database, saves your browsing history or sends tab data off your device.
- **contextMenus** puts the commands in Chrome's page menu.

The extension has no content scripts, host permissions or remote code.
Incognito access is opt-in. You can inspect the [privacy policy](https://tabsensei.github.io/tabsensei/privacy/),
[manifest](manifest.json) and [tab selection code](src/core/select-tabs.ts).

## Development

Run `npm run check` for type checking, lint, unit, integration and package tests.
For browser tests, install the pinned Chromium build with
`npx playwright install chromium`, then run `npm run test:browser`.
See [CONTRIBUTING.md](CONTRIBUTING.md) for workflows, testing and packaging.

## Support and license

For help, email [TabSensei Support](mailto:tabsensei.support@gmail.com).
Report security or privacy concerns [privately](SECURITY.md).

TabSensei is available under the [MIT License](LICENSE).
[Third-party notices](THIRD_PARTY_NOTICES.md) cover the libraries, suffix data
and artwork included with the extension.
