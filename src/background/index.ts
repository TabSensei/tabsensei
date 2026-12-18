import { showFeedback } from './feedback.ts';
import { isConfirmation } from '../core/review.ts';
import { chromeBrowser } from '../browser/chrome-browser.ts';
import { isBrowserId } from '../browser/tab-snapshot.ts';
import { createCommandExecutor } from './execute-command.ts';
import { chromeMenuApi, createMenuManager } from './menus.ts';
import { chromeRecovery, createRecovery, RECOVERY_KEY, type Offer } from './recovery.ts';

const menus = createMenuManager(chromeMenuApi());
const recovery = createRecovery(chromeRecovery);
const execute = createCommandExecutor(chromeBrowser, Date.now, 5000, recovery);

function initializeMenus(reset = false): Promise<void> {
  return menus.ensure(reset).catch(() => console.error('TabSensei: menu reconciliation failed'));
}

type RecoveryRequest = { type: 'inspect'; windowId: number } | ({ type: 'reopen' | 'forget' } & Offer);

function isRecoveryRequest(value: unknown): value is RecoveryRequest {
  if (!value || typeof value !== 'object') return false;
  const request = value as Partial<Offer> & { type?: unknown };
  return isBrowserId(request.windowId) && (request.type === 'inspect' ||
    ((request.type === 'reopen' || request.type === 'forget') &&
      typeof request.batchId === 'string' && !!request.batchId && Number.isSafeInteger(request.expiresAt) &&
      isBrowserId(request.count) && request.count > 0));
}

function discard(windowId?: number) {
  void recovery.discard(windowId).catch(() => console.error('TabSensei: recovery data unavailable'));
}

// All listeners exist before reconciliation starts or any asynchronous work runs.
chrome.runtime.onInstalled.addListener(({ reason }) => initializeMenus(reason === 'install' || reason === 'update'));
chrome.runtime.onStartup.addListener(() => initializeMenus());
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === RECOVERY_KEY) discard(); });
chrome.windows.onRemoved.addListener(discard);
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const result = await execute(info.menuItemId, tab);
  if (tab?.id !== undefined) showFeedback(tab.id, result);
  // Keep recovery metadata, event objects, URLs and titles out of diagnostics.
  const { status, stage, selected, removed, failed, pending, skipped, stillOpen } = result;
  const log = { status, stage, selected, removed, failed, pending, skipped, stillOpen };
  if (status === 'failed') console.error('TabSensei: cleanup', log);
  else console.info('TabSensei: cleanup', log);
});
// The worker owns the final check and removal queue even if the popup closes.
chrome.runtime.onMessage.addListener((message: unknown, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('ui/popup.html')) return false;
  if (isConfirmation(message)) {
    void execute(message.command, { id: message.anchorId, windowId: message.windowId }, message).then(reply);
    return true;
  }
  if (!isRecoveryRequest(message) || sender.tab?.incognito ||
      (sender.tab && sender.tab.windowId !== message.windowId)) return false;
  if (message.type === 'inspect') {
    void recovery.inspect(message.windowId).then(batch => reply(batch ?? null), () => reply(null));
  } else if (message.type === 'forget') {
    void recovery.forget(message).then(reply, () => reply('unavailable'));
  } else {
    void execute.reopen(message).then(reply);
  }
  return true;
});
void initializeMenus();
