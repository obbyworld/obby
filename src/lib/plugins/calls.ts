import { t } from "@lingui/core/macro";
import { v4 as uuidv4 } from "uuid";
import {
  type Grant,
  LIMITS,
  type SettingValue,
} from "../../../packages/plugin-sdk";
import useStore from "../../store";
import { routeOutgoingPM } from "../../store/handlers/e2eeOutbound";
import type { Channel, Message, Server } from "../../types";
import { classifyInbound } from "../e2ee/classify";
import { e2eeSessionKey, expectsProtection } from "../e2ee/session";
import { stripHiddenChars } from "../hiddenChars";
import { isServicesNick } from "../history/historyLines";
import ircClient from "../ircClient";
import { stripIrcFormatting } from "../messageFormatter";
import { showOwnPrivateMessage } from "../ownPrivateMessage";
import { PluginCallError } from "./callError";
import type { CallName, CallResult } from "./protocol";
import type { RateLimit } from "./rateLimit";
import type { PluginStorage } from "./storage";
import {
  parseCommands,
  parseMenuItems,
  parseMenuPoint,
  parsePage,
} from "./surfaces";
import type { PluginRun } from "./types";

// NUL and line breaks end an IRC line, and 0x01 marks a client-to-client request.
const FORBIDDEN_CHARS = ["\0", "\u0001", "\r", "\n"];
const WORD = /^[^\s:]\S{0,299}$/;
const NICK = /^[^\s:!@*?$#,&+~%.][^\s:!@*?$#,]{0,99}$/;
const MODES = /^[+-][A-Za-z+-]{1,12}$/;
const encoder = new TextEncoder();

/** What a call may touch of the plugin that made it. */
export interface CallScope {
  name: string;
  hasGrant: (grant: Grant) => boolean;
  settings: () => Record<string, SettingValue>;
  storage: PluginStorage;
  sends: RateLimit;
  lines: RateLimit;
  surfaces: RateLimit;
  updateRun: (update: (run: PluginRun) => Partial<PluginRun>) => void;
  logSent: (text: string) => void;
}

type Run<N extends CallName> = (
  scope: CallScope,
  args: unknown[],
) => CallResult<N> | Promise<CallResult<N>>;

interface Rule<N extends CallName> {
  grant: Grant | null;
  limit?: "sends" | "lines" | "surfaces";
  run: Run<N>;
}

const isSafe = (value: unknown): value is string =>
  typeof value === "string" &&
  !FORBIDDEN_CHARS.some((char) => value.includes(char));

function text(value: unknown): string {
  if (!isSafe(value) || !value.trim())
    throw new PluginCallError("Invalid text, use one line that is not empty");
  if (encoder.encode(value).length > LIMITS.messageBytes)
    throw new PluginCallError(
      `Text is longer than ${LIMITS.messageBytes} bytes`,
    );
  return value;
}

function matching(value: unknown, pattern: RegExp, what: string): string {
  if (!isSafe(value) || !pattern.test(value))
    throw new PluginCallError(`Invalid ${what}`);
  return value;
}

function person(value: unknown): string {
  const nick = matching(value, NICK, "nick");
  if (isServicesNick(nick))
    throw new PluginCallError("Plugins cannot message services");
  return nick;
}

// A line sent before the server accepted our login counts toward its flood limit.
const isReady = ({ isConnected, isRegistered }: Server): boolean =>
  isConnected && Boolean(isRegistered);

function serverOf(id: unknown): Server {
  const server = useStore.getState().servers.find((s) => s.id === id);
  if (!server) throw new PluginCallError("Unknown server");
  if (!isReady(server)) throw new PluginCallError("Server is not connected");
  return server;
}

const isSameName = (known: string, name: unknown): boolean =>
  typeof name === "string" && known.toLowerCase() === name.toLowerCase();

function joinedChannel(server: Server, name: unknown): Channel {
  const channel = server.channels.find((c) => isSameName(c.name, name));
  if (!channel) throw new PluginCallError("Not in that channel");
  return channel;
}

function channelName(server: Server, value: unknown): string {
  const name = matching(value, WORD, "channel");
  if (!ircClient.isChannel(server.id, name) || name.includes(","))
    throw new PluginCallError("Invalid channel");
  return name;
}

const logSent = (scope: CallScope, { name }: Server, line: string): void =>
  scope.logSent(`${name}: ${stripHiddenChars(line)}`);

// The user checks the log to see what a plugin did in their name, so we write the
// exact line there before we send it.
function send(scope: CallScope, server: Server, line: string): void {
  logSent(scope, server, line);
  ircClient.sendRaw(server.id, line);
}

function sendTo(
  scope: CallScope,
  serverId: unknown,
  target: unknown,
  body: string,
  command: "PRIVMSG" | "NOTICE" = "PRIVMSG",
): void {
  if (body.includes("?OTR") || classifyInbound({ body }).scheme !== "plaintext")
    throw new PluginCallError("Plugins cannot send encryption messages");
  const server = serverOf(serverId);
  if (typeof target === "string" && ircClient.isChannel(server.id, target)) {
    const { name } = joinedChannel(server, target);
    send(scope, server, `${command} ${name} :${body}`);
    return;
  }
  const nick = person(target);
  const line = `${command} ${nick} :${body}`;
  if (command === "NOTICE") {
    const session =
      useStore.getState().e2eeSessions[e2eeSessionKey(server.id, nick)];
    if (expectsProtection(session))
      throw new PluginCallError("Notices cannot be encrypted");
    send(scope, server, line);
    return;
  }
  const route = routeOutgoingPM(server.id, nick, body);
  if (route === "withheld")
    throw new PluginCallError("Encryption is not ready in that chat");
  if (route === "sent") {
    logSent(scope, server, line);
    return;
  }
  send(scope, server, line);
  const chat = server.privateChats.find((c) => isSameName(c.username, nick));
  const self = ircClient.getCurrentUser(server.id);
  if (chat && self) showOwnPrivateMessage(server.id, chat, self, body, null);
}

function moderate(
  scope: CallScope,
  serverId: unknown,
  channel: unknown,
  line: (channel: string) => string,
): void {
  const server = serverOf(serverId);
  send(scope, server, line(joinedChannel(server, channel).name));
}

function showLine(
  { name }: CallScope,
  serverId: unknown,
  target: unknown,
  content: string,
): void {
  const server = serverOf(serverId);
  const chat =
    server.channels.find((c) => isSameName(c.name, target)) ??
    server.privateChats.find((c) => isSameName(c.username, target));
  // An error would tell the plugin who the user has open chats with.
  if (!chat) return;
  const message: Message = {
    id: uuidv4(),
    type: "system",
    content: t`Plugin ${name}: ${stripIrcFormatting(content)}`,
    timestamp: new Date(),
    userId: "system",
    channelId: chat.id,
    serverId: server.id,
    reactions: [],
    replyMessage: null,
    mentioned: [],
  };
  useStore.getState().addMessage(message);
}

// We accept what a plugin adds to the app without its permission and hide it when
// we draw, so the user can turn it on while the plugin runs.
const RULES: { [N in CallName]: Rule<N> } = {
  "irc.servers": {
    grant: "read:events",
    run: () =>
      useStore
        .getState()
        .servers.filter(isReady)
        .map(({ id, name }) => ({
          id,
          name,
          nick: ircClient.getNick(id) ?? "",
        })),
  },
  "irc.channels": {
    grant: "read:events",
    run: (_scope, [serverId]) => serverOf(serverId).channels.map((c) => c.name),
  },
  "irc.members": {
    grant: "read:events",
    run: (_scope, [serverId, channel]) =>
      joinedChannel(serverOf(serverId), channel).users.map((user) => ({
        nick: user.username,
        host: user.hostname,
        account: user.account,
        prefix: user.status ?? "",
      })),
  },
  "irc.isupport": {
    grant: "read:events",
    run: (_scope, [serverId, key]) =>
      typeof key === "string"
        ? (ircClient.isupportValues.get(serverOf(serverId).id)?.get(key) ??
          null)
        : null,
  },
  "irc.say": {
    grant: "send:message",
    limit: "sends",
    run: (scope, [serverId, target, body]) =>
      sendTo(scope, serverId, target, text(body)),
  },
  "irc.action": {
    grant: "send:message",
    limit: "sends",
    run: (scope, [serverId, target, body]) =>
      sendTo(scope, serverId, target, `\u0001ACTION ${text(body)}\u0001`),
  },
  "irc.notice": {
    grant: "send:message",
    limit: "sends",
    run: (scope, [serverId, target, body]) =>
      sendTo(scope, serverId, target, text(body), "NOTICE"),
  },
  "irc.join": {
    grant: "send:message",
    limit: "sends",
    run: (scope, [serverId, channel]) => {
      const server = serverOf(serverId);
      const name = channelName(server, channel);
      logSent(scope, server, `JOIN ${name}`);
      useStore.getState().joinChannel(server.id, name);
    },
  },
  "irc.part": {
    grant: "send:message",
    limit: "sends",
    run: (scope, [serverId, channel]) => {
      const server = serverOf(serverId);
      const { name } = joinedChannel(server, channel);
      logSent(scope, server, `PART ${name}`);
      useStore.getState().leaveChannel(server.id, name);
    },
  },
  "irc.warn": {
    grant: "send:moderation",
    limit: "sends",
    run: (scope, [serverId, nick, reason]) =>
      sendTo(scope, serverId, person(nick), `Warning: ${text(reason)}`),
  },
  "irc.kick": {
    grant: "send:moderation",
    limit: "sends",
    run: (scope, [serverId, channel, nick, reason]) => {
      const target = matching(nick, NICK, "nick");
      const ending = reason ? ` :${text(reason)}` : "";
      moderate(
        scope,
        serverId,
        channel,
        (name) => `KICK ${name} ${target}${ending}`,
      );
    },
  },
  "irc.ban": {
    grant: "send:moderation",
    limit: "sends",
    run: (scope, [serverId, channel, rawMask]) => {
      const mask = matching(rawMask, WORD, "ban mask");
      moderate(scope, serverId, channel, (name) => `MODE ${name} +b ${mask}`);
    },
  },
  "irc.unban": {
    grant: "send:moderation",
    limit: "sends",
    run: (scope, [serverId, channel, rawMask]) => {
      const mask = matching(rawMask, WORD, "ban mask");
      moderate(scope, serverId, channel, (name) => `MODE ${name} -b ${mask}`);
    },
  },
  "irc.mode": {
    grant: "send:moderation",
    limit: "sends",
    run: (scope, [serverId, channel, rawModes, ...rawArgs]) => {
      const modes = matching(rawModes, MODES, "modes");
      if (rawArgs.length > modes.length)
        throw new PluginCallError("Too many mode arguments");
      const args = rawArgs.map((arg) => matching(arg, WORD, "mode argument"));
      moderate(scope, serverId, channel, (name) =>
        ["MODE", name, modes, ...args].join(" "),
      );
    },
  },
  "storage.get": { grant: null, run: ({ storage }, [key]) => storage.get(key) },
  "storage.set": {
    grant: null,
    run: ({ storage }, [key, value]) => storage.set(key, value),
  },
  "storage.delete": {
    grant: null,
    run: ({ storage }, [key]) => storage.delete(key),
  },
  "storage.list": {
    grant: null,
    run: ({ storage }, [prefix]) => storage.list(prefix ?? ""),
  },
  "settings.get": { grant: null, run: ({ settings }) => settings() },
  "menus.set": {
    grant: null,
    limit: "surfaces",
    run: ({ updateRun }, [rawPoint, rawItems]) => {
      const point = parseMenuPoint(rawPoint);
      const items = parseMenuItems(rawItems);
      updateRun(({ menus }) => ({ menus: { ...menus, [point]: items } }));
    },
  },
  "commands.set": {
    grant: null,
    limit: "surfaces",
    run: ({ updateRun }, [rawCommands]) => {
      const { commands, refused } = parseCommands(rawCommands);
      updateRun(() => ({ commands }));
      return refused;
    },
  },
  "page.set": {
    grant: null,
    limit: "surfaces",
    run: ({ updateRun }, [rawSections]) => {
      const page = parsePage(rawSections);
      updateRun(() => ({ page }));
    },
  },
  "lines.show": {
    grant: null,
    limit: "lines",
    run: (scope, [serverId, target, content]) => {
      if (scope.hasGrant("ui:lines"))
        showLine(scope, serverId, target, text(content));
    },
  },
};

const CALL_NAMES: ReadonlySet<string> = new Set(Object.keys(RULES));
const isCallName = (name: string): name is CallName => CALL_NAMES.has(name);

/** The one way from a plugin into Obby: checks the grant, then the rate, then the arguments. */
export async function performCall(
  scope: CallScope,
  method: string,
  args: unknown[],
): Promise<unknown> {
  if (!isCallName(method)) throw new PluginCallError(`Unknown call ${method}`);
  const { grant, limit, run } = RULES[method];
  if (grant && !scope.hasGrant(grant))
    throw new PluginCallError(`Permission ${grant} is not granted`);
  if (limit && !scope[limit].take())
    throw new PluginCallError("Too many calls, try again in a second");
  return run(scope, args);
}
