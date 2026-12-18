import {
  ArrowLeft, ChevronRight, CircleHelp, Clock, FileText, Globe,
  LayoutGrid, RotateCcw,
} from 'lucide';
import type { ForgetResult, Offer, ReopenResult } from '../background/recovery.ts';
import type { ExecutionResult } from '../background/execute-command.ts';
import { validateSnapshot } from '../browser/tab-snapshot.ts';
import { COMMAND_GROUPS, SHORTCUTS, INACTIVITY_AGES, INACTIVITY_MENU_LABEL, type CommandId } from '../core/commands.ts';
import { review } from '../core/review.ts';
import type { Confirmation } from '../core/review.ts';
import type { Snapshot, Tab } from '../core/types.ts';
import { urlKeys } from '../core/url-matching.ts';
import { labels, symbols } from './commands.ts';
import { element, icon, shortcut } from './controls.ts';

const header = document.querySelector('header')!;
const main = document.querySelector('main')!;
const heading = document.querySelector('h1')!;
const description = document.querySelector('#description')!;
const content = document.querySelector('#content')!;
const footer = document.querySelector('footer')!;
const warning = element('p', 'This includes your current tab.', 'warning');
warning.setAttribute('role', 'status');
warning.id = 'current-warning';
type Selection = ReadonlyMap<number, string | undefined>;
type Screen = () => void;

function count(n: number) { return n === 1 ? '1 tab' : n + ' tabs'; }

function button(label: string, run: Screen, style: string) {
  const b = element('button', label, style);
  b.type = 'button';
  b.onclick = run;
  return b;
}

let privateWindow = chrome.extension.inIncognitoContext;
let recoveryTimer: ReturnType<typeof setTimeout> | undefined;
function shortcutFooter() {
  footer.className = '';
  if (privateWindow) footer.textContent = 'Closed Incognito tabs can’t be reopened.';
  else footer.replaceChildren(element('span', 'Reopen last closed tab'), shortcut());
}

function screen(title: string, intro: string, back?: Screen, backLabel = 'Back') {
  const brand = element('div', 'TabSensei', 'brand');
  const logo = element('img');
  logo.src = '../icons/icon-128.png';
  logo.alt = '';
  logo.width = logo.height = 30;
  brand.prepend(logo);
  header.replaceChildren(brand);
  if (back) {
    const link = button(backLabel, back, 'back');
    link.prepend(icon(ArrowLeft));
    header.prepend(link);
  } else {
    const help = element('a', 'Help');
    help.href = 'popup-help.html';
    help.prepend(icon(CircleHelp));
    header.append(help);
  }
  heading.textContent = title;
  description.textContent = intro;
  content.replaceChildren();
  content.className = '';
  warning.hidden = true;
  clearTimeout(recoveryTimer);
  shortcutFooter();
  main.scrollTop = 0;
  heading.focus({ preventScroll: true });
}

function row(label: string, symbol: typeof Globe, run: Screen, detail?: string, amount?: number) {
  const b = button('', run, 'command');
  const name = element('span', label);
  if (detail) name.append(element('small', detail));
  b.append(icon(symbol), name);
  if (amount !== undefined) b.append(element('strong', count(amount), 'count'));
  if (amount === 0) {
    b.disabled = true;
    b.setAttribute('aria-describedby', 'empty-options');
  } else b.append(icon(ChevronRight));
  content.append(b);
}

// Capture the originating row before replacing the screen, including for keyboard users.
function returnTo(render: () => void | Promise<boolean>): Screen {
  const scroll = main.scrollTop;
  const index = Array.from(content.querySelectorAll('button')).indexOf(document.activeElement as HTMLButtonElement);
  return async () => {
    if (await render() === false) return;
    const target = content.querySelectorAll('button')[index];
    if (!target || target.disabled) return;
    main.scrollTop = scroll;
    target.focus({ preventScroll: true });
  };
}

function command(id: CommandId, back: Screen) {
  row(labels[id], symbols[id], () => load(id, returnTo(back)));
}

