import {
  type Command,
  LIMITS,
  type MenuItem,
  type PageSection,
  type PluginApi,
  type PluginEvents,
} from "../../../packages/plugin-sdk";

// A function cannot cross to the host, so the plugin side sends an id for it.
export type Wire<T> = T extends (...args: never[]) => unknown
  ? number
  : T extends readonly (infer Item)[]
    ? Wire<Item>[]
    : T extends object
      ? { [K in keyof T]: Wire<T[K]> }
      : T;

export type WireMenuItem = Wire<MenuItem>;
export type WireCommand = Wire<Command>;
export type WirePageSection = Wire<PageSection>;

type CallGroup = Exclude<keyof PluginApi, "on">;

export type CallName = {
  [G in CallGroup]: `${G}.${Extract<keyof PluginApi[G], string>}`;
}[CallGroup];

export type CallResult<N extends CallName> =
  N extends `${infer G extends CallGroup}.${infer M}`
    ? M extends keyof PluginApi[G]
      ? PluginApi[G][M] extends (...args: never[]) => Promise<infer R>
        ? R
        : never
      : never
    : never;

export type EventMessage = {
  [E in keyof PluginEvents]: {
    type: "event";
    name: E;
    payload: PluginEvents[E];
  };
}[keyof PluginEvents];

export type HostMessage =
  | { type: "ping" }
  | { type: "result"; id: number; value?: unknown; error?: string }
  | { type: "run"; id: number; payload?: unknown }
  | EventMessage;

export type PluginMessage =
  | { type: "pong" | "no-setup" }
  | { type: "failed" | "error"; message: string }
  | { type: "call"; id: number; method: string; args: unknown[] };

const MAX_ERROR_LENGTH = 500;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

export function parsePluginMessage(data: unknown): PluginMessage | null {
  if (typeof data !== "string" || data.length > LIMITS.callLength) return null;
  const message = parseJson(data);
  if (!isRecord(message)) return null;
  switch (message.type) {
    case "pong":
    case "no-setup":
      return { type: message.type };
    case "failed":
    case "error":
      return typeof message.message === "string"
        ? {
            type: message.type,
            message: message.message.slice(0, MAX_ERROR_LENGTH),
          }
        : null;
    case "call": {
      const { id, method, args } = message;
      return typeof id === "number" &&
        typeof method === "string" &&
        Array.isArray(args)
        ? { type: "call", id, method, args }
        : null;
    }
    default:
      return null;
  }
}
