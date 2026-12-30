import { t } from "@lingui/core/macro";
import type { Grant, PluginManifest } from "../../../packages/plugin-sdk";

export type Risk = "high" | "medium" | "low";

const RISKS: Record<Grant, Risk> = {
  "send:moderation": "high",
  "read:private": "high",
  "send:message": "medium",
  "read:channel": "medium",
  "read:events": "low",
  "ui:menus": "low",
  "ui:commands": "low",
  "ui:page": "low",
  "ui:lines": "low",
};

export const ALL_GRANTS = Object.keys(RISKS) as Grant[];

export const grantable = ({
  permissions,
  optional = [],
}: PluginManifest): Grant[] => [...permissions, ...optional];

export const riskOf = (grant: Grant): Risk => RISKS[grant];

export const byRisk = (a: Grant, b: Grant): number =>
  ALL_GRANTS.indexOf(a) - ALL_GRANTS.indexOf(b);

export function describeGrant(grant: Grant): string {
  switch (grant) {
    case "send:moderation":
      return t`Kick, ban, warn and change modes as you`;
    case "read:private":
      return t`Read private messages you receive`;
    case "send:message":
      return t`Send messages, join and leave channels as you`;
    case "read:channel":
      return t`Read messages in your channels`;
    case "read:events":
      return t`See your networks, channels, members and what they do`;
    case "ui:menus":
      return t`Add items to the member menu`;
    case "ui:commands":
      return t`Add slash commands`;
    case "ui:page":
      return t`Add its own page`;
    case "ui:lines":
      return t`Show its own lines in your chats`;
  }
}

// Whatever a plugin reads, it can post to anyone on IRC once it can also send.
export function canPassOnMessages(grants: readonly Grant[]): boolean {
  return (
    (grants.includes("send:message") || grants.includes("send:moderation")) &&
    (grants.includes("read:channel") || grants.includes("read:private"))
  );
}
