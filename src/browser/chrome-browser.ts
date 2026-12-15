import type { TabBrowser } from '../core/types.ts';

export const chromeBrowser: TabBrowser = {
  query: query => chrome.tabs.query(query),
  remove: id => chrome.tabs.remove(id),
};
