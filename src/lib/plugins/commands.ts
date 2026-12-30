import { useMemo } from "react";
import type { CommandContext } from "../../../packages/plugin-sdk";
import type { WireCommand } from "./protocol";
import { runPluginAction } from "./runner";
import { type PluginState, surfacesOf, usePlugins } from "./state";

export interface PluginCommand extends WireCommand {
  pluginKey: string;
  pluginName: string;
}

function commandsOf({
  installed,
  runs,
}: Pick<PluginState, "installed" | "runs">): PluginCommand[] {
  return installed.flatMap((plugin) =>
    surfacesOf(plugin, runs).commands.map((command) => ({
      ...command,
      pluginKey: plugin.key,
      pluginName: plugin.manifest.name,
    })),
  );
}

export function usePluginCommands(): PluginCommand[] {
  const installed = usePlugins((state) => state.installed);
  const runs = usePlugins((state) => state.runs);
  return useMemo(() => commandsOf({ installed, runs }), [installed, runs]);
}

export function tryPluginCommand(
  name: string,
  context: CommandContext,
): boolean {
  const command = commandsOf(usePlugins.getState()).find(
    (candidate) => candidate.name === name.toLowerCase(),
  );
  if (!command) return false;
  runPluginAction(command.pluginKey, command.run, context);
  return true;
}