function home() {
  screen('Which tabs should close?', 'Uncheck tabs to keep them. Pinned tabs stay open.');
  description.append(element('small', 'Right-click a page → Tab Cleanup closes tabs immediately.'));
  const launcher = description.lastChild!;
  void checkRecovery(launcher);
  for (const { title, items } of SHORTCUTS) {
    content.append(element('h2', title));
    for (const item of items) {
      if (item === 'age') row(INACTIVITY_MENU_LABEL + '…', Clock, () => load(item, returnTo(home)));
      else if (item === 'website') row('Same Website…', Globe, () => load(item, returnTo(home)));
      else command(item, home);
    }
  }
  content.append(element('hr'));
  row('All commands', LayoutGrid, () => all(returnTo(home)));
}

async function checkRecovery(launcher: ChildNode) {
  try {
    const win = await chrome.windows.getCurrent();
    if (win.incognito) {
      privateWindow = true;
      if (launcher.isConnected) shortcutFooter();
      return;
    }
    if (privateWindow || win.incognito !== false || win.id === undefined) return;
    const batch: Offer | null = await chrome.runtime.sendMessage({ type: 'inspect', windowId: win.id });
    if (launcher.isConnected && batch) offerRecovery(batch);
  } catch { /* The regular cleanup commands and Chrome shortcut remain available. */ }
}

function offerRecovery(batch: Offer, retry = false) {
  const action = button(retry ? 'Retry remaining tabs' : 'Reopen last cleanup', async () => {
    clearTimeout(recoveryTimer);
    action.disabled = true;
    screen('Reopening ' + count(batch.count) + '…', 'Opening pages in the background.');
    header.replaceChildren();
    footer.replaceChildren();
    let result: ReopenResult;
    try {
      result = await chrome.runtime.sendMessage({ type: 'reopen', ...batch });
      if (!result) throw new Error('No reply');
    } catch { result = { status: 'unavailable' }; }
    if (result.status === 'busy') {
      message('Cleanup in progress', 'Wait for it to finish and check the latest cleanup.', home, 'Back to commands');
      return;
    }
    const detail = result.status === 'expired' ? 'This cleanup expired or was replaced. Check the latest cleanup in this window.'
      : result.status === 'closed' ? 'The original window is unavailable. Pages won’t open in another window.'
      : result.status === 'unavailable' ? 'Check which pages opened before trying again.'
      : result.retry ? 'Couldn’t reopen ' + count(result.retry.count) + '. Retry only those pages.'
      : 'Pages reopened in the background. TabSensei can’t restore unsaved edits or page history.';
    screen(result.reopened === undefined ? 'Recovery unavailable' : 'Reopened ' + result.reopened + ' of ' + count(batch.count),
      detail, home, 'Home');
    if (result.retry) offerRecovery(result.retry, true);
    content.append(button('Done', () => window.close(), 'primary'));
  }, 'recover');
  action.prepend(icon(RotateCcw));
  const status = element('span');
  status.id = 'recovery-count';
  action.setAttribute('aria-describedby', status.id);
  const forget = button('Forget now', async () => {
    clearTimeout(recoveryTimer);
    action.disabled = forget.disabled = true;
    let result: ForgetResult;
    try {
      result = await chrome.runtime.sendMessage({ type: 'forget', ...batch });
    } catch { result = 'unavailable'; }
    if (!forget.isConnected) return;
    if (result !== 'forgotten') {
      if (result === 'expired') {
        message('Recovery changed', 'This cleanup expired or was replaced.', home, 'Back to commands');
      } else {
        message('Couldn’t confirm deletion', 'Check the toolbar and try again if the cleanup is still available.',
          home, 'Back to commands');
      }
      return;
    }
    if (retry) description.textContent = 'The remaining pages were not reopened.';
    content.querySelector('.note')?.remove();
    const notice = element('span', 'Recovery cleared. Chrome’s history is unchanged.');
    notice.tabIndex = -1;
    footer.replaceChildren(notice);
    notice.focus();
  }, 'forget');
  forget.title = 'Delete the saved addresses for this cleanup from TabSensei';
  forget.setAttribute('aria-describedby', status.id);
  footer.className = 'recovery';
  footer.replaceChildren(action, status, forget);
  function update() {
    if (!action.isConnected) return;
    const remaining = batch.expiresAt - Date.now();
    if (remaining <= 0) {
      shortcutFooter();
      return;
    }
    const minutes = Math.ceil(remaining / 60000);
    status.textContent = count(batch.count) + ' · ' + (minutes === 1 ? '<1 min' : minutes + ' min left');
    recoveryTimer = setTimeout(update, remaining - (minutes - 1) * 60000);
  }
  update();
}

