# <img src="public/icons/icon-128.png" width="44" height="44" alt=""> TabSensei

**Close the tabs you don’t need. Keep the ones you do.**

Have 40 tabs open and need three sources on the right? Choose **Tabs to the Right**
in the toolbar, uncheck those three sources and confirm the count. To close
everything eligible on that side immediately, right-click a page and choose
**Tab Cleanup → Close Tabs to the Right**.

Pinned tabs stay open. All commands run locally in one window. No account,
analytics or background cleanup.

**Chrome 123+** · **Manifest V3** · [MIT license](LICENSE) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)

<img src="docs/assets/toolbar.png" width="350" alt="Toolbar with cleanup commands, Reopen last cleanup and Forget now"> <img src="docs/assets/review.png" width="350" alt="Review duplicate tabs with fictional examples">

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
unchecked on refresh. TabSensei skips loading pages and checks each target
again before asking Chrome to close it. Chrome can still change a tab between
that check and removal.

**Last Activated** measures from when you switched to a tab or opened it in the
background. Even a page you just left can qualify after a long read. These
commands skip the active tab and tabs Chrome reports as audible.

A right-click result appears briefly on the pinned toolbar icon. If Chrome
asks about unsaved work, answer the prompt and check the remaining tabs.
TabSensei stops waiting after five seconds per removal. Chrome may still
finish the request. After a timeout, other tabs can still be cleaned up.
Chrome can leave the request pending after you choose Stay. TabSensei
skips that tab to avoid forcing an unanswered prompt to close. Close the tab
yourself when ready. To protect against retries after a worker restart,
TabSensei remembers only the pending tab ID in Chrome's session memory.
For five seconds after timeout a late confirmation can join the same cleanup.
Chrome can also report a manual close of the unchanged tab in that interval.
A delayed closure alone never replaces an earlier recovery batch. Open the
toolbar again to see the updated count.

## Reopen last cleanup

Use **Reopen last cleanup** on the result screen or open the toolbar in the
original window within five minutes, including after a right-click command.
TabSensei reopens confirmed HTTP and HTTPS pages in the background near their
original positions. It does not restore tab groups, unsaved forms or page
history. A request accepted before expiry finishes opening its pages.
Failed pages can be retried until the original deadline.

Only the latest regular cleanup that closed tabs is kept. Incognito tabs, URLs
with embedded credentials, file pages and internal pages are excluded. Closing
the window or restarting Chrome ends recovery.

Choose **Forget now** beside the recovery count to delete the saved cleanup
immediately. This also clears any pages awaiting a retry. Open tabs and
Chrome’s own browsing history stay unchanged.

For individual tabs use **⌘ Shift T** on macOS or **Ctrl Shift T** on Windows
and Linux to reopen a tab. Repeat for more tabs. Chrome may lose unsaved
changes and cannot reopen closed Incognito tabs.

Duplicate cleanup keeps different fragments such as `#/doc/1` and `#/doc/2`
separate. **Duplicates in This Window** keeps the active unpinned copy, or the leftmost
unpinned copy when none is active. Pinned copies stay open too.
For example, `http://www.example.com/notes/` and `https://example.com/notes`
count as copies. The leading `www.` is ignored only when it is a subdomain
of a registered domain. Local names and separate tenants stay distinct. Adding `?page=2` to just one of them keeps the pages separate.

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
  database or reports your tab activity to a server.
- **contextMenus** puts the commands in Chrome's page menu.
- **storage** keeps one batch of full web addresses (including query strings and
  fragments), positions, window ID, expiry and a random ID for that cleanup
  in Chrome’s in-memory session storage.
  It also protects unresolved close requests by ID, including in Incognito.
  If the worker stops, these IDs can remain until Chrome restarts.
- **alarms** wakes the worker to discard expired recovery data. Chrome can delay
  deletion while asleep. The five-minute limit applies even if the alarm is late.
  Choosing to reopen a page makes a normal request to its website.

The extension has no content scripts, host permissions or remote code.
Incognito access is opt-in. You can inspect the [privacy policy](https://tabsensei.github.io/tabsensei/privacy/),
[manifest](manifest.json) and [tab selection code](src/core/select-tabs.ts).

## Development

Run `npm run check` for type checking, lint, unit, integration and package tests.
For browser tests, install the pinned Chromium build with
`npx playwright install chromium`, then run `npm run test:browser`.
See [CONTRIBUTING.md](CONTRIBUTING.md) for workflows, testing and packaging.

## Inspiration

[Tab Ninja](https://github.com/harshjv/tab-ninja) by harshjv inspired
TabSensei’s approach to closing tabs from the right-click menu.
TabSensei is an independent project.

## Support and license

For help, email [TabSensei Support](mailto:tabsensei.support@gmail.com).
Report security or privacy concerns [privately](SECURITY.md).

TabSensei is available under the [MIT License](LICENSE).
[Third-party notices](THIRD_PARTY_NOTICES.md) cover the libraries, suffix data
and artwork included with the extension.
