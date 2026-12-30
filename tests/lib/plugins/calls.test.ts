import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Grant } from "../../../packages/plugin-sdk";
import {
  type E2EESessionState,
  e2eeSessionKey,
} from "../../../src/lib/e2ee/session";
import ircClient from "../../../src/lib/ircClient";
import { performCall } from "../../../src/lib/plugins/calls";
import useStore from "../../../src/store";
import * as outbound from "../../../src/store/handlers/e2eeOutbound";
import { callScope, server, user } from "./fixtures";

const SEND: Grant[] = ["send:message", "send:moderation"];
let sent: string[];

beforeEach(() => {
  vi.restoreAllMocks();
  sent = [];
  vi.spyOn(ircClient, "sendRaw").mockImplementation((_id, line) => {
    sent.push(line);
  });
  useStore.setState({ servers: [server()], messages: {}, e2eeSessions: {} });
});

const call = (method: string, ...args: unknown[]) =>
  performCall(callScope(SEND).scope, method, ["s1", ...args]);

describe("permissions", () => {
  it.each([
    ["irc.say", "send:message"],
    ["irc.kick", "send:moderation"],
    ["irc.members", "read:events"],
  ])("refuses %s without %s", async (method, grant) => {
    await expect(
      performCall(callScope().scope, method, ["s1", "#lobby", "ann"]),
    ).rejects.toThrow(`Permission ${grant} is not granted`);
    expect(sent).toEqual([]);
  });

  it("keeps what a plugin shows for when the user turns it on", async () => {
    const { scope, run } = callScope();
    await performCall(scope, "menus.set", ["member", [{ label: "A", run: 1 }]]);
    expect(run.menus.member).toHaveLength(1);
  });

  it("shows no line in a chat without the permission", async () => {
    await performCall(callScope().scope, "lines.show", ["s1", "#lobby", "x"]);
    expect(useStore.getState().messages).toEqual({});
  });

  it("names the commands it left out", async () => {
    const { scope, run } = callScope();
    const commands = ["whois", "dice"].map((name, index) => ({
      name,
      description: "Roll",
      run: index,
    }));
    expect(await performCall(scope, "commands.set", [commands])).toEqual([
      "whois",
    ]);
    expect(run.commands).toMatchObject([{ name: "dice" }]);
  });

  it.each(["constructor", "toString", "irc.raw", "__proto__"])(
    "refuses the unknown call %s",
    async (method) => {
      await expect(performCall(callScope().scope, method, [])).rejects.toThrow(
        "Unknown call",
      );
    },
  );

  it("refuses to redraw faster than the limit", async () => {
    const limited = { ...callScope().scope, surfaces: { take: () => false } };
    await expect(performCall(limited, "page.set", [[]])).rejects.toThrow(
      "Too many calls",
    );
  });

  it("refuses to send faster than the limit", async () => {
    const { scope } = callScope(SEND);
    const limited = { ...scope, sends: { take: () => false } };
    await expect(
      performCall(limited, "irc.say", ["s1", "#lobby", "hi"]),
    ).rejects.toThrow("Too many calls");
  });
});

describe("sending", () => {
  it("sends to a joined channel and logs it", async () => {
    const { scope, log } = callScope(SEND);
    await performCall(scope, "irc.say", ["s1", "#lobby", "hi all"]);
    await performCall(scope, "irc.action", ["s1", "#lobby", "waves"]);
    expect(sent).toEqual([
      "PRIVMSG #Lobby :hi all",
      "PRIVMSG #Lobby :\u0001ACTION waves\u0001",
    ]);
    expect(log).toEqual([
      "Example: PRIVMSG #Lobby :hi all",
      "Example: PRIVMSG #Lobby :ACTION waves",
    ]);
  });

  it("logs the line it sends, whatever else the plugin passes", async () => {
    const { scope, log } = callScope(SEND);
    await performCall(scope, "irc.say", [
      "s1",
      "#lobby",
      "hi",
      { toString: 0, valueOf: 0 },
      "fake",
    ]);
    await expect(
      performCall(scope, "irc.say", ["s1", "#other", "hi"]),
    ).rejects.toThrow();
    expect(log).toEqual(["Example: PRIVMSG #Lobby :hi"]);
  });

  it.each([
    ["a second line", "#lobby", "hi\r\nQUIT"],
    ["a NUL byte", "#lobby", "hi\0"],
    ["a client request", "#lobby", "\u0001VERSION\u0001"],
    ["blank text", "#lobby", "   "],
    ["text over the byte limit", "#lobby", "é".repeat(201)],
    ["an encryption message", "ann", "?OTRv3?"],
    ["an encryption message after other text", "#lobby", "hey ?OTRv3?"],
    ["a channel that is not joined", "#other", "hi"],
    ["several targets", "ann,bob", "hi"],
    ["every user of a server", "$*", "hi"],
    ["a target with a space", "ann :x", "hi"],
    ["a target that is not text", ["ann"], "hi"],
    ["a target with a line break", "ann\r\nQUIT", "hi"],
    ["services", "NickServ", "identify x"],
  ])("refuses %s", async (_name, target, text) => {
    await expect(call("irc.say", target, text)).rejects.toThrow();
    expect(sent).toEqual([]);
  });

  it("refuses a server that is offline or unknown", async () => {
    for (const state of [{ isConnected: false }, { isRegistered: false }]) {
      useStore.setState({ servers: [server(state)] });
      await expect(call("irc.say", "#lobby", "hi")).rejects.toThrow(
        "not connected",
      );
    }
    expect(sent).toEqual([]);
    useStore.setState({ servers: [] });
    await expect(call("irc.say", "#lobby", "hi")).rejects.toThrow(
      "Unknown server",
    );
  });

  it("sends private messages through encryption", async () => {
    const route = vi.spyOn(outbound, "routeOutgoingPM");
    route.mockReturnValue("sent");
    await call("irc.say", "ann", "hi");
    expect(sent).toEqual([]);

    route.mockReturnValue("withheld");
    await expect(call("irc.say", "ann", "hi")).rejects.toThrow("Encryption");
    expect(sent).toEqual([]);

    route.mockReturnValue("none");
    await call("irc.say", "ann", "hi");
    expect(sent).toEqual(["PRIVMSG ann :hi"]);
  });
});

