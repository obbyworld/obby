import type { MemberContext, MenuPoint } from "../../packages/plugin-sdk";
import type { MenuItem } from "../components/ui/Menu";
import { runPluginAction } from "../lib/plugins/runner";
import { surfacesOf, usePlugins } from "../lib/plugins/state";

/** Adds what plugins contribute: under an item with a matching id, or at the end. */
export function usePluginMemberMenu(
  items: MenuItem[],
  context: MemberContext,
): MenuItem[] {
  const installed = usePlugins((state) => state.installed);
  const runs = usePlugins((state) => state.runs);

  const itemsAt = (point: MenuPoint): MenuItem[] =>
    installed.flatMap((plugin) =>
      (surfacesOf(plugin, runs).menus[point] ?? []).map(
        ({ label, danger, run }) => ({
          id: `${plugin.key}:${run}`,
          label,
          danger,
          trailing: <span className="row-meta">{plugin.manifest.name}</span>,
          onClick: () => runPluginAction(plugin.key, run, context),
        }),
      ),
    );

  const extend = (item: MenuItem, point: MenuPoint): MenuItem => {
    const [first, ...rest] = itemsAt(point);
    if (!first) return item;
    const builtIn = item.submenu ?? [{ ...item, divider: false }];
    return {
      ...item,
      onClick: undefined,
      submenu: [...builtIn, { ...first, divider: true }, ...rest],
    };
  };

  const extended = items.map((item) => {
    switch (item.id) {
      case "warn":
      case "kick":
      case "ban":
        return extend(item, `member.${item.id}`);
      default:
        return item;
    }
  });
  const [first, ...rest] = itemsAt("member");
  return first ? [...extended, { ...first, divider: true }, ...rest] : extended;
}
