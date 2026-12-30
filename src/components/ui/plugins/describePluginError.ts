import { t } from "@lingui/core/macro";
import { RepoError } from "../../../lib/plugins/github";

function describeRepoError({ code, detail }: RepoError): string {
  switch (code) {
    case "invalid-url":
      return t`Enter a GitHub address, such as github.com/name/repo`;
    case "not-found":
      return t`Check the address, that repo has no Obby plugin`;
    case "rate-limited":
      return t`Try again in an hour, GitHub is limiting requests`;
    case "unavailable":
      return t`Check your connection and try again, GitHub did not answer`;
    case "newer-sdk":
      return t`Update Obby to use this plugin`;
    case "invalid-json":
      return t`Ask the author to fix ${detail}, it is not valid JSON`;
    case "invalid-index":
      return t`Ask the author to fix the plugin list in obby-plugins.json`;
    case "invalid-manifest":
      return t`Ask the author to fix "${detail}" in obby-plugin.json`;
    case "script-too-large":
      return t`Ask the author for a smaller plugin, this one is over 2 MB`;
  }
}

/** GitHub refused us, or the browser could not save the plugin. */
export type InstallError = RepoError | DOMException;

export const isInstallError = (error: unknown): error is InstallError =>
  error instanceof RepoError || error instanceof DOMException;

export const describePluginError = (error: InstallError): string =>
  error instanceof RepoError
    ? describeRepoError(error)
    : t`Check your free disk space and try again, Obby could not save this plugin`;