function all(back: Screen) {
  screen('All commands', 'Choose a command to preview the matching tabs.', back, 'Home');
  for (const { title, commands } of COMMAND_GROUPS) {
    content.append(element('h2', title));
    for (const { id } of commands) command(id, () => all(back));
  }
}

interface Context {
  snapshot: Snapshot;
  anchor: Tab;
  titles: Map<number, string>;
  ambiguous: Set<number>;
}

function message(title: string, body: string, back: Screen, label = 'Choose another command') {
  screen(title, body, home, 'Home');
  content.append(button(label, back, 'primary'));
}

async function load(task: CommandId | 'website' | 'age', back: Screen, previous?: Selection) {
  // Keep tab details confined to this review. Opening the launcher never queries tabs.
  const pending = element('p', 'Checking this window…');
  pending.setAttribute('role', 'status');
  content.replaceChildren(pending);
  description.replaceChildren();
  shortcutFooter();
  main.scrollTop = 0;
  let raw: chrome.tabs.Tab[];
  try { raw = await chrome.tabs.query({ currentWindow: true }); }
  catch { raw = []; }
  if (!pending.isConnected) return false;
  const snapshot = validateSnapshot(raw);
  if (!snapshot) {
    message('Couldn’t read this window', 'Nothing closed. Check that the window is still open.',
      () => load(task, back, previous), 'Try again');
    return false;
  }
  const anchor = snapshot.tabs.find(tab => tab.active)!;
  const titles = new Map(raw.map(tab => [tab.id!, tab.title?.trim() || 'Untitled tab']));
  const byName = new Map<string, Tab[]>();
  for (const tab of snapshot.tabs) {
    const keys = urlKeys(tab.url);
    if (!keys) continue;
    const key = JSON.stringify([titles.get(tab.id), keys.host]);
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key)!.push(tab);
  }
  const ambiguous = new Set<number>();
  for (const tabs of byName.values()) {
    if (new Set(tabs.map(tab => urlKeys(tab.url)?.page)).size > 1)
      for (const tab of tabs) ambiguous.add(tab.id);
  }
  const ctx = { snapshot, anchor, titles, ambiguous };
  const keys = urlKeys(anchor.url);
  const usesAnchorUrl = ['website', 'same-host', 'same-domain', 'duplicates-page'].includes(task);
  if (usesAnchorUrl && anchor.navigating) {
    message('This page is still loading', 'Wait for it to finish before comparing web addresses.',
      () => load(task, back, previous), 'Try again');
    return false;
  }
  if (!keys && usesAnchorUrl) {
    message('This page can’t be matched', 'Choose an HTTP or HTTPS page to compare web addresses.', back);
    return false;
  }
  if (task === 'same-group' && (anchor.groupId === undefined || anchor.groupId < 0)) {
    message('This tab isn’t in a group', 'Choose a tab in a group to review the other tabs in it.', back);
    return false;
  }
  if (task === 'age' || task === 'website') {
    chooser(ctx, task, back);
    return true;
  }
  preview(ctx, review(snapshot, task), back, previous);
  return true;
}

