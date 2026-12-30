import { describe, expect, it } from "vitest";
import { parsePluginMessage } from "../../../src/lib/plugins/protocol";

const parse = (message: unknown) => parsePluginMessage(JSON.stringify(message));

describe("parsePluginMessage", () => {
  it("reads the messages the runtime sends", () => {
    expect(parse({ type: "pong", extra: 1 })).toEqual({ type: "pong" });
    expect(parse({ type: "failed", message: "boom" })).toEqual({
      type: "failed",
      message: "boom",
    });
    expect(
      parse({ type: "call", id: 1, method: "irc.say", args: ["s1"] }),
    ).toEqual({ type: "call", id: 1, method: "irc.say", args: ["s1"] });
  });

  it("shortens long errors", () => {
    const message = parse({ type: "error", message: "x".repeat(9_000) });
    expect(message).toEqual({ type: "error", message: "x".repeat(500) });
  });

  it.each([
    ["an object instead of text", { type: "pong" }],
    ["text that is not JSON", "{"],
    ["a bare value", "null"],
    ["an unknown type", JSON.stringify({ type: "eval" })],
    [
      "a call without arguments",
      JSON.stringify({ type: "call", id: 1, method: "irc.say" }),
    ],
    [
      "a call with a text id",
      JSON.stringify({ type: "call", id: "1", method: "a", args: [] }),
    ],
    [
      "a message over the size limit",
      JSON.stringify({ type: "error", message: "x".repeat(128 * 1024) }),
    ],
  ])("refuses %s", (_name, data) => {
    expect(parsePluginMessage(data)).toBeNull();
  });
});
