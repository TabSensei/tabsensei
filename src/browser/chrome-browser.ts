import type { TabBrowser } from '../core/types.ts';

const guardKey = (id: number) => 'unresolvedClose:' + id;

export const chromeBrowser: TabBrowser = {
  query: query => chrome.tabs.query(query),
  get: id => chrome.tabs.get(id),
  remove: id => chrome.tabs.remove(id),
  async reserved(ids) {
    const guards = await chrome.storage.session.get(ids.map(guardKey));
    return new Set(ids.filter(id => guards[guardKey(id)] === true));
  },
  async protect(id, removal) {
    // An unanswered prompt can outlive this worker. Save only the numeric
    // ID, never a URL. Tab IDs are unique for the browser session.
    const key = guardKey(id);
    await chrome.storage.session.set({ [key]: true });
    const clear = () => chrome.storage.session.remove(key);
    void removal.then(clear, clear).catch(() => {});
  },
  async confirm(id, removal, watchMs) {
    // Chrome can resolve a cancelled remove on a later manual close. Observe
    // changes only during the short recovery window. This timer cannot
    // release the independent guard against a second close request.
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
      await Promise.race([removal, invalid]);
    } finally {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(updated);
      chrome.tabs.onDetached.removeListener(detached);
    }
  },
};
