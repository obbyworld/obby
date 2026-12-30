import type React from "react";
import { useIsTouchInput } from "../../../hooks/useIsTouchInput";

/** A link to GitHub, which ExternalLinkGuard opens after its warning. */
export const PluginLink: React.FC<{
  href: string;
  children: React.ReactNode;
}> = ({ href, children }) => (
  <a
    href={href}
    className={`external-link-security inline-flex items-center text-xs text-discord-text-link hover:underline break-all ${
      useIsTouchInput() ? "min-h-11" : ""
    }`}
  >
    {children}
  </a>
);
