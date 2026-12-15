export const MAIN_MENU_ID = 'close-tabs';
export const INACTIVITY_MENU_ID = 'not-viewed';
export const INACTIVITY_MENU_LABEL = 'Last Activated';
export const TIME_MENU_TITLE = 'Close Tabs Last Activated';
export const RIGHT_COMMAND_ID = 'tabs-right';
export const RIGHT_COMMAND_LABEL = 'Tabs to the Right';

// IDs survive upgrades. Toolbar labels open a preview. Native labels run immediately.
export const COMMANDS = [
  { id: 'tabs-left', group: 'Position', label: 'Tabs to the Left', immediate: 'Close Tabs to the Left' },
  { id: RIGHT_COMMAND_ID, group: 'Position', label: RIGHT_COMMAND_LABEL, immediate: 'Close Tabs to the Right' },
  { id: 'other-tabs', group: 'Position', label: 'All Other Tabs', immediate: 'Close All Other Tabs' },
  { id: 'duplicates-page', group: 'Duplicates', label: 'Duplicates of This Page', immediate: 'Close Duplicates of This Page' },
  { id: 'all-duplicates', group: 'Duplicates', label: 'Duplicates in This Window', immediate: 'Close Duplicates in This Window' },
  { id: 'same-host', group: 'Website', label: 'Same Host and Port', immediate: 'Close Other Tabs on This Host and Port' },
  { id: 'same-domain', group: 'Website', label: 'Domain and Subdomains', immediate: 'Close Other Tabs Across This Domain' },
  { id: 'same-group', group: 'Tab Groups', label: 'Other Tabs in This Group', immediate: 'Close Other Tabs in This Group' },
  { id: 'ungrouped', group: 'Tab Groups', label: 'Ungrouped Tabs', immediate: 'Close Other Ungrouped Tabs' },
  { id: 'not-viewed-hour', group: INACTIVITY_MENU_LABEL, label: 'Over 1 Hour Ago', parent: INACTIVITY_MENU_ID },
  { id: 'not-viewed-day', group: INACTIVITY_MENU_LABEL, label: 'Over 24 Hours Ago', parent: INACTIVITY_MENU_ID },
  { id: 'not-viewed-week', group: INACTIVITY_MENU_LABEL, label: 'Over 7 Days Ago', parent: INACTIVITY_MENU_ID },
  { id: 'discarded', group: 'Tab Status', label: 'Unloaded Tabs', immediate: 'Close Unloaded Tabs' },
  { id: 'audible', group: 'Tab Status', label: 'Tabs Playing Sound', immediate: 'Close Other Tabs Playing Sound' },
] as const;

export type CommandId = typeof COMMANDS[number]['id'];
export function isImplementedCommand(id: unknown): id is CommandId {
  return COMMANDS.some(command => command.id === id);
}

export const COMMAND_GROUPS = [...new Set(COMMANDS.map(c => c.group))].map(title => ({
  title, commands: COMMANDS.filter(c => c.group === title),
}));

export const SHORTCUTS = [
  { title: 'Quick cleanup', items: ['all-duplicates', 'tabs-right', 'age'] },
  { title: 'Related to this tab', items: ['duplicates-page', 'website', 'same-group'] },
] as const satisfies readonly {title: string; items: readonly (CommandId | 'age' | 'website')[]}[];

export const INACTIVITY_AGES = {
  'not-viewed-hour': 60 * 60 * 1000,
  'not-viewed-day': 24 * 60 * 60 * 1000,
  'not-viewed-week': 7 * 24 * 60 * 60 * 1000,
} as const;
