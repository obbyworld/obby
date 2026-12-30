export type Grant =
  | "read:events"
  | "read:channel"
  | "read:private"
  | "send:message"
  | "send:moderation"
  | "ui:menus"
  | "ui:commands"
  | "ui:page"
  | "ui:lines";

export type Json =
  | string
  | number
  | boolean
  | null
  | Json[]
  | { [key: string]: Json };

export type SettingValue = string | boolean | string[];

export type SettingDefinition = { key: string; label: string } & (
  | { type: "text"; default: string }
  | { type: "toggle"; default: boolean }
  /** One entry per line. */
  | { type: "list"; default: string[] }
);

/** The contents of `obby-plugin.json`. */
export interface PluginManifest {
  id: string;
  name: string;
  description: string;
  author: string;
  version: string;
  sdk: 1;
  /** The built script, relative to the manifest. */
  main: string;
  permissions: Grant[];
  /** Off after the install. The user turns these on from the plugin's page. */
  optional?: Grant[];
  settings?: SettingDefinition[];
}

interface ChannelEvent {
  serverId: string;
  channel: string;
  nick: string;
}

export interface ChatEvent {
  serverId: string;
  /** Missing for a private message. */
  channel?: string;
  nick: string;
  text: string;
  isAction: boolean;
  /** True for a message this user sent. */
  isOwn: boolean;
  msgid?: string;
}

/** Chat history and encrypted chats never reach a plugin. */
export interface PluginEvents {
  message: ChatEvent;
  notice: ChatEvent;
  join: ChannelEvent & { host?: string; account?: string };
  part: ChannelEvent & { reason?: string };
  kick: ChannelEvent & { target: string; reason: string };
  mode: ChannelEvent & { modes: string; args: string[] };
  topic: ChannelEvent & { topic: string };
  quit: { serverId: string; nick: string; reason: string };
  nick: { serverId: string; nick: string; newNick: string };
  connect: { serverId: string };
  settings: Record<string, SettingValue>;
}

export interface ServerInfo {
  id: string;
  name: string;
  nick: string;
}

export interface MemberInfo {
  nick: string;
  host?: string;
  account?: string;
  /** Channel prefixes, such as `@` or `+`. */
  prefix: string;
}

export interface MemberContext {
  serverId: string;
  channel?: string;
  nick: string;
}

export interface CommandContext {
  serverId: string;
  /** The open channel, or the nick of the open private chat. */
  target?: string;
  /** Everything typed after the command name. */
  text: string;
}

/** `member` adds to the end of the member menu, the others to that item. */
export type MenuPoint = "member" | "member.warn" | "member.kick" | "member.ban";

export interface MenuItem {
  label: string;
  danger?: boolean;
  run: (context: MemberContext) => unknown;
}

export interface Command {
  name: string;
  description: string;
  run: (context: CommandContext) => unknown;
}

export interface PageAction {
  label: string;
  danger?: boolean;
  run: () => unknown;
}

export interface PageRow {
  text: string;
  detail?: string;
  actions?: PageAction[];
}

export interface PageField {
  name: string;
  label: string;
  value?: string;
  multiline?: boolean;
}

export interface PageForm {
  fields: PageField[];
  submitLabel: string;
  run: (values: Record<string, string>) => unknown;
}

export interface PageSection {
  title: string;
  description?: string;
  rows?: PageRow[];
  form?: PageForm;
  actions?: PageAction[];
}

/**
 * A refused or invalid call rejects with an `Error`. What a plugin adds stays
 * hidden until the user turns on its `ui:` permission.
 *
 * Text to IRC is one line. See `LIMITS` for how long and how often.
 */
export interface PluginApi {
  /** Returns a function that removes the listener. */
  on<E extends keyof PluginEvents>(
    event: E,
    listener: (payload: PluginEvents[E]) => unknown,
  ): () => void;
  irc: {
    /** The servers that are connected now. */
    servers(): Promise<ServerInfo[]>;
    channels(serverId: string): Promise<string[]>;
    members(serverId: string, channel: string): Promise<MemberInfo[]>;
    isupport(serverId: string, key: string): Promise<string | null>;
    say(serverId: string, target: string, text: string): Promise<void>;
    action(serverId: string, target: string, text: string): Promise<void>;
    notice(serverId: string, target: string, text: string): Promise<void>;
    join(serverId: string, channel: string): Promise<void>;
    part(serverId: string, channel: string): Promise<void>;
    warn(serverId: string, nick: string, reason: string): Promise<void>;
    kick(
      serverId: string,
      channel: string,
      nick: string,
      reason?: string,
    ): Promise<void>;
    ban(serverId: string, channel: string, mask: string): Promise<void>;
    unban(serverId: string, channel: string, mask: string): Promise<void>;
    /** `mode(id, "#chan", "+o", "nick")` */
    mode(
      serverId: string,
      channel: string,
      modes: string,
      ...args: string[]
    ): Promise<void>;
  };
  storage: {
    get<T extends Json>(key: string): Promise<T | null>;
    set(key: string, value: Json): Promise<void>;
    delete(key: string): Promise<void>;
    list(prefix?: string): Promise<string[]>;
  };
  settings: {
    get(): Promise<Record<string, SettingValue>>;
  };
  menus: {
    /** Replaces what this plugin added to the menu before. */
    set(point: MenuPoint, items: MenuItem[]): Promise<void>;
  };
  commands: {
    /**
     * Replaces this plugin's slash commands. A name starts with a letter and has
     * up to 31 letters, digits, `-` or `_`. Obby leaves out other names, and the
     * ones it or IRC already uses, and returns them.
     */
    set(commands: Command[]): Promise<string[]>;
  };
  page: {
    /**
     * Replaces this plugin's page. Obby draws it. A form keeps what the user
     * types while the title of its section and the names of its fields stay
     * the same, until they submit it.
     */
    set(sections: PageSection[]): Promise<void>;
  };
  lines: {
    /** Shows a line on this screen only. Without that chat open, nothing shows. */
    show(serverId: string, target: string, text: string): Promise<void>;
  };
}

export type PluginSetup = (obby: PluginApi) => unknown;

export function definePlugin(setup: PluginSetup): void;

export const LIMITS: {
  /** Characters in a label, a title or the name of a field. */
  readonly label: number;
  /** Characters in a description, a row or a detail. */
  readonly text: number;
  /** Items in one menu. */
  readonly menuItems: number;
  readonly commands: number;
  /** Sections on the page. */
  readonly sections: number;
  /** Rows in a section. */
  readonly rows: number;
  /** Rows on the page, in all sections together. */
  readonly pageRows: number;
  /** Buttons in a row or a section. */
  readonly actions: number;
  /** Fields in a form. */
  readonly fields: number;
  /** Characters in a form field. */
  readonly fieldValue: number;
  /** Bytes in one line to IRC. */
  readonly messageBytes: number;
  /** Calls in `irc` that send something: this many at once, then so many per second. */
  readonly sendBurst: number;
  readonly sendsPerSecond: number;
  readonly lineBurst: number;
  readonly linesPerSecond: number;
  /** Calls that set a menu, the commands or the page. Draw many changes at once. */
  readonly surfaceBurst: number;
  readonly surfacesPerSecond: number;
  /** Characters in the arguments of any call, as JSON. */
  readonly callLength: number;
  /** Obby stops a plugin that makes more calls than this. */
  readonly callBurst: number;
  readonly callsPerSecond: number;
  /** Characters in a key, in one value as JSON, and in everything a plugin stores. */
  readonly storageKey: number;
  readonly storageValue: number;
  readonly storageTotal: number;
};