function chooser(ctx: Context, task: 'website' | 'age', back: Screen) {
  const keys = urlKeys(ctx.anchor.url);
  screen(task === 'website' ? 'Which pages match?' : INACTIVITY_MENU_LABEL,
    task === 'website' ? 'Keep this tab. Choose which other pages to review.'
      : 'Measured from when you switched to a tab or opened it in the background. Current and audible tabs stay open.', back);
  const option = (id: CommandId, detail?: string) => {
    const plan = review(ctx.snapshot, id);
    row(scopeLabel(ctx, id), symbols[id], () => preview(ctx, plan, returnTo(() => load(task, back))),
      detail, plan.selected.length);
  };
  if (keys && task === 'website') {
    option('same-host', keys.host + (keys.hostOnly ? '' : ' · ignores a leading www. subdomain'));
    const sibling = ctx.snapshot.tabs.filter(t => !t.pinned).map(t => urlKeys(t.url))
      .find(k => k && k.domain === keys.domain && k.host !== keys.host);
    const example = sibling?.host || (keys.host.startsWith('mail.') ? 'docs.' : 'mail.') + keys.domain;
    option('same-domain', keys.domain + (keys.hostOnly ? ' · any port' :
      ' · all ports and subdomains, including ' + example));
  } else {
    for (const id of Object.keys(INACTIVITY_AGES) as (keyof typeof INACTIVITY_AGES)[]) option(id);
  }
  const note = element('p', 'Pinned tabs are excluded. Options with no matching tabs are unavailable.', 'note');
  note.id = 'empty-options';
  content.append(note);
}

function scopeLabel(ctx: Context, id: CommandId) {
  return id === 'same-domain' && urlKeys(ctx.anchor.url)?.hostOnly ? 'Same Host, Any Port' : labels[id];
}

function address(ctx: Context, tab: Tab) {
  if (!tab.url) return '';
  try {
    const url = new URL(tab.url);
    return url.host + (ctx.ambiguous.has(tab.id) ? url.pathname : '');
  } catch { return ''; }
}

function pageName(ctx: Context, tab: Tab) {
  const name = element('span', '', 'name');
  const title = ctx.titles.get(tab.id)!;
  name.append(element('bdi', title));
  const detail = address(ctx, tab);
  name.title = [title, detail].filter(Boolean).join(' · ');
  if (detail) name.append(element('small', detail));
  return name;
}

interface CopyGroup {
  title: string;
  retained: string;
  candidates: number[];
}

