import { describe, expect, it } from "vitest";
import {
  parseCommands,
  parseMenuItems,
  parseMenuPoint,
  parsePage,
} from "../../../src/lib/plugins/surfaces";

const command = { name: "Seen", description: "Show nicks", run: 3 };

describe("commands", () => {
  it("stores names in lower case", () => {
    expect(parseCommands([command])).toEqual({
      commands: [{ ...command, name: "seen" }],
      refused: [],
    });
  });

  it.each([
    "join",
    "quote",
    "msg",
    "identify",
    "oper",
    "WHOIS",
    "authserv",
    "a b",
    "\u200b",
    "x".repeat(61),
    "/x",
  ])("leaves out %s and keeps the others", (name) => {
    expect(parseCommands([{ ...command, name }, command])).toEqual({
      commands: [{ ...command, name: "seen" }],
      refused: [name.toLowerCase()],
    });
  });
});

describe("menus", () => {
  it("knows its places and refuses others", () => {
    expect(parseMenuPoint("member.ban")).toBe("member.ban");
    expect(() => parseMenuPoint("message")).toThrow();
  });

  it("cleans labels and limits how many there are", () => {
    const item = { label: " Ban\u202e ", run: 1 };
    expect(parseMenuItems([item])).toEqual([
      { label: "Ban", danger: false, run: 1 },
    ]);
    expect(() => parseMenuItems(Array(21).fill(item))).toThrow();
    expect(() => parseMenuItems([{ label: "Ban" }])).toThrow();
  });
});

describe("page", () => {
  it("reads rows, forms and actions", () => {
    const [section] = parsePage([
      {
        title: "Scripts",
        rows: [{ text: "a.mrc", actions: [{ label: "Remove", run: 1 }] }],
        form: {
          fields: [{ name: "code", label: "Code", multiline: true }],
          submitLabel: "Save",
          run: 2,
        },
      },
    ]);
    expect(section.rows?.[0].actions?.[0].run).toBe(1);
    expect(section.form?.fields).toEqual([
      { name: "code", label: "Code", value: "", multiline: true },
    ]);
  });

  it.each([
    ["markup objects", [{ title: { html: "<b>" } }]],
    ["too many sections", Array(11).fill({ title: "A" })],
    ["too many rows", [{ title: "A", rows: Array(101).fill({ text: "a" }) }]],
    [
      "too many rows in all sections",
      Array(4).fill({ title: "A", rows: Array(80).fill({ text: "a" }) }),
    ],
    ["a list that is not one", { length: 1 }],
  ])("refuses %s", (_name, sections) => {
    expect(() => parsePage(sections)).toThrow();
  });
});
