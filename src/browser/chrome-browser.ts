import type { TabBrowser } from '../core/types.ts';

export const chromeBrowser: TabBrowser = {
  query: query => chrome.tabs.query(query),
  get: id => chrome.tabs.get(id),
  remove: id => chrome.tabs.remove(id),
};