describe("private messages", () => {
  it("refuses a notice into an encrypted chat", async () => {
    const session = { status: "established" } as E2EESessionState;
    useStore.setState({
      e2eeSessions: { [e2eeSessionKey("s1", "ann")]: session },
    });
    await expect(call("irc.notice", "ann", "hi")).rejects.toThrow("encrypted");
    expect(sent).toEqual([]);
  });

  it("shows our own line in an open chat when the server sends no echo", async () => {
    vi.spyOn(ircClient, "getCurrentUser").mockReturnValue(user("me"));
    const chat = {
      id: "p1",
      username: "ann",
      serverId: "s1",
      unreadCount: 0,
      isMentioned: false,
    };
    useStore.setState({ servers: [server({ privateChats: [chat] })] });
    await call("irc.say", "Ann", "hi");
    expect(useStore.getState().messages["s1-p1"]).toMatchObject([
      { userId: "me", content: "hi" },
    ]);
  });
});

describe("moderation", () => {
  it("writes kicks, bans and modes for a joined channel", async () => {
    await call("irc.kick", "#lobby", "ann", "Spam: links");
    await call("irc.kick", "#lobby", "bob", null);
    await call("irc.ban", "#lobby", "~t:10:*!*@host");
    await call("irc.unban", "#lobby", "*!*@host");
    await call("irc.mode", "#lobby", "+ov", "ann", "bob");
    expect(sent).toEqual([
      "KICK #Lobby ann :Spam: links",
      "KICK #Lobby bob",
      "MODE #Lobby +b ~t:10:*!*@host",
      "MODE #Lobby -b *!*@host",
      "MODE #Lobby +ov ann bob",
    ]);
  });

  it("warns in a private message and logs the line", async () => {
    const { scope, log } = callScope(SEND);
    await performCall(scope, "irc.warn", ["s1", "ann", "Stop"]);
    expect(sent).toEqual(["PRIVMSG ann :Warning: Stop"]);
    expect(log).toEqual(["Example: PRIVMSG ann :Warning: Stop"]);
    vi.spyOn(outbound, "routeOutgoingPM").mockReturnValueOnce("withheld");
    await expect(call("irc.warn", "ann", "Stop")).rejects.toThrow("Encryption");
  });

  it.each([
    ["a warning to a channel", "irc.warn", ["#lobby", "Stop"]],
    ["an encryption message as a reason", "irc.warn", ["ann", "?OTRv3?"]],
    ["a mask with a second argument", "irc.ban", ["#lobby", "*!*@* x"]],
    ["a mask with a line break", "irc.ban", ["#lobby", "a\nQUIT"]],
    ["several people at once", "irc.kick", ["#lobby", "ann,bob"]],
    ["another channel", "irc.kick", ["#other", "ann"]],
    ["modes on a person", "irc.mode", ["ann", "+i"]],
    ["words in place of modes", "irc.mode", ["#lobby", "o ann"]],
    ["more arguments than modes", "irc.mode", ["#lobby", "+o", "a", "b", "c"]],
  ])("refuses %s", async (_name, method, args) => {
    await expect(call(method, ...args)).rejects.toThrow();
    expect(sent).toEqual([]);
  });
});

describe("reading", () => {
  it("lists only the servers we are connected to", async () => {
    useStore.setState({
      servers: [
        server(),
        server({ id: "s2", isConnected: false }),
        server({ id: "s3", isRegistered: false }),
      ],
    });
    const { scope } = callScope(["read:events"]);
    expect(await performCall(scope, "irc.servers", [])).toMatchObject([
      { id: "s1" },
    ]);
  });

  it("lists members with their prefixes", async () => {
    const ann = user("ann", { status: "@", hostname: "h", account: "a" });
    const lobby = server().channels[0];
    useStore.setState({
      servers: [server({ channels: [{ ...lobby, users: [ann] }] })],
    });
    const { scope } = callScope(["read:events"]);
    expect(await performCall(scope, "irc.members", ["s1", "#LOBBY"])).toEqual([
      { nick: "ann", host: "h", account: "a", prefix: "@" },
    ]);
  });
});

describe("lines", () => {
  it("labels a line with the plugin's name and sends nothing", async () => {
    const { scope } = callScope(["ui:lines"]);
    await performCall(scope, "lines.show", [
      "s1",
      "#lobby",
      "\u0002\u000304done",
    ]);
    expect(useStore.getState().messages["s1-id:#Lobby"]).toMatchObject([
      { type: "system", content: "Plugin Demo: done" },
    ]);
    expect(sent).toEqual([]);
  });

  it("does not tell a plugin which chats are open", async () => {
    const { scope } = callScope(["ui:lines"]);
    expect(
      await performCall(scope, "lines.show", ["s1", "stranger", "x"]),
    ).toBeUndefined();
    expect(useStore.getState().messages).toEqual({});
  });
});
