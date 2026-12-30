import type {
  Grant,
  PluginManifest,
  SettingDefinition,
  SettingValue,
} from "../../../packages/plugin-sdk";
import { stripInvisibleChars } from "../hiddenChars";
import { ALL_GRANTS } from "./grants";
import type { InstalledPlugin } from "./types";

const SDK_VERSION = 1;
const MAX_SETTINGS = 20;
const OWN_NAME = /^obby$/i;
const VISIBLE = /[\p{L}\p{N}]/u;
const ID = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/;
const SCRIPT_PATH = /^([\w-]+\/)*[\w-]+(\.[\w-]+)*\.js$/;
const SETTING_KEY = /^[A-Za-z]\w{0,39}$/;

export const SETTING_LIMITS = { text: 1_000, listItems: 100, listItem: 300 };

export class InvalidManifestError extends Error {
  constructor(readonly field: string) {
    super(`Invalid ${field} in the plugin manifest`);
    this.name = "InvalidManifestError";
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isGrant = (value: unknown): value is Grant =>
  ALL_GRANTS.some((grant) => grant === value);

function text(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string") throw new InvalidManifestError(field);
  const clean = stripInvisibleChars(value).trim();
  if (!clean || clean.length > maxLength) throw new InvalidManifestError(field);
  return clean;
}

function matching(value: unknown, field: string, pattern: RegExp): string {
  const clean = text(value, field, 100);
  if (!pattern.test(clean)) throw new InvalidManifestError(field);
  return clean;
}

function listOf<T>(
  value: unknown,
  field: string,
  maxLength: number,
  parse: (item: unknown) => T,
): T[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxLength)
    throw new InvalidManifestError(field);
  return value.map(parse);
}

// The app shows this name next to everything the plugin adds.
function parseName(value: unknown): string {
  const name = text(value, "name", 40);
  if (OWN_NAME.test(name) || !VISIBLE.test(name))
    throw new InvalidManifestError("name");
  return name;
}

const parseGrants = (value: unknown, field: string): Grant[] => [
  ...new Set(listOf(value, field, ALL_GRANTS.length, parseGrant)),
];

function parseGrant(value: unknown): Grant {
  if (!isGrant(value)) throw new InvalidManifestError("permissions");
  return value;
}

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.length <= SETTING_LIMITS.text;

const isToggle = (value: unknown): value is boolean =>
  typeof value === "boolean";

const isList = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length <= SETTING_LIMITS.listItems &&
  value.every(
    (item) =>
      typeof item === "string" && item.length <= SETTING_LIMITS.listItem,
  );

export function isSettingValue(
  { type }: SettingDefinition,
  value: unknown,
): value is SettingValue {
  switch (type) {
    case "text":
      return isText(value);
    case "toggle":
      return isToggle(value);
    case "list":
      return isList(value);
  }
}

function parseSetting(value: unknown): SettingDefinition {
  if (!isRecord(value)) throw new InvalidManifestError("settings");
  const { type, default: initial } = value;
  const key = matching(value.key, "settings", SETTING_KEY);
  const label = text(value.label, "settings", 60);
  if (type === "text" && isText(initial))
    return { key, label, type, default: initial };
  if (type === "toggle" && isToggle(initial))
    return { key, label, type, default: initial };
  if (type === "list" && isList(initial))
    return { key, label, type, default: initial };
  throw new InvalidManifestError("settings");
}

/** What the user set, or the default where they set nothing usable. */
export function settingsOf({
  manifest,
  settings,
}: InstalledPlugin): Record<string, SettingValue> {
  return Object.fromEntries(
    (manifest.settings ?? []).map((definition) => {
      const saved = settings[definition.key];
      return [
        definition.key,
        isSettingValue(definition, saved) ? saved : definition.default,
      ];
    }),
  );
}

export function parseManifest(value: unknown): PluginManifest {
  if (!isRecord(value)) throw new InvalidManifestError("format");
  if (value.sdk !== SDK_VERSION) throw new InvalidManifestError("sdk");
  const permissions = parseGrants(value.permissions, "permissions");
  return {
    id: matching(value.id, "id", ID),
    name: parseName(value.name),
    description: text(value.description, "description", 200),
    author: text(value.author, "author", 40),
    version: matching(value.version, "version", VERSION),
    sdk: SDK_VERSION,
    main: matching(value.main, "main", SCRIPT_PATH),
    permissions,
    optional: parseGrants(value.optional, "optional").filter(
      (grant) => !permissions.includes(grant),
    ),
    settings: listOf(value.settings, "settings", MAX_SETTINGS, parseSetting),
  };
}
