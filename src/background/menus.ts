import { MAIN_MENU_ID, INACTIVITY_MENU_ID, TIME_MENU_TITLE, COMMAND_GROUPS } from '../core/commands.ts';

export interface MenuItem {
  readonly id: string;
  readonly title?: string;
  readonly type?: 'separator';
  readonly parentId?: string;
}

// Keep the time flyout beside tab status rather than isolating one row.
const divider = new Map<string, string>([
  ['Position', 'separator-position'], ['Duplicates', 'separator-matching'],
  ['Website', 'separator-website'], ['Tab Groups', 'separator-groups'],
]);

function menuItems(): MenuItem[] {
  const items: MenuItem[] = [{ id: MAIN_MENU_ID, title: 'Tab Cleanup' }];
  for (const { title, commands } of COMMAND_GROUPS) {
    if (commands.some(command => 'parent' in command)) {
      items.push({ id: INACTIVITY_MENU_ID, title: TIME_MENU_TITLE, parentId: MAIN_MENU_ID });
    }
    for (const c of commands) {
      items.push('parent' in c
        ? { id: c.id, title: c.label, parentId: c.parent }
        : { id: c.id, title: c.immediate, parentId: MAIN_MENU_ID });
    }
    const id = divider.get(title);
    if (id) items.push({ id, type: 'separator', parentId: MAIN_MENU_ID });
  }
  return items;
}

export const MENU_ITEMS: readonly MenuItem[] = Object.freeze(menuItems().map(item => Object.freeze(item)));

export interface MenuApi {
  removeAll(): Promise<void>;
  update(item: MenuItem): Promise<void>;
  create(item: MenuItem): Promise<void>;
}

export function chromeMenuApi(): MenuApi {
  const properties = (item: MenuItem): Omit<chrome.contextMenus.CreateProperties, 'id'> => ({
    type: item.type ?? 'normal' as const,
    ...(item.title === undefined ? {} : { title: item.title }),
    ...(item.parentId === undefined ? {} : { parentId: item.parentId }),
    contexts: ['page' as const],
    ...(item.id === MAIN_MENU_ID ? { documentUrlPatterns: ['http://*/*', 'https://*/*', 'file:///*'] } : {}),
  });
  return {
    removeAll: () => chrome.contextMenus.removeAll(),
    update: item => chrome.contextMenus.update(item.id, properties(item)),
    create: item => new Promise((resolve, reject) => {
      chrome.contextMenus.create({ id: item.id, ...properties(item) }, () => {
        if (chrome.runtime.lastError) reject(new Error('Menu creation failed'));
        else resolve();
      });
    }),
  };
}

export function createMenuManager(api: MenuApi) {
  let tail = Promise.resolve();
  return {
    ensure(reset = false): Promise<void> {
      const operation = tail.then(async () => {
        // Install/update removes obsolete IDs. Wake/startup repairs in place and
        // never tears down restored menus. Chrome has no getAll menu API.
        if (reset) await api.removeAll();
        for (const item of MENU_ITEMS) {
          if (!reset) {
            try { await api.update(item); continue; }
            catch { /* Chrome may still be restoring this entry. */ }
          }
          try { await api.create(item); }
          catch (error) {
            if (reset) throw error;
            // Restoration can race update -> create. A duplicate create is not
            // distinguishable reliably across Chrome versions; retry update once.
            // A second failure propagates, and a successful repair continues the pass.
            await api.update(item);
          }
        }
      });
      tail = operation.catch(() => {}); // A failed pass must not poison future recovery.
      return operation;
    },
  };
}
