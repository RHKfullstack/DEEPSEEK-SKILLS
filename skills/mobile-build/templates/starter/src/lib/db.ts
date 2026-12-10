// A small typed store over IndexedDB. Records live in the browser and survive reloads, restarts and
// closed tabs. Every write notifies subscribers in this tab and in other open tabs of the app.

export type Row = { id: string; createdAt: string; updatedAt: string };
export type NewRow<T extends Row> = Omit<T, keyof Row>;
export type StoreDef = { indexes?: string[] };

export interface Collection<T extends Row> {
  /** Every record, newest first. */
  all(): Promise<T[]>;
  get(id: string): Promise<T | undefined>;
  add(data: NewRow<T>): Promise<T>;
  update(id: string, patch: Partial<NewRow<T>>): Promise<T>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
  /** Calls the listener after any write to this store, here or in another tab. Returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
}

export class NotFoundError extends Error {
  constructor(store: string, id: string) {
    super(`${store} ${id} does not exist`);
    this.name = "NotFoundError";
  }
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((ok, bad) => {
    req.onsuccess = () => ok(req.result);
    req.onerror = () => bad(req.error);
  });
}

function finished(tx: IDBTransaction): Promise<void> {
  return new Promise((ok, bad) => {
    tx.oncomplete = () => ok();
    tx.onerror = () => bad(tx.error);
    tx.onabort = () => bad(tx.error ?? new DOMException("transaction aborted", "AbortError"));
  });
}

export function openDatabase(name: string, version: number, stores: Record<string, StoreDef>) {
  let connection: Promise<IDBDatabase> | null = null;
  const open = (): Promise<IDBDatabase> =>
    (connection ??= new Promise((ok, bad) => {
      const req = indexedDB.open(name, version);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const [store, def] of Object.entries(stores)) {
          const os = db.objectStoreNames.contains(store) ? req.transaction!.objectStore(store) : db.createObjectStore(store, { keyPath: "id" });
          for (const index of def.indexes ?? []) if (!os.indexNames.contains(index)) os.createIndex(index, index);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          connection = null;
        };
        ok(db);
      };
      req.onerror = () => {
        connection = null;
        bad(req.error);
      };
      req.onblocked = () => bad(new Error(`${name} is open in another tab with an older version - close that tab and reload`));
    }));

  const listeners = new Map<string, Set<() => void>>();
  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(`db:${name}`);
  const notify = (store: string, fromOtherTab = false) => {
    listeners.get(store)?.forEach((listener) => listener());
    if (!fromOtherTab) channel?.postMessage(store);
  };
  channel?.addEventListener("message", (ev: MessageEvent) => notify(String(ev.data), true));

  function collection<T extends Row>(store: string): Collection<T> {
    if (!(store in stores)) throw new Error(`${store} is not a store of ${name}`);
    const tx = async (mode: IDBTransactionMode) => (await open()).transaction(store, mode);
    return {
      async all() {
        const t = await tx("readonly");
        const rows = (await request(t.objectStore(store).getAll())) as T[];
        return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      },
      async get(id) {
        const t = await tx("readonly");
        return (await request(t.objectStore(store).get(id))) as T | undefined;
      },
      async add(data) {
        const now = new Date().toISOString();
        const row = { ...data, id: crypto.randomUUID(), createdAt: now, updatedAt: now } as T;
        const t = await tx("readwrite");
        t.objectStore(store).add(row);
        await finished(t);
        notify(store);
        return row;
      },
      async update(id, patch) {
        const t = await tx("readwrite");
        const os = t.objectStore(store);
        const current = (await request(os.get(id))) as T | undefined;
        if (!current) {
          t.abort();
          throw new NotFoundError(store, id);
        }
        const row = { ...current, ...patch, id, createdAt: current.createdAt, updatedAt: new Date().toISOString() } as T;
        os.put(row);
        await finished(t);
        notify(store);
        return row;
      },
      async remove(id) {
        const t = await tx("readwrite");
        t.objectStore(store).delete(id);
        await finished(t);
        notify(store);
      },
      async clear() {
        const t = await tx("readwrite");
        t.objectStore(store).clear();
        await finished(t);
        notify(store);
      },
      subscribe(listener) {
        if (!listeners.has(store)) listeners.set(store, new Set());
        listeners.get(store)!.add(listener);
        return () => {
          listeners.get(store)?.delete(listener);
        };
      },
    };
  }

  return { collection, close: async () => (await open()).close() };
}
