# TabSensei behavior contract

## Scope and release status

Version 0.1.0 implements all 14 commands in the table below. `Tab Cleanup` and
`Close Tabs Last Activated` are non-executable menu parents. The latter contains
the three time thresholds. The toolbar, page menu and offline pages use the same
Wise Owl inside an ivory browser tab on a rounded teal tile.

Right-click commands run immediately. The toolbar opens a 440px launcher
without querying tabs. A cleanup choice uses the current window’s active tab.
The popup previews eligible tabs, identifies retained duplicate copies and
allows deselection. Only the popup reads titles for display. Help, its interactive
example and privacy are bundled and open inside the popup without creating a tab.
Support remains an explicit mailto link.

The service worker accepts confirmations only from this extension’s popup URL.
It uses the same single-operation guard as right-click commands and queries the
original window again. The command, active anchor, ordered IDs, indices, committed
URLs, pin states, group IDs and eligible IDs must still match the preview. Only
the checked subset may close. Changed state requires another review, with new
matches and navigated IDs unchecked. A current tab must be selected individually
and confirmed with an explicit includeActive flag. Bulk selection never opts it in.
Ambiguous titles may show a path and a Show tab action. Address labels omit
credentials, queries and fragments. No titles or addresses are logged or persisted.

No telemetry, accounts, backend, content scripts, host permissions, or automatic
network requests. Initial permissions are exactly `tabs` and `contextMenus`.

## Context, snapshot, and shared safety

Right-click always protects the clicked tab and the active tab in the snapshot.
In [A, B(clicked), C(active), D], Close Tabs to the Right closes only D. The
toolbar uses the active tab as its reference and allows explicit selection
of that tab where the command and last-tab protection allow it.

For supplied context, query only its window and resolve its ID in the fresh
snapshot. Ignore stale index, active, and pinned fields in the event object.
If that supplied tab has disappeared or moved out of the supplied window, do
nothing; never fall back to a different tab. If no context is supplied, query
`currentWindow: true` and resolve that window's active tab from that snapshot.
Malformed supplied context is a no-op, not absent context.

A validated snapshot contains unique nonnegative integer tab IDs and indices,
one nonnegative window ID, exactly one active tab, and explicit boolean active
and pinned flags. Unexpected foreign-window records are excluded. Invalid or
ambiguous in-scope records invalidate the whole operation (fail closed). Models
and arrays are frozen. Only the URL, validated group ID, Chrome `lastAccessed`
(mapped to `lastActivated`), discarded/audible flags, and muted boolean join the
required identity/safety fields. Titles, favicons and mutable nested API objects
are excluded from the matching snapshot. Missing/invalid optional metadata excludes that tab only from
commands requiring it; unknown mute state is not interpreted as unmuted.

Every closure must be in that validated window snapshot. Exclude pins, deduplicate
IDs, and ignore foreign/unknown candidate IDs. If every observed tab would close,
retain the active tab. Zero matches is a successful no-op. Unknown, future, and
parent command IDs do nothing. Individual removal failures are counted and do not
prevent attempts on the other selected tabs. Errors log counts/stages only.

These protections apply to **observed browser state**. Chrome offers no atomic
snapshot-and-remove transaction: tabs may move, become pinned, or disappear
between inspection and removal. This build does not claim race-free protection.

## Command definitions and examples

Unless mentioned otherwise, example tabs are unpinned and in one window. Shared
safety applies to every row. 'Other' excludes the clicked tab. Array order is
left-to-right tab-strip order, determined by `index`, not query-array order.

| Stable ID | Toolbar label | Behavior and concrete example |
| --- | --- | --- |
| tabs-left | Tabs to the Left | [A, B(clicked), C] → close A. |
| tabs-right | Tabs to the Right | [A, B(clicked), C, D] → close C and D. If C is pinned, retain C. |
| other-tabs | All Other Tabs | [A, B(clicked), C] → close A and C. |
| duplicates-page | Duplicates of This Page | Keep clicked https://www.example.com/a/#one, close http://example.com/a#one, retain http://example.com/a#two and all pins. |
| all-duplicates | Duplicates in This Window | Among unpinned equal normalized URLs [A, B(active), C], retain B; without an active copy retain the leftmost. A pinned copy does not replace the unpinned survivor. |
| same-host | Same Host and Port | Close other eligible URLs with equal normalized hostname and port: https://www.example.com/a and http://example.com/b match; example.com:8443 does not. |
| same-domain | Domain and Subdomains | Close other equal registrable domains: a.example.co.uk and b.example.co.uk match; alice.github.io and bob.github.io do not. Ports ignored. |
| same-group | Other Tabs in This Group | Clicked group 0 and another tab in group 0 → close the other tab; leave group 1. Ungrouped clicked tab → no-op. |
| ungrouped | Ungrouped Tabs | Close tabs with Chrome's ungrouped sentinel (-1), retaining grouped tabs. The current tab requires toolbar opt-in. |
| not-viewed-hour | Last Activated → Over 1 Hour Ago | At 12:00, close inactive last-activated 10:59; retain 11:00. |
| not-viewed-day | Last Activated → Over 24 Hours Ago | At Sep 8 12:00, close inactive last-activated Sep 7 11:59; retain Sep 7 12:00 (24 hours). |
| not-viewed-week | Last Activated → Over 7 Days Ago | At Sep 8 12:00, close inactive last-activated Sep 1 11:59; retain Sep 1 12:00 (7 × 24 hours). |
| discarded | Unloaded Tabs | Close discarded=true; retain discarded=false. |
| audible | Tabs Playing Sound | Close audible=true and not muted; retain silent or muted tabs. |

