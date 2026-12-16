import type { ExecutionResult } from './execute-command.ts';

export function feedback(result: ExecutionResult): [string, string] {
  if (result.status === 'completed' && result.skipped) return ['!', 'Some tabs changed. Check remaining tabs.'];
  switch (result.status) {
    case 'completed': return ['−' + result.removed, 'Closed ' + result.removed + (result.removed === 1 ? ' tab' : ' tabs')];
    case 'noop': return ['0', 'No matching tabs to close'];
    case 'busy': return ['…', 'Cleanup in progress'];
    case 'unresolved': return ['!', 'Check for open tabs or unsaved changes'];
    default: return ['!', 'Could not complete cleanup. Check remaining tabs.'];
  }
}

// Per-tab overrides avoid leaking activity across windows or into Incognito.
const resets = new Map<number, ReturnType<typeof setTimeout>>();
export function showFeedback(tabId: number, result: ExecutionResult) {
  if (result.status === 'ignored') return;
  const [text, title] = feedback(result);
  clearTimeout(resets.get(tabId));
  const display = (text: string, title: string) => {
    // The tab may have closed independently of this operation.
    void chrome.action.setBadgeText({ tabId, text }).catch(() => {});
    void chrome.action.setTitle({ tabId, title }).catch(() => {});
  };
  display(text, 'TabSensei — ' + title);
  resets.set(tabId, setTimeout(() => {
    resets.delete(tabId);
    display('', chrome.runtime.getManifest().action!.default_title!);
  }, 3000));
}