function preview(ctx: Context, plan: Confirmation, back: Screen, previous?: Selection) {
  const { snapshot, anchor } = ctx;
  const duplicates = plan.command === 'all-duplicates' || plan.command === 'duplicates-page';
  const title = plan.command in INACTIVITY_AGES
    ? INACTIVITY_MENU_LABEL + ' ' + labels[plan.command] : scopeLabel(ctx, plan.command);
  const n = plan.selected.length;
  if (!n) {
    message(duplicates ? 'No extra unpinned copies' : 'No matching tabs',
      duplicates ? (plan.command === 'all-duplicates' ? 'One unpinned copy per page stays open alongside any pinned copies.' : 'This tab and pinned copies stay open.') + ' Links to different sections count separately.'
        : 'No eligible tabs for “' + title + '” in this window. Pinned tabs stay open.', back);
    return;
  }
  screen(title, '', back);
  const keys = urlKeys(anchor.url);
  const scope = plan.command === 'all-duplicates' ? 'One unpinned copy per page stays open, plus any pinned tabs.'
    : plan.command === 'duplicates-page' ? 'This tab and pinned tabs stay open.'
    : plan.command === 'same-host' ? keys?.host
    : plan.command === 'same-domain' ? keys?.domain + (keys?.hostOnly ? ' · any port' : ' · all ports and subdomains') : undefined;
  content.className = 'review';
  const groups: CopyGroup[] = [];
  const eligible = new Set(plan.selected);
  // A refresh may remove a selection. Never opt newly eligible tabs in.
  const checked = new Set(snapshot.tabs.filter(t => eligible.has(t.id) && !t.active &&
    (!previous || (t.url && previous.get(t.id) === t.url))).map(t => t.id));
  const choices = new Map<number, (value: boolean) => void>();
  const close = button('', async () => {
    const request = { ...plan, selected: [...checked], includeActive: checked.has(anchor.id) };
    header.replaceChildren();
    footer.replaceChildren();
    content.replaceChildren();
    warning.hidden = true;
    heading.textContent = 'Closing ' + count(checked.size) + '…';
    description.textContent = '';
    heading.focus();
    await confirmSelection(request, groups, new Map(snapshot.tabs.filter(t => checked.has(t.id)).map(t => [t.id, t.url])));
  }, 'primary');
  close.setAttribute('aria-live', 'polite');
  footer.className = 'actions';
  footer.replaceChildren(warning, button('Cancel', () => window.close(), 'cancel'), close);
  if (n > 3) {
    const bulk = element('div', '', 'bulk');
    const select = (value: boolean) => {
      for (const [id, set] of choices) if (!value || id !== anchor.id) set(value);
      update();
    };
    bulk.append(button(eligible.has(anchor.id) ? 'Select other tabs' : 'Select all', () => select(true), 'cancel'),
      button('Clear selection', () => select(false), 'cancel'));
    content.append(bulk);
  }

  function update() {
    // The duplicate preview also shows retained copies outside the selectable set.
    const selection = duplicates ? count(checked.size) + ' selected to close.' : checked.size + ' of ' + count(n) + ' selected.';
    description.textContent = selection + ' ' + (scope || 'Pinned tabs stay open.');
    close.textContent = 'Close ' + count(checked.size);
    close.disabled = !checked.size;
    warning.hidden = !checked.has(anchor.id);
    if (warning.hidden) close.removeAttribute('aria-describedby');
    else close.setAttribute('aria-describedby', warning.id);
  }
  function choice(tab: Tab, kept?: Tab) {
    const label = element('label', '', 'choice');
    const box = element('input');
    box.type = 'checkbox';
    box.checked = checked.has(tab.id);
    const status = element('strong', box.checked ? 'Close' : 'Keep');
    const position = 'Tab ' + (tab.index + 1) + (tab.active ? ' · Current tab' : '');
    const activation = plan.command in INACTIVITY_AGES && tab.lastActivated !== undefined
      ? 'Last activated ' + new Date(tab.lastActivated).toLocaleString() : '';
    box.setAttribute('aria-label', ['Close ' + position, ctx.titles.get(tab.id), address(ctx, tab), activation]
      .filter(Boolean).join(', '));
    const set = (value: boolean) => {
      box.checked = value;
      if (value) checked.add(tab.id);
      else checked.delete(tab.id);
      status.textContent = value ? 'Close' : 'Keep';
    };
    choices.set(tab.id, set);
    box.onchange = () => { set(box.checked); update(); };
    const compact = kept && ctx.titles.get(kept.id) === ctx.titles.get(tab.id);
    const name = compact ? element('span', position) : pageName(ctx, tab);
    if (!compact) name.append(element('small', position));
    if (activation) name.append(element('small', activation));
    label.append(box, name, status);
    if (ctx.ambiguous.has(tab.id)) {
      const line = element('div', '', 'inspect');
      const show = button('Show tab', async () => {
        try { await chrome.tabs.update(tab.id, { active: true }); window.close(); }
        catch {
          show.textContent = 'Unavailable';
          show.removeAttribute('aria-label');
          show.removeAttribute('title');
          show.disabled = true;
        }
      }, 'cancel');
      show.title = 'Show tab ' + (tab.index + 1) + ' and exit this preview';
      show.setAttribute('aria-label', show.title);
      line.append(label, show);
      content.append(line);
    } else content.append(label);
  }
  if (duplicates) {
    const copies = new Map<string, Tab[]>();
    for (const tab of snapshot.tabs) {
      const key = urlKeys(tab.url)?.page;
      if (!key || tab.navigating) continue;
      if (!copies.has(key)) copies.set(key, []);
      copies.get(key)!.push(tab);
    }
    for (const tabs of copies.values()) {
      if (!tabs.some(tab => eligible.has(tab.id))) continue;
      const keep = tabs.find(tab => !eligible.has(tab.id) &&
        (plan.command === 'duplicates-page' ? tab.id === anchor.id : !tab.pinned))!;
      const group = element('div', '', 'group-heading');
      const name = pageName(ctx, keep);
      group.setAttribute('role', 'heading');
      group.setAttribute('aria-level', '2');
      group.setAttribute('aria-label', name.title + ', keeping tab ' + (keep.index + 1));
      group.append(icon(FileText), name);
      const kept = element('div', '', 'keep');
      const why = keep.active ? 'Current tab' : 'Leftmost unpinned copy';
      groups.push({
        title: ctx.titles.get(keep.id)!,
        retained: keep.active ? 'Kept the current tab' : 'Kept the leftmost unpinned copy',
        candidates: tabs.filter(tab => eligible.has(tab.id)).map(tab => tab.id),
      });
      kept.append(element('span', 'Tab ' + (keep.index + 1) + ' · ' + why), element('strong', 'Stays open'));
      content.append(group, kept);
      for (const tab of tabs) if (eligible.has(tab.id)) choice(tab, keep);
    }
  } else {
    for (const tab of snapshot.tabs) if (eligible.has(tab.id)) choice(tab);
  }
  update();
}

