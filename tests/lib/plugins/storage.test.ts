import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Storage = typeof import("../../../src/lib/plugins/storage");
type Db = typeof import("../../../src/lib/plugins/db");
let openStorage: Storage["openStorage"];
let db: Db;

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  ({ openStorage } = await import("../../../src/lib/plugins/storage"));
  db = await import("../../../src/lib/plugins/db");
});

describe("openStorage", () => {
  it("keeps values for the next start and apart from other plugins", async () => {
    const first = await openStorage("a");
    await first.set("list", [1, { b: 2 }]);
    await first.set("gone", true);
    await first.delete("gone");

    const reopened = await openStorage("a");
    expect(reopened.get("list")).toEqual([1, { b: 2 }]);
    expect(reopened.get("gone")).toBeNull();
    expect((await openStorage("b")).get("list")).toBeNull();
  });

  it("lists keys by prefix", async () => {
    const storage = await openStorage("a");
    await storage.set("seen:1", 1);
    await storage.set("other", 1);
    expect(storage.list("seen:")).toEqual(["seen:1"]);
  });

  it("refuses more than its share", async () => {
    const storage = await openStorage("a");
    await expect(storage.set("k", "x".repeat(100_001))).rejects.toThrow();
    for (let i = 0; i < 9; i++) await storage.set(`k${i}`, "x".repeat(99_000));
    await storage.set("k0", "x".repeat(99_000));
    await storage.set("k9", "x".repeat(99_000));
    await expect(storage.set("k10", "x".repeat(99_000))).rejects.toThrow(
      "full",
    );
    await storage.delete("k0");
    await storage.set("k10", "x".repeat(99_000));
  });

  it("goes away with the plugin", async () => {
    await (await openStorage("a")).set("k", 1);
    await (await openStorage("b")).set("k", 2);
    await db.deletePlugin("a");
    expect((await openStorage("a")).get("k")).toBeNull();
    expect((await openStorage("b")).get("k")).toBe(2);
  });
});
