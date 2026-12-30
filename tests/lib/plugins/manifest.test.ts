import { describe, expect, it } from "vitest";
import type { SettingDefinition } from "../../../packages/plugin-sdk";
import {
  InvalidManifestError,
  isSettingValue,
  parseManifest,
} from "../../../src/lib/plugins/manifest";
import { manifestOf } from "./fixtures";

describe("parseManifest", () => {
  it("keeps the known fields and drops the rest", () => {
    const manifest = manifestOf({ permissions: ["ui:page"] });
    expect(parseManifest({ ...manifest, isOfficial: true })).toEqual(manifest);
  });

  it("lists each permission once, and a required one is not optional", () => {
    const { permissions, optional } = parseManifest({
      ...manifestOf(),
      permissions: ["ui:page", "ui:page"],
      optional: ["ui:page", "send:message"],
    });
    expect(permissions).toEqual(["ui:page"]);
    expect(optional).toEqual(["send:message"]);
  });

  it("removes characters that hide or reorder text", () => {
    expect(parseManifest(manifestOf({ name: "De\u202emo" })).name).toBe("Demo");
  });

  it.each([
    ["a newer sdk", { sdk: 2 }],
    ["an unknown permission", { permissions: ["read:raw"] }],
    ["an id without a domain", { id: "demo" }],
    ["an id that breaks the storage key", { id: "org.example:demo" }],
    ["an empty name", { name: "  " }],
    ["a name nobody can see", { name: "\u200b\u3164" }],
    ["a name of punctuation", { name: "\u2800." }],
    ["the name of the app", { name: "Ob\u200bby" }],
    ["a very long list", { permissions: Array(500).fill("ui:page") }],
    ["a very long name", { name: "x".repeat(41) }],
    ["a script outside the plugin", { main: "../../other/plugin.js" }],
    ["a script on another host", { main: "https://example.org/a.js" }],
    ["a script with a query", { main: "plugin.js?x" }],
    ["a free-form version", { version: "latest" }],
    [
      "a setting whose default has the wrong type",
      { settings: [{ key: "a", label: "A", type: "toggle", default: "yes" }] },
    ],
    [
      "a setting whose default is too long",
      {
        settings: [
          { key: "a", label: "A", type: "text", default: "x".repeat(1_001) },
        ],
      },
    ],
  ])("refuses %s", (_name, change) => {
    expect(() => parseManifest({ ...manifestOf(), ...change })).toThrow(
      InvalidManifestError,
    );
  });

  it.each([null, [], "text", 1])("refuses %j", (value) => {
    expect(() => parseManifest(value)).toThrow(InvalidManifestError);
  });
});

describe("isSettingValue", () => {
  it("accepts only the type the manifest declares", () => {
    const list: SettingDefinition = {
      key: "words",
      label: "Words",
      type: "list",
      default: [],
    };
    expect(isSettingValue(list, ["a"])).toBe(true);
    expect(isSettingValue(list, "a")).toBe(false);
    expect(isSettingValue(list, [1])).toBe(false);
    expect(isSettingValue(list, undefined)).toBe(false);
  });
});
