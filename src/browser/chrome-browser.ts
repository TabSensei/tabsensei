import type { TabBrowser } from '../core/types.ts';

export const chromeBrowser: TabBrowser = {
  query: query => chrome.tabs.query(query),
  get: id => chrome.tabs.get(id),
  async remove(id, watchMs) {
    // Chrome can resolve a cancelled remove on a later manual close. Observe
    // changes only during this attempt, including the short retry guard.
    let invalidate!: () => void;
    const invalid = new Promise<never>((_, reject) => {
      invalidate = () => reject(new Error('Could not confirm the original closure'));
    });
    const updated = (tabId: number, change: chrome.tabs.OnUpdatedInfo) => {
      if (tabId !== id) return;
      if (change.url !== undefined || change.status === 'loading' || change.pinned !== undefined) invalidate();
      else if (change.groupId !== undefined) {
        // Chrome also ungroups a tab as part of closing it. Only invalidate
        // if the regrouped tab is still present.
        void chrome.tabs.get(id).then(invalidate, () => {});
      }
    };
    const detached = (tabId: number) => { if (tabId === id) invalidate(); };
    const timer = setTimeout(invalidate, watchMs);
    try {
      chrome.tabs.onUpdated.addListener(updated);
      chrome.tabs.onDetached.addListener(detached);
      await Promise.race([chrome.tabs.remove(id), invalid]);
    } finally {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(updated);
      chrome.tabs.onDetached.removeListener(detached);
    }
  },
};