Time choices measure from activation or background creation. A recently
left page can qualify after a long visit. Inject the current time, compare
epoch milliseconds strictly before the cutoff, and exclude active tabs,
tabs Chrome marks audible (even when muted), and missing, nonfinite, negative, or
future timestamps. Non-URL commands may select otherwise eligible file/system
tabs. [Browser tests](tests/browser/access.test.ts) cover file and Incognito access.

## URL matching contract

Only HTTP/HTTPS URLs participate. Missing, malformed, file, browser-internal, and
other schemes do not. Parse with URL; equate HTTP/HTTPS; lowercase hostname;
strip one leading www. for host/full-URL comparisons and remove one trailing
path slash while preserving root `/`. Preserve path case and query text/order.
Both duplicate commands compare fragments exactly, including case and the
distinction between a bare `#` and no fragment. Host and domain matching
ignore fragments. Parser canonicalization removes default ports; nondefault ports stay
in host/full-URL keys. Stars are literal, never wildcards. Username/password components are preserved in
full-page keys: no rule authorizes discarding them. URL components use structured
keys to avoid delimiter collisions. Matching uses committed `url`, not pending
navigation URLs. Scheme-specific default ports are canonicalized before protocols
are equated: https://example.com:80 remains distinct from http://example.com:80.

Use bundled Public Suffix List data including private suffixes. Extract the
registrable domain before www. stripping and keep separate private tenants.
Domain matching ignores ports and requires the exact hostname for IP addresses,
local names (including `home.arpa`) and suffixes absent from the list.
The page-specific command retains the clicked tab. Window-wide cleanup keeps the
active unpinned copy, otherwise the leftmost unpinned copy, independently of pins.

## Intentional implementation decisions

This is a fresh requirements-based implementation; no legacy behavior is inferred.
Malformed/ambiguous snapshots fail closed, an explicit conservative interpretation
of validated snapshot safety. Every entry uses `contexts: ['page']`. The root has
`documentUrlPatterns: ['http://*/*', 'https://*/*', 'file:///*']`, applied on both
creation and update. Browser-internal pages and action/toolbar contexts are
excluded. Tab-strip context is not offered. Unknown IDs and submenu parents are
ignored. Only extension `install` and `update` events remove obsolete menu IDs and
rebuild in parent-first order. `chrome_update`, browser startup and worker wake
reconcile existing IDs in place. For each entry, failed update falls back to create;
if create fails, update is retried once because Chrome may have restored that ID
between calls. Successful recovery continues through all 20 entries. A second
update failure rejects the pass and produces a fixed reconciliation error without
private browser details. All passes run serially; a failure does not poison later
reconciliation. Listeners register synchronously before initialization. One cleanup runs
at a time with at most four concurrent removals, one attempt per selected ID, and
count-only failure reporting. Individual rejections do not stop the queue.
Queries and removals each have a five-second deadline. When a removal remains
unresolved, stop starting new work, wait for in-flight attempts up to their
deadlines and recheck the original window. Report confirmed removals, failed
attempts, pending IDs (including how many remain visible when known) and
unattempted tabs separately. Release the lock. The live worker reserves
unsettled IDs until Chrome responds, never retries automatically and ignores
late responses for finalized counts. These reservations are memory-only and
end on worker restart. A short-lived per-tab badge summarizes native actions.


## Native grouping and supported baseline

The [command catalog](src/core/commands.ts) supplies six toolbar groups and
the native order. Every immediate action starts with Close, with the time
submenu supplying that verb for its children. Separators follow Position,
Duplicates, Website and Tab Groups. Last Activated and Tab Status share the
final native section. Website previews show Same Host, Any Port when the
domain rule uses an exact hostname. Home loads no tab data. Choosers show
matching counts and disable known empty choices. Back restores focus and
scroll. Cancel and Done dismiss the popup. Home starts another cleanup.

Chrome 123 is the API baseline and declared minimum. The menu update/removeAll
promise APIs require 123. The lastAccessed property requires 121. Node and
Playwright are only needed for development. File URLs remain ineligible for URL matching. Non-URL
cleanup can act on existing file tabs. Incognito remains Chrome's default opt-in
spanning mode; no incognito tabs are visible to the extension until access is enabled.


## Dispatch completeness

Selection handles every `CommandId` explicitly, including each URL matching mode.
The switch ends with a `never` assignment. Adding a catalog command without a
selection branch must fail strict TypeScript checking; a virtual-source regression
test proves that boundary. The boundary parser still ignores unknown menu IDs.
