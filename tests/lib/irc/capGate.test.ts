import { describe, expect, test } from "vitest";
import {
  capsRequiredFor,
  isClientTagDenied,
  withoutDeniedClientTags,
} from "../../../src/lib/irc/capGate";

describe("isClientTagDenied", () => {
  test("denies nothing without the token", () => {
    expect(isClientTagDenied(undefined, "draft/bot-cmd")).toBe(false);
    expect(isClientTagDenied("", "draft/bot-cmd")).toBe(false);
  });

  test("* denies every tag except the ones listed with -", () => {
    expect(isClientTagDenied("*", "draft/bot-cmd")).toBe(true);
    expect(isClientTagDenied("*,-draft/bot-cmd", "draft/bot-cmd")).toBe(false);
    expect(isClientTagDenied("*,-draft/bot-cmd", "typing")).toBe(true);
  });

  test("denies the names listed", () => {
    expect(isClientTagDenied("typing,draft/bot-cmd", "draft/bot-cmd")).toBe(
      true,
    );
    expect(isClientTagDenied("typing", "draft/bot-cmd")).toBe(false);
  });

  test("compares names case-sensitively", () => {
    expect(isClientTagDenied("Typing", "typing")).toBe(false);
    expect(isClientTagDenied("*,-Typing", "typing")).toBe(true);
  });
});

describe("withoutDeniedClientTags", () => {
  test("keeps the line while nothing is denied", () => {
    const line = "@+typing=active TAGMSG #a";
    expect(withoutDeniedClientTags(line, undefined)).toBe(line);
  });

  test("keeps server tags and drops the line prefix once empty", () => {
    expect(
      withoutDeniedClientTags("@label=1;+draft/reply=x PRIVMSG #a :hi", "*"),
    ).toBe("@label=1 PRIVMSG #a :hi");
    expect(withoutDeniedClientTags("@+draft/reply=x PRIVMSG #a :hi", "*")).toBe(
      "PRIVMSG #a :hi",
    );
  });

  test("returns null for a TAGMSG left with no tags", () => {
    expect(withoutDeniedClientTags("@+typing=active TAGMSG #a", "*")).toBe(
      null,
    );
  });
});

describe("capsRequiredFor", () => {
  test("plain commands need nothing", () => {
    expect(capsRequiredFor("PRIVMSG #a :hi")).toEqual([]);
    expect(capsRequiredFor("JOIN #a")).toEqual([]);
  });

  test("tags need message-tags plus the tag's own cap", () => {
    expect(capsRequiredFor("@+typing=active TAGMSG #a")).toEqual([
      "message-tags",
    ]);
    expect(capsRequiredFor("@+draft/bot-cmds-query TAGMSG bot")).toEqual([
      "message-tags",
      "draft/bot-cmds",
    ]);
  });

  test("gated commands need their cap, any case", () => {
    expect(capsRequiredFor("METADATA * GET avatar")).toEqual([
      "draft/metadata-2",
    ]);
    expect(capsRequiredFor("setname :x")).toEqual(["setname"]);
  });
});