async function confirmSelection(request: Confirmation, groups: CopyGroup[], previous: Selection) {
  const { command, selected } = request;
  const retry = () => load(command, home, previous);
  let result: ExecutionResult;
  try {
    result = await chrome.runtime.sendMessage(request);
    if (!result) throw new Error('Missing worker response');
  } catch {
    message('Couldn’t verify the result', 'Check which tabs are still open before trying again.', retry, 'Review remaining tabs');
    return;
  }
  if (result.status === 'changed') {
    const explanation = result.reason === 'anchor' ? 'The original tab is no longer active in this window.'
      : result.reason === 'eligibility' ? 'Some selected tabs can no longer be closed with this command.'
      : 'The pages, tab order or matches may have changed.';
    message('Review the list again', explanation + ' Nothing closed. Check the updated list.', retry, 'Refresh preview');
  } else if (result.status === 'busy') {
    message('Cleanup in progress', 'Wait for the other cleanup to finish, then review again.', retry, 'Refresh preview');
  } else if (result.status === 'unresolved') {
    const open = result.stillOpen === undefined ? '' : ' (' + result.stillOpen + ' still open in this window)';
    message('Confirmed closed: ' + count(result.removed),
      result.pending + ' unconfirmed' + open + ', ' + result.failed + ' failed, ' + result.skipped +
      ' skipped. Check for unsaved changes. After choosing Stay, close that tab yourself when ready. Check the toolbar for late closures.',
      () => load(command, home, new Map()), 'Review remaining tabs');
  } else if (result.skipped) {
    message('Closed ' + result.removed + ' of ' + count(result.selected),
      count(result.skipped) + ' skipped because the tabs changed or could not be verified.' +
      (result.failed ? ' ' + result.failed + ' failed.' : ''), retry, 'Review remaining tabs');
  } else if (result.status === 'completed') {
    screen('Closed ' + count(result.removed), 'Pinned tabs stayed open.', home, 'Home');
    const closed = new Set(selected);
    for (const group of groups) {
      const total = group.candidates.filter(id => closed.has(id)).length;
      if (!total) continue;
      const row = element('div', '', 'keep');
      const name = element('span', '', 'name');
      name.append(element('bdi', group.title), element('small', group.retained));
      row.append(name, element('strong', total + ' closed'));
      content.append(row);
    }
    content.append(button('Done', () => window.close(), 'primary'));
  } else if (result.stage === 'remove') {
    message('Closed ' + result.removed + ' of ' + count(result.selected),
      'Chrome couldn’t close ' + count(result.failed) + '. Check what’s still open before trying again.', retry, 'Review remaining tabs');
  } else {
    message('Couldn’t complete cleanup', 'Check what’s still open before trying again.', retry, 'Refresh preview');
  }
  if (result.removed) {
    const note = result.recovery
      ? (result.recovery.count < result.removed ? 'Only ' + result.recovery.count + ' of ' + count(result.removed) + ' can reopen. ' : '') +
        'TabSensei reopens pages but can’t restore unsaved edits or page history.'
      : privateWindow ? 'Incognito tabs can’t be restored.'
      : 'Batch recovery is unavailable. Repeat the shortcut below to reopen tabs one at a time. Unsaved changes may be lost.';
    content.insertBefore(element('p', note, 'note'), content.querySelector('.primary'));
    if (result.recovery) offerRecovery(result.recovery);
  }
}

home();
