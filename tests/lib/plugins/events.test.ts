import { describe, expect, it } from "vitest";
import {
  type EventContext,
  toPluginEvent,
} from "../../../src/lib/plugins/events";

const context: EventContext = {
  ownNick: () => "me",
  chanModes: () => "beI,k,l,imnt",
  batchType: (_serverId, batch) =>
    ({ h: "chathistory", z: "znc.in/playback", n: "netsplit", j: "netjoin" })[
      batch
    ],
  isIgnored: (nick) => nick === "troll",
  hasEncryptedChat: (_serverId, nick) => nick === "friend",
};
const timestamp = new Date(0);
const base = { serverId: "s1", sender: "ann", timestamp, mtags: undefined };
const inChannel = { ...base, channelName: "#lobby", message: "hello" };
const inPrivate = { ...base, target: "me", message: "hello" };

const channelMessage = (change: Partial<typeof inChannel> | object = {}) =>
  toPluginEvent("CHANMSG", { ...inChannel, ...change }, context);
const privateMessage = (change: object = {}) =>
  toPluginEvent("USERMSG", { ...inPrivate, ...change }, context);

describe("chat events", () => {
  it("passes on a channel message with the channel permission", () => {
    expect(channelMessage({ mtags: { msgid: "m1" } })).toEqual({
      grant: "read:channel",
      message: {
        type: "event",
        name: "message",
        payload: {
          serverId: "s1",
          channel: "#lobby",
          nick: "ann",
          text: "hello",
          isAction: false,
          isOwn: false,
          msgid: "m1",
        },
      },
    });
  });

  it("asks for the private permission outside a channel", () => {
    expect(privateMessage()?.grant).toBe("read:private");
  });

  it("marks own messages and reads actions", () => {
    const event = channelMessage({
      sender: "ME",
      message: "\u0001ACTION waves\u0001",
    });
    expect(event?.message.payload).toMatchObject({
      text: "waves",
      isAction: true,
      isOwn: true,
    });
  });

  it.each([
    ["history", channelMessage({ mtags: { batch: "h" } })],
    ["a bouncer's playback", channelMessage({ mtags: { batch: "z" } })],
    ["people the user ignores", channelMessage({ sender: "troll" })],
    ["client requests", channelMessage({ message: "\u0001VERSION\u0001" })],
    ["encryption handshakes", privateMessage({ message: "?OTRv3?" })],
    ["chats that are encrypted", privateMessage({ sender: "friend" })],
    ["services", privateMessage({ sender: "NickServ" })],
    ["the server", privateMessage({ sender: "irc.example.org" })],
    ["own private messages", privateMessage({ sender: "me" })],
  ])("keeps back %s", (_name, event) => {
    expect(event).toBeNull();
  });
});

describe("activity events", () => {
  const join = (batchTag?: string) =>
    toPluginEvent(
      "JOIN",
      {
        serverId: "s1",
        username: "ann",
        channelName: "#lobby",
        host: "host.example",
        batchTag,
      },
      context,
    );

  it("passes on a live join with its host", () => {
    expect(join()?.message.payload).toMatchObject({ host: "host.example" });
  });

  it("keeps back a batched join, which arrives again when the batch ends", () => {
    expect(join("j")).toBeNull();
    expect(join("h")).toBeNull();
  });

  it("passes on the quits of a netsplit, which arrive once", () => {
    const quit = { serverId: "s1", username: "ann", reason: "a b" };
    expect(
      toPluginEvent("QUIT", { ...quit, batchTag: "n" }, context),
    ).not.toBeNull();
  });

  it("hides the password of a channel", () => {
    const mode = {
      serverId: "s1",
      mtags: undefined,
      sender: "ann",
      target: "#a",
      modestring: "+okv",
      modeargs: ["bob", "secret", "eve"],
    };
    expect(toPluginEvent("MODE", mode, context)?.message.payload).toMatchObject(
      { modes: "+okv", args: ["bob", "*", "eve"] },
    );
  });

  it("keeps back the user's own modes", () => {
    const mode = {
      serverId: "s1",
      mtags: undefined,
      sender: "me",
      modestring: "+i",
    };
    expect(
      toPluginEvent("MODE", { ...mode, target: "Me", modeargs: [] }, context),
    ).toBeNull();
    expect(
      toPluginEvent("MODE", { ...mode, target: "#a", modeargs: [] }, context),
    ).not.toBeNull();
  });
});
