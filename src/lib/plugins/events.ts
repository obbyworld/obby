import type { ChatEvent, Grant } from "../../../packages/plugin-sdk";
import { parseModestring } from "../../protocol/mode";
import type { BaseMessageEvent } from "../../types";
import { classifyInbound } from "../e2ee/classify";
import { isServicesNick } from "../history/historyLines";
import type { EventMap } from "../irc/IRCClient";
import type { EventMessage } from "./protocol";

export interface PluginEvent {
  /** `null` for an event every plugin gets. */
  grant: Grant | null;
  message: EventMessage;
}

export interface EventContext {
  ownNick: (serverId: string) => string | undefined;
  /** The CHANMODES the server announced. */
  chanModes: (serverId: string) => string | undefined;
  batchType: (serverId: string, batch: string) => string | undefined;
  isIgnored: (nick: string) => boolean;
  hasEncryptedChat: (serverId: string, nick: string) => boolean;
}

const CTCP = "\u0001";
const ACTION = `${CTCP}ACTION `;

function readBody(text: string): Pick<ChatEvent, "text" | "isAction"> | null {
  if (!text.startsWith(CTCP)) return { text, isAction: false };
  if (!text.startsWith(ACTION)) return null;
  const end = text.endsWith(CTCP) ? -1 : undefined;
  return { text: text.slice(ACTION.length, end), isAction: true };
}

const isSameNick = (a: string, b: string | undefined) =>
  a.toLowerCase() === b?.toLowerCase();

function chatEvent(
  name: "message" | "notice",
  event: BaseMessageEvent & { channelName?: string },
  context: EventContext,
): PluginEvent | null {
  const { serverId, sender, message, mtags, channelName: channel } = event;
  const body = readBody(message);
  if (
    !body ||
    context.isIgnored(sender) ||
    classifyInbound({ mtags, body: message }).scheme !== "plaintext"
  )
    return null;
  const isOwn = isSameNick(sender, context.ownNick(serverId));
  const isWithheld =
    !channel &&
    (isOwn ||
      sender.includes(".") ||
      isServicesNick(sender) ||
      context.hasEncryptedChat(serverId, sender));
  if (isWithheld) return null;
  return {
    grant: channel ? "read:channel" : "read:private",
    message: {
      type: "event",
      name,
      payload: {
        serverId,
        channel,
        nick: sender,
        ...body,
        isOwn,
        msgid: mtags?.msgid,
      },
    },
  };
}

const activity = (message: EventMessage): PluginEvent => ({
  grant: "read:events",
  message,
});

// A plugin that may see modes has no business with the password of a channel.
const withoutKeys = (
  modes: string,
  args: string[],
  chanModes: string | undefined,
): string[] =>
  parseModestring(modes, args, chanModes).flatMap(({ mode, arg }) =>
    arg === undefined ? [] : [mode === "k" ? "*" : arg],
  );

type SourceEvent =
  | "CHANMSG"
  | "USERMSG"
  | "MULTILINE_MESSAGE"
  | "CHANNNOTICE"
  | "USERNOTICE"
  | "JOIN"
  | "PART"
  | "KICK"
  | "MODE"
  | "TOPIC"
  | "QUIT"
  | "NICK"
  | "ready";

type Translations = {
  [K in SourceEvent]: (
    event: EventMap[K],
    context: EventContext,
  ) => PluginEvent | null;
};

const TRANSLATIONS: Translations = {
  CHANMSG: (event, context) => chatEvent("message", event, context),
  USERMSG: (event, context) => chatEvent("message", event, context),
  MULTILINE_MESSAGE: (event, context) => chatEvent("message", event, context),
  CHANNNOTICE: (event, context) => chatEvent("notice", event, context),
  USERNOTICE: (event, context) => chatEvent("notice", event, context),
  JOIN: ({ serverId, username, channelName, host, account }) =>
    activity({
      type: "event",
      name: "join",
      payload: {
        serverId,
        channel: channelName,
        nick: username,
        host,
        account,
      },
    }),
  PART: ({ serverId, username, channelName, reason }) =>
    activity({
      type: "event",
      name: "part",
      payload: { serverId, channel: channelName, nick: username, reason },
    }),
  KICK: ({ serverId, username, channelName, target, reason }) =>
    activity({
      type: "event",
      name: "kick",
      payload: {
        serverId,
        channel: channelName,
        nick: username,
        target,
        reason,
      },
    }),
  MODE: (
    { serverId, sender, target, modestring, modeargs },
    { ownNick, chanModes },
  ) =>
    isSameNick(target, ownNick(serverId))
      ? null
      : activity({
          type: "event",
          name: "mode",
          payload: {
            serverId,
            channel: target,
            nick: sender,
            modes: modestring,
            args: withoutKeys(modestring, modeargs, chanModes(serverId)),
          },
        }),
  TOPIC: ({ serverId, channelName, sender, topic }) =>
    activity({
      type: "event",
      name: "topic",
      payload: { serverId, channel: channelName, nick: sender, topic },
    }),
  QUIT: ({ serverId, username, reason }) =>
    activity({
      type: "event",
      name: "quit",
      payload: { serverId, nick: username, reason },
    }),
  NICK: ({ serverId, oldNick, newNick }) =>
    activity({
      type: "event",
      name: "nick",
      payload: { serverId, nick: oldNick, newNick },
    }),
  ready: ({ serverId }) => ({
    grant: null,
    message: { type: "event", name: "connect", payload: { serverId } },
  }),
};

export const SOURCE_EVENTS = Object.keys(TRANSLATIONS) as SourceEvent[];

// The store replays these once their batch ends, except for a netsplit.
const REPLAYED: ReadonlySet<SourceEvent> = new Set(["JOIN", "PART", "QUIT"]);
const HISTORY_BATCHES: ReadonlySet<string> = new Set([
  "chathistory",
  "znc.in/playback",
]);

function isSkipped<K extends SourceEvent>(
  name: K,
  event: EventMap[K],
  context: EventContext,
): boolean {
  const batch =
    ("batchTag" in event ? event.batchTag : undefined) ??
    ("mtags" in event ? event.mtags?.batch : undefined);
  const type = batch && context.batchType(event.serverId, batch);
  if (!type) return false;
  return REPLAYED.has(name) ? type !== "netsplit" : HISTORY_BATCHES.has(type);
}

export function toPluginEvent<K extends SourceEvent>(
  name: K,
  event: EventMap[K],
  context: EventContext,
): PluginEvent | null {
  return isSkipped(name, event, context)
    ? null
    : TRANSLATIONS[name](event, context);
}
