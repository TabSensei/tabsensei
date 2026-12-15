import { showFeedback } from './feedback.ts';
import { isConfirmation } from '../core/review.ts';
import { chromeBrowser } from '../browser/chrome-browser.ts';
import { createCommandExecutor } from './execute-command.ts';
import { chromeMenuApi, createMenuManager } from './menus.ts';

const menus = createMenuManager(chromeMenuApi());
const execute = createCommandExecutor(chromeBrowser);

function initializeMenus(reset = false): Promise<void> {
  return menus.ensure(reset).catch(() => console.error('TabSensei: menu reconciliation failed'));
}

// All listeners exist before reconciliation starts or any asynchronous work runs.
chrome.runtime.onInstalled.addListener(({ reason }) => initializeMenus(reason === 'install' || reason === 'update'));
chrome.runtime.onStartup.addListener(() => initializeMenus());
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const result = await execute(info.menuItemId, tab);
  if (tab?.id !== undefined) showFeedback(tab.id, result);
  // Only fixed statuses/stages and counts; never log event objects, URLs or titles.
  if (result.status === 'failed') console.error('TabSensei: cleanup', result);
  else console.info('TabSensei: cleanup', result);
});
// The worker owns the final check and removal queue even if the popup closes.
chrome.runtime.onMessage.addListener((message: unknown, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('ui/popup.html') ||
      !isConfirmation(message)) return false;
  void execute(message.command, { id: message.anchorId, windowId: message.windowId }, message).then(reply);
  return true;
});
void initializeMenus();
