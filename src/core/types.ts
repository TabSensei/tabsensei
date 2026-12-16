export interface Tab {
  readonly id: number;
  readonly windowId: number;
  readonly index: number;
  readonly active: boolean;
  readonly pinned: boolean;
  readonly url?: string;
  readonly incognito?: boolean;
  readonly groupId?: number;
  readonly lastActivated?: number;
  readonly discarded?: boolean;
  readonly audible?: boolean;
  readonly muted?: boolean;
}

export interface Snapshot {
  readonly windowId: number;
  readonly tabs: readonly Tab[];
}

export interface ClickedTab {
  readonly id?: number | undefined;
  readonly windowId: number;
}

export interface TabBrowser {
  query(query: { windowId: number } | { currentWindow: true }): Promise<readonly unknown[]>;
  remove(id: number): Promise<void>;
}
