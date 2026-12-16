export interface Tab {
  readonly id: number;
  readonly windowId: number;
  readonly index: number;
  readonly active: boolean;
  readonly pinned: boolean;
  readonly url?: string;
  readonly navigating?: boolean;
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
  query(query: { windowId: number }): Promise<readonly unknown[]>;
  get(id: number): Promise<unknown>;
  remove(id: number): Promise<void>;
  confirm?(id: number, removal: Promise<void>, watchMs: number): Promise<void>;
  reserved?(ids: readonly number[]): Promise<Set<number>>;
  protect?(id: number, removal: Promise<void>): Promise<void>;
}
