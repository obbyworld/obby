import { awaitRequest, inTx } from "../history/idb";
import type { InstalledPlugin } from "./types";

const PLUGINS = "plugins";
const DATA = "data";

interface DataRow {
  plugin: string;
  key: string;
  value: string;
}

let database: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  const forget = () => {
    database = undefined;
  };
  database ??= new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined")
      throw new DOMException("No IndexedDB", "NotSupportedError");
    const request = indexedDB.open("obby-plugins", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(PLUGINS, { keyPath: "key" });
      request.result
        .createObjectStore(DATA, { keyPath: ["plugin", "key"] })
        .createIndex("plugin", "plugin");
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = forget;
      db.onversionchange = () => {
        db.close();
        forget();
      };
      resolve(db);
    };
    request.onerror = () => {
      forget();
      reject(request.error);
    };
  });
  return database;
}

const inTransaction = async <T>(
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => Promise<T>,
): Promise<T> => inTx(await openDatabase(), stores, mode, work);

export const loadPlugins = (): Promise<InstalledPlugin[]> =>
  inTransaction([PLUGINS], "readonly", (tx) =>
    awaitRequest<InstalledPlugin[]>(tx.objectStore(PLUGINS).getAll()),
  );

export const savePlugin = (plugin: InstalledPlugin): Promise<unknown> =>
  inTransaction([PLUGINS], "readwrite", (tx) =>
    awaitRequest(tx.objectStore(PLUGINS).put(plugin)),
  );

export const deletePlugin = (key: string): Promise<void> =>
  inTransaction([PLUGINS, DATA], "readwrite", async (tx) => {
    tx.objectStore(PLUGINS).delete(key);
    const data = tx.objectStore(DATA);
    for (const row of await awaitRequest(data.index("plugin").getAllKeys(key)))
      data.delete(row);
  });

export const loadData = (plugin: string): Promise<Map<string, string>> =>
  inTransaction([DATA], "readonly", async (tx) => {
    const rows = await awaitRequest<DataRow[]>(
      tx.objectStore(DATA).index("plugin").getAll(plugin),
    );
    return new Map(rows.map(({ key, value }) => [key, value]));
  });

export const saveData = (
  plugin: string,
  key: string,
  value: string,
): Promise<unknown> =>
  inTransaction([DATA], "readwrite", (tx) =>
    awaitRequest(tx.objectStore(DATA).put({ plugin, key, value })),
  );

export const deleteData = (plugin: string, key: string): Promise<unknown> =>
  inTransaction([DATA], "readwrite", (tx) =>
    awaitRequest(tx.objectStore(DATA).delete([plugin, key])),
  );
