import {
  LIMITS,
  type MenuPoint,
  type PageAction,
  type PageField,
  type PageForm,
  type PageRow,
} from "../../../packages/plugin-sdk";
import { CLIENT_COMMAND_NAMES } from "../clientCommands";
import { stripInvisibleChars } from "../hiddenChars";
import { PRIVILEGED_COMMANDS } from "../privilegedCommands";
import { PluginCallError } from "./callError";
import type {
  Wire,
  WireCommand,
  WireMenuItem,
  WirePageSection,
} from "./protocol";

const COMMAND_NAME = /^[a-z][a-z0-9_-]{0,30}$/;
const MENU_POINTS: readonly MenuPoint[] = [
  "member",
  "member.warn",
  "member.kick",
  "member.ban",
];
// These reach the server or its services when the user types them, some with a
// password, and few servers list them for us.
const IRC_COMMANDS =
  "admin as authenticate authserv cap chgpass ctcp error id info invite ison knock links list lusers monitor motd names notice passwd ping pong privmsg q quit quote raw reg services setname silence stats tagmsg time topic trace userhost version vhost wallops watch who whois whowas x";
const RESERVED_COMMANDS: ReadonlySet<string> = new Set([
  ...CLIENT_COMMAND_NAMES,
  ...PRIVILEGED_COMMANDS,
  ...IRC_COMMANDS.split(" "),
]);

type Fields = Record<string, unknown>;

function fieldsOf(value: unknown, what: string): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new PluginCallError(`Invalid ${what}`);
  return value as Fields;
}

function label(value: unknown, what: string, maxLength = LIMITS.label): string {
  const clean =
    typeof value === "string" ? stripInvisibleChars(value).trim() : "";
  if (!clean || clean.length > maxLength)
    throw new PluginCallError(
      `Invalid ${what}, use 1 to ${maxLength} characters`,
    );
  return clean;
}

function runId(value: unknown): number {
  if (typeof value !== "number")
    throw new PluginCallError("Missing run function");
  return value;
}

function listOf<T>(
  value: unknown,
  what: string,
  maxLength: number,
  parse: (item: Fields) => T,
): T[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxLength)
    throw new PluginCallError(`Invalid ${what}, use at most ${maxLength}`);
  return value.map((item) => parse(fieldsOf(item, what)));
}

export function parseMenuPoint(value: unknown): MenuPoint {
  const point = MENU_POINTS.find((known) => known === value);
  if (!point) throw new PluginCallError("Unknown menu");
  return point;
}

const parseAction = (item: Fields): Wire<PageAction> => ({
  label: label(item.label, "label"),
  danger: item.danger === true,
  run: runId(item.run),
});

export const parseMenuItems = (value: unknown): WireMenuItem[] =>
  listOf(value, "menu items", LIMITS.menuItems, parseAction);

function parseCommand({ name, description, run }: Fields): WireCommand {
  if (typeof name !== "string")
    throw new PluginCallError("Invalid command name");
  return {
    name: name.toLowerCase(),
    description: label(description, "description", LIMITS.text),
    run: runId(run),
  };
}

const isUsable = ({ name }: WireCommand): boolean =>
  COMMAND_NAME.test(name) && !RESERVED_COMMANDS.has(name);

export function parseCommands(value: unknown): {
  commands: WireCommand[];
  refused: string[];
} {
  const parsed = listOf(value, "commands", LIMITS.commands, parseCommand);
  return {
    commands: parsed.filter(isUsable),
    refused: parsed
      .filter((command) => !isUsable(command))
      .map(({ name }) => name),
  };
}

const parseRow = (item: Fields): Wire<PageRow> => ({
  text: label(item.text, "row text", LIMITS.text),
  detail:
    item.detail === undefined
      ? undefined
      : label(item.detail, "row detail", LIMITS.text),
  actions: listOf(item.actions, "row actions", LIMITS.actions, parseAction),
});

const parseField = (item: Fields): PageField => {
  const value = item.value ?? "";
  if (typeof value !== "string" || value.length > LIMITS.fieldValue)
    throw new PluginCallError("Invalid field value");
  return {
    name: label(item.name, "field name"),
    label: label(item.label, "label"),
    value,
    multiline: item.multiline === true,
  };
};

function parseForm(value: unknown): Wire<PageForm> | undefined {
  if (value === undefined) return undefined;
  const form = fieldsOf(value, "form");
  return {
    fields: listOf(form.fields, "form fields", LIMITS.fields, parseField),
    submitLabel: label(form.submitLabel, "label"),
    run: runId(form.run),
  };
}

const parseSection = (item: Fields): WirePageSection => ({
  title: label(item.title, "section title"),
  description:
    item.description === undefined
      ? undefined
      : label(item.description, "section description", LIMITS.text),
  rows: listOf(item.rows, "rows", LIMITS.rows, parseRow),
  form: parseForm(item.form),
  actions: listOf(item.actions, "section actions", LIMITS.actions, parseAction),
});

export function parsePage(value: unknown): WirePageSection[] {
  const sections = listOf(
    value,
    "page sections",
    LIMITS.sections,
    parseSection,
  );
  const rows = sections.flatMap((section) => section.rows ?? []);
  if (rows.length > LIMITS.pageRows)
    throw new PluginCallError(
      `Invalid page, use at most ${LIMITS.pageRows} rows`,
    );
  return sections;
}
