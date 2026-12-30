import { type Json, LIMITS } from "../../../packages/plugin-sdk";
import { PluginCallError } from "./callError";
import { deleteData, loadData, saveData } from "./db";

export interface PluginStorage {
  get: (key: unknown) => Json;
  set: (key: unknown, value: unknown) => Promise<void>;
  delete: (key: unknown) => Promise<void>;
  list: (prefix: unknown) => string[];
}

function storageKey(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > LIMITS.storageKey)
    throw new PluginCallError(
      `Invalid storage key, use 1 to ${LIMITS.storageKey} characters`,
    );
  return value;
}

export async function openStorage(plugin: string): Promise<PluginStorage> {
  const values = await loadData(plugin);
  const sizeOf = (key: string) => {
    const saved = values.get(key);
    return saved === undefined ? 0 : key.length + saved.length;
  };
  let total = 0;
  for (const key of values.keys()) total += sizeOf(key);

  return {
    get(key) {
      const saved = values.get(storageKey(key));
      return saved === undefined ? null : JSON.parse(saved);
    },
    async set(rawKey, value) {
      const key = storageKey(rawKey);
      const text = JSON.stringify(value ?? null);
      if (text.length > LIMITS.storageValue)
        throw new PluginCallError("Value is too long to store");
      const nextTotal = total - sizeOf(key) + key.length + text.length;
      if (nextTotal > LIMITS.storageTotal)
        throw new PluginCallError("Plugin storage is full");
      total = nextTotal;
      values.set(key, text);
      await saveData(plugin, key, text);
    },
    async delete(rawKey) {
      const key = storageKey(rawKey);
      total -= sizeOf(key);
      values.delete(key);
      await deleteData(plugin, key);
    },
    list(prefix = "") {
      if (typeof prefix !== "string")
        throw new PluginCallError("Invalid storage prefix");
      return [...values.keys()].filter((key) => key.startsWith(prefix));
    },
  };
}
