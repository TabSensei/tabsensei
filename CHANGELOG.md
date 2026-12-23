# TabSensei changelog

## 0.2.1 (Unreleased)

- The toolbar, Help and Privacy pages now share the same colors and typography in light and dark modes.
- A simpler owl icon makes TabSensei easier to spot at small sizes.

## 0.2.0

- **Reopen last cleanup** brings eligible web pages back in their original window for five minutes after a toolbar or right-click cleanup. It cannot restore unsaved edits or page history.
- **Forget now** immediately clears the recovery list. Incognito pages, internal pages and URLs with embedded credentials are excluded from recovery.
- The new `storage` and `alarms` permissions support temporary, on-device recovery and cleanup safeguards. Full web addresses can include sensitive query strings and fragments. See the [privacy policy](https://tabsensei.github.io/tabsensei/privacy/).
- Cleanup skips loading tabs and rechecks tabs before closing them. Retrying a cleanup protects tabs with an unresolved close request.
- Improved duplicate matching, keyboard navigation and toolbar layout with larger fonts.

## 0.1.0

- Preview matching tabs in the toolbar or close them immediately from the page context menu.
- Clean up by position, website, duplicates, tab group, last activation, sound or unloaded state. Pinned tabs stay open.
