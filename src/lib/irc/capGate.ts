const COMMAND_CAPS: Record<string, string> = {
  CHATHISTORY: "draft/chathistory",
  MARKREAD: "draft/read-marker",
  METADATA: "draft/metadata-2",
  REDACT: "draft/message-redaction",
  SETNAME: "setname",
};

const TAG_CAPS: Record<string, string> = {
  "+draft/bot-cmd": "draft/bot-cmds",
  "+draft/bot-cmds-query": "draft/bot-cmds",
  "+draft/bot-tools": "draft/bot-tools",
};

/** Capabilities the server must have ACKed before we may send a raw line. */
export function capsRequiredFor(line: string): string[] {
  const required: string[] = [];
  let rest = line;
  if (line.startsWith("@")) {
    const space = line.indexOf(" ");
    const tags = line.slice(1, space === -1 ? undefined : space);
    rest = space === -1 ? "" : line.slice(space + 1);
    required.push("message-tags");
    for (const tag of tags.split(";")) {
      const cap = TAG_CAPS[tag.split("=", 1)[0]];
      if (cap) required.push(cap);
    }
  }
  const cap = COMMAND_CAPS[rest.split(" ", 1)[0].toUpperCase()];
  if (cap) required.push(cap);
  return required;
}

/** Whether the ISUPPORT CLIENTTAGDENY value denies a client tag, named without its `+`. */
export function isClientTagDenied(
  clientTagDeny: string | undefined,
  name: string,
): boolean {
  const entries = clientTagDeny?.split(",") ?? [];
  if (entries.includes(`-${name}`)) return false;
  return entries.includes("*") || entries.includes(name);
}

/** The line without the client tags the server denies, or null for a TAGMSG left with no tags. */
export function withoutDeniedClientTags(
  line: string,
  clientTagDeny: string | undefined,
): string | null {
  const space = line.indexOf(" ");
  if (!clientTagDeny || !line.startsWith("@") || space === -1) return line;
  const rest = line.slice(space + 1);
  const kept = line
    .slice(1, space)
    .split(";")
    .filter(
      (tag) =>
        !tag.startsWith("+") ||
        !isClientTagDenied(clientTagDeny, tag.slice(1).split("=", 1)[0]),
    );
  if (kept.length) return `@${kept.join(";")} ${rest}`;
  return rest.split(" ", 1)[0].toUpperCase() === "TAGMSG" ? null : rest;
}
