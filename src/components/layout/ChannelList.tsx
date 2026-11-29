import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import type * as React from "react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  FaArrowDown,
  FaArrowsAltV,
  FaArrowUp,
  FaChevronDown,
  FaChevronRight,
  FaCommentDots,
  FaCrown,
  FaGripVertical,
  FaInfoCircle,
  FaPen,
  FaPlug,
  FaRedo,
  FaThumbtack,
  FaTrash,
} from "react-icons/fa";
import { GiGlassShot } from "react-icons/gi";
import { useShallow } from "zustand/react/shallow";
import { useChannelMru } from "../../hooks/useChannelTabSwitching";
import { useDragReorder } from "../../hooks/useDragReorder";
import { useIsTouchInput } from "../../hooks/useIsTouchInput";
import { useJoinAndSelectChannel } from "../../hooks/useJoinAndSelectChannel";
import {
  arrangeChannels,
  type ChannelListEntry,
  flattenChannelGroups,
  isLiveChannel,
  moveDropIntoFolder,
  readDroppedLayout,
  summarizeFolders,
} from "../../lib/channelFolders";
import ircClient from "../../lib/ircClient";
import { getChannelAvatarUrl, serverFilehosts } from "../../lib/ircUtils";
import { canShowAvatarUrl, mediaLevelToSettings } from "../../lib/mediaUtils";
import { isTauriDesktop, isTauriMobile } from "../../lib/platformUtils";
import { getLiveVoiceCalls, subscribeLiveVoiceCalls } from "../../lib/voice";
import useStore, { type AppState } from "../../store";
import { useChannelFolders } from "../../store/channelFolders";
import type { ChannelFolder } from "../../store/types";
import type { Channel, User } from "../../types";
import InviteUserModal from "../ui/InviteUserModal";
import Menu from "../ui/Menu";
import AddChannelRow from "./AddChannelRow";
import ChannelContextMenu from "./ChannelContextMenu";
import ChannelFolderHeader from "./ChannelFolderHeader";
import ChannelRow, { type DragRowProps } from "./ChannelRow";
import ConnectionStrip from "./ConnectionStrip";
import NetworkMenu from "./NetworkMenu";
import NickClaimStrip from "./NickClaimStrip";
import PrivateChatRow from "./PrivateChatRow";
import StartPrivateChatRow from "./StartPrivateChatRow";
import UserPanel, { type PresenceStatus } from "./UserPanel";

// The store keeps one currentUser for whichever server updated it last, so we
// use it only when it carries our nick on the selected server.
export function panelUser(
  state: AppState,
  serverId: string,
  ircCurrentUser: User,
): User {
  if (state.currentUser?.username === ircCurrentUser.username)
    return state.currentUser;
  const server = state.servers.find((s) => s.id === serverId);
  for (const channel of server?.channels ?? []) {
    const user = channel.users.find(
      (u) => u.username === ircCurrentUser.username,
    );
    if (user) return user;
  }
  return ircCurrentUser;
}

export const ChannelList: React.FC = () => {
  const {
    selectChannel,
    selectPrivateChat,
    leaveChannel,
    deletePrivateChat,
    pinPrivateChat,
    unpinPrivateChat,
    reorderPrivateChats,
    openPage,
    setMobileViewActiveColumn,
    reorderChannels,
    openProfile,
    setHomeView,
  } = useStore(
    useShallow((state) => ({
      selectChannel: state.selectChannel,
      selectPrivateChat: state.selectPrivateChat,
      leaveChannel: state.leaveChannel,
      deletePrivateChat: state.deletePrivateChat,
      pinPrivateChat: state.pinPrivateChat,
      unpinPrivateChat: state.unpinPrivateChat,
      reorderPrivateChats: state.reorderPrivateChats,
      openPage: state.openPage,
      setMobileViewActiveColumn: state.setMobileViewActiveColumn,
      reorderChannels: state.reorderChannels,
      openProfile: state.openProfile,
      setHomeView: state.setHomeView,
    })),
  );

  const joinAndSelectChannel = useJoinAndSelectChannel();

  const selectedServerId = useStore((state) => state.ui.selectedServerId);
  const homeView = useStore((state) => state.ui.homeView);
  const selectedChannelId = useStore((state) => {
    if (!state.ui.selectedServerId) return null;
    return (
      state.ui.perServerSelections[state.ui.selectedServerId]
        ?.selectedChannelId || null
    );
  });
  const selectedPrivateChatId = useStore((state) => {
    if (!state.ui.selectedServerId) return null;
    return (
      state.ui.perServerSelections[state.ui.selectedServerId]
        ?.selectedPrivateChatId || null
    );
  });

  const mediaSettings = mediaLevelToSettings(
    useStore((state) => state.globalSettings.mediaVisibilityLevel),
  );

  // useShallow: selector returns a merged object literal on every call; shallow comparison
  // prevents the useSyncExternalStore "getSnapshot should be cached" infinite-loop.
  const currentUser = useStore(
    useShallow((state) => {
      if (!selectedServerId) return null;
      const ircCurrentUser = ircClient.getCurrentUser(selectedServerId);
      return ircCurrentUser
        ? panelUser(state, selectedServerId, ircCurrentUser)
        : null;
    }),
  );

  const servers = useStore((state) => state.servers);

  // Voice/stream channels rely on the obsidianirc/voice CAP and the
  // server-side SFU bridge; hide both sections on networks that didn't
  // negotiate it (vanilla IRCds, including those that happen to allow
  // `^` or `$` in CHANTYPES for unrelated reasons).
  const voiceCapEnabled = useStore((state) => {
    if (!state.ui.selectedServerId) return false;
    const srv = state.servers.find((s) => s.id === state.ui.selectedServerId);
    return !!srv?.capabilities?.includes("obsidianirc/voice");
  });

  const [isPrivateChatsOpen, setIsPrivateChatsOpen] = useState(true);
  const [openMenu, setOpenMenu] = useState<
    | { kind: "channel"; channel: Channel; anchor: HTMLElement }
    | { kind: "folder"; folderId: string; anchor: HTMLElement }
    | { kind: "network"; anchor: HTMLElement }
    | { kind: "pm"; privateChatId: string; anchor: HTMLElement }
    | null
  >(null);
  const channelMenu = openMenu?.kind === "channel" ? openMenu : null;
  const folderMenu = openMenu?.kind === "folder" ? openMenu : null;
  const networkMenuAnchor =
    openMenu?.kind === "network" ? openMenu.anchor : null;
  const closeMenu = () => setOpenMenu(null);
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [isReordering, setIsReordering] = useState(false);
  const [inviteChannel, setInviteChannel] = useState<string | null>(null);
  const [clickedPM, setClickedPM] = useState<string | null>(null);
  const lastSelectedPM = useRef<string | null>(null);

  const selectedServer = servers.find(
    (server) => server.id === selectedServerId,
  );

  const upstreamSubtitle = useStore((state) => {
    if (!selectedServer) return undefined;
    if (selectedServer.bouncerServerId && selectedServer.bouncerNetid) {
      const net =
        state.bouncers[selectedServer.bouncerServerId]?.networks[
          selectedServer.bouncerNetid
        ];
      return net?.attributes.host || undefined;
    }
    if (selectedServer.isBouncerControl) return selectedServer.host;
    return undefined;
  });

  // Get user status based on server connection and away status
  const userStatus = useMemo((): PresenceStatus => {
    if (!selectedServer?.isConnected) {
      return "offline";
    }
    if (selectedServer.isAway) {
      return "away";
    }
    return "online";
  }, [selectedServer]);

  // Check if current user is an IRC operator
  // Check both the computed currentUser and the store's currentUser for IRC operator status
  const storeCurrentUser = useStore((state) => state.currentUser);
  const isIrcOp = currentUser?.isIrcOp || storeCurrentUser?.isIrcOp || false;

  // Get channel order from store
  const channelOrder = useStore((state) => state.channelOrder);

  const prevChannelIdRaw = useChannelMru((state) => state.prevItemId);

  const folders = useChannelFolders((state) =>
    selectedServerId ? state.folders[selectedServerId] : undefined,
  );

  const channelEntries = useMemo(() => {
    if (!selectedServer || !selectedServerId) return [];
    const seen = new Set<string>();
    const channels = selectedServer.channels.filter((c) => {
      if (c.isPrivate || seen.has(c.id)) return false;
      seen.add(c.id);
      return true;
    });
    return flattenChannelGroups(
      arrangeChannels(channels, channelOrder[selectedServerId], folders ?? []),
    );
  }, [selectedServer, selectedServerId, channelOrder, folders]);

  const liveCalls = useSyncExternalStore(
    subscribeLiveVoiceCalls,
    getLiveVoiceCalls,
  );
  const isInCall = (channelName: string) =>
    liveCalls.some(
      (call) =>
        call.serverId === selectedServerId &&
        call.channel.toLowerCase() === channelName.toLowerCase(),
    );

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset PM click tracking when selection changes
  useEffect(() => {
    setClickedPM(null);
    lastSelectedPM.current = null;
  }, [selectedPrivateChatId]);

  // Sort private chats by order (pinned first, then by order number)
  const sortedPrivateChats = useMemo(() => {
    if (!selectedServer) return [];

    // Deduplicate by lowercase username
    const seen = new Map<string, (typeof selectedServer.privateChats)[0]>();
    for (const pc of selectedServer.privateChats || []) {
      const key = pc.username.toLowerCase();
      const existing = seen.get(key);
      if (
        !existing ||
        (pc.lastActivity?.getTime() ?? 0) >
          (existing.lastActivity?.getTime() ?? 0)
      ) {
        seen.set(key, pc);
      }
    }
    const privateChats = Array.from(seen.values());

    return [...privateChats].sort(
      (a, b) =>
        (a.order ?? Number.POSITIVE_INFINITY) -
        (b.order ?? Number.POSITIVE_INFINITY),
    );
  }, [selectedServer]);

  const isTouch = useIsTouchInput();
  const serverAlertCount = useStore((s) =>
    selectedServerId ? (s.serverAlerts[selectedServerId] ?? 0) : 0,
  );
  const hasUnreadServerNotices = useStore(
    (s) => !!selectedServerId && !!s.unreadServerNotices[selectedServerId],
  );

  const applyChannelDrop = (
    ids: string[],
    draggedId: string,
    targetId: string,
  ) => {
    if (!selectedServerId) return;
    const byId = new Map(channelEntries.map((e) => [e.id, e]));
    const dropped = moveDropIntoFolder(ids, draggedId, targetId).flatMap(
      (id) => byId.get(id) ?? [],
    );
    const layout = readDroppedLayout(dropped, folders ?? []);
    reorderChannels(
      selectedServerId,
      dropped.flatMap((e) => (e.type === "channel" ? [e.id] : [])),
    );
    useChannelFolders.getState().setFolders(selectedServerId, layout.folders);
  };

  const channelDrag = useDragReorder({
    items: channelEntries,
    getItemId: (e) => e.id,
    onReorder: applyChannelDrop,
    disabled: isTouch && !isReordering,
    touchDelay: isReordering ? 0 : undefined,
  });

  // Folder headers only receive drops; dragging one would split it from its channels.
  const dropTargetProps = (id: string): DragRowProps => {
    const {
      onPointerDown: _,
      className,
      ...props
    } = channelDrag.getItemProps(id);
    const isTargeted = className.includes("is-drop-target");
    return {
      ...props,
      className: isTargeted ? "rounded bg-discord-primary/30 text-white" : "",
    };
  };

  const rowDragProps = (
    drag: typeof channelDrag,
    id: string,
  ): DragRowProps | undefined => {
    if (isTouch && !isReordering) return undefined;
    const props = {
      ...drag.getItemProps(id),
      onPointerMove: drag.handlePointerMove,
      onPointerUp: drag.handlePointerUp,
    };
    if (!isReordering) return props;
    const { onPointerDown: _, ...handleOnly } = props;
    return handleOnly;
  };

  const dragHandle = (drag: typeof channelDrag, id: string) =>
    isReordering ? (
      <button
        type="button"
        className="mr-2 -ml-1 w-8 h-10 flex-shrink-0 flex items-center justify-center text-discord-text-muted touch-none"
        aria-label={t`Drag to move`}
        onPointerDown={(e) => drag.handlePointerDown(e, id)}
        onPointerMove={drag.handlePointerMove}
        onPointerUp={drag.handlePointerUp}
        onClick={(e) => e.stopPropagation()}
      >
        <FaGripVertical />
      </button>
    ) : undefined;

  const pmDrag = useDragReorder({
    items: sortedPrivateChats,
    getItemId: (pm) => pm.id,
    onReorder: (ids) =>
      selectedServerId && reorderPrivateChats(selectedServerId, ids),
    disabled: isTouch && !isReordering,
    touchDelay: isReordering ? 0 : undefined,
  });

  const createFolderAndRename = () => {
    if (!selectedServerId) return;
    setRenamingFolderId(
      useChannelFolders
        .getState()
        .createFolder(selectedServerId, t`new folder`),
    );
  };

  // Only show on Tauri desktop (macOS/Windows/Linux) — not on browser, iOS, or Android
  const prevItemId = isTauriDesktop() ? prevChannelIdRaw : null;
  // Touch :hover fires on tap and shows a misleading blue flash on native mobile
  const nativeMobile = isTauriMobile();
  const hoverPrimary = nativeMobile
    ? ""
    : "hover:bg-discord-primary/70 hover:text-white";
  const hoverSubtle = nativeMobile
    ? ""
    : "hover:bg-discord-dark-100 hover:text-discord-channels-active";

  const folderSummaries = summarizeFolders(channelEntries, (channel) => {
    const url = getChannelAvatarUrl(channel.metadata, 16);
    return canShowAvatarUrl(url, serverFilehosts(selectedServer), mediaSettings)
      ? url
      : undefined;
  });

  const renderChannelEntries = () => {
    let folder: ChannelFolder | null = null;
    let hasLiveAbove = false;
    return channelEntries.map((entry: ChannelListEntry<Channel>) => {
      if (entry.type === "folder") {
        folder = entry.folder;
        hasLiveAbove = false;
        const folderId = entry.folder.id;
        return (
          <ChannelFolderHeader
            key={entry.id}
            folder={entry.folder}
            summary={folderSummaries.get(folderId)}
            isRenaming={renamingFolderId === folderId}
            drop={dropTargetProps(entry.id)}
            onToggle={() =>
              selectedServerId &&
              useChannelFolders
                .getState()
                .toggleFolderCollapsed(selectedServerId, folderId)
            }
            onOpenMenu={(anchor) =>
              setOpenMenu({ kind: "folder", folderId, anchor })
            }
            onRename={(name) =>
              selectedServerId &&
              useChannelFolders
                .getState()
                .renameFolder(selectedServerId, folderId, name)
            }
            onRenameEnd={() => setRenamingFolderId(null)}
          />
        );
      }
      const channel = entry.channel;
      const isLive = isLiveChannel(channel.name);
      if (isLive && !voiceCapEnabled) return null;
      if (
        folder?.collapsed &&
        !isReordering &&
        channelMenu?.channel.id !== channel.id &&
        channel.id !== selectedChannelId
      )
        return null;
      const isFirstLiveRow = isLive && !hasLiveAbove;
      if (isLive) hasLiveAbove = true;
      return (
        <div
          key={entry.id}
          className={`${folder ? "ml-[9px] pl-2 border-l border-discord-dark-500/60" : ""} ${
            isFirstLiveRow ? "pt-2" : ""
          }`}
        >
          <ChannelRow
            channel={channel}
            serverId={selectedServerId ?? ""}
            isSelected={selectedChannelId === channel.id}
            isPrevious={prevItemId === channel.id}
            isInCall={isInCall(channel.name)}
            isTouch={isTouch}
            hoverClass={hoverPrimary}
            drag={rowDragProps(channelDrag, entry.id)}
            leading={dragHandle(channelDrag, entry.id)}
            onSelect={() =>
              !isReordering && selectChannel(channel.id, { navigate: true })
            }
            onOpenMenu={(anchor) =>
              !isReordering && setOpenMenu({ kind: "channel", channel, anchor })
            }
          />
        </div>
      );
    });
  };

  const menuFolderIndex = (folders ?? []).findIndex(
    (f) => f.id === folderMenu?.folderId,
  );

  const togglePin = (privateChat: { id: string; isPinned?: boolean }) => {
    if (!selectedServerId) return;
    if (privateChat.isPinned)
      unpinPrivateChat(selectedServerId, privateChat.id);
    else pinPrivateChat(selectedServerId, privateChat.id);
  };
  const menuPrivateChat =
    openMenu?.kind === "pm"
      ? sortedPrivateChats.find((pc) => pc.id === openMenu.privateChatId)
      : undefined;

  return (
    <div className="h-full flex flex-col text-discord-channels-default [container-type:inline-size]">
      {/* Server header */}
      <h1 className="h-12 shadow-md flex border-b border-discord-dark-400">
        <button
          type="button"
          disabled={!selectedServer}
          aria-haspopup="menu"
          aria-expanded={!!networkMenuAnchor}
          title={selectedServer ? t`Open network options` : undefined}
          onClick={(e) =>
            setOpenMenu(
              networkMenuAnchor
                ? null
                : { kind: "network", anchor: e.currentTarget },
            )
          }
          className={`flex-1 min-w-0 pl-4 pr-3 flex items-center gap-2 text-left transition-colors enabled:hover:bg-discord-dark-500/30 ${
            networkMenuAnchor ? "bg-discord-dark-500/30" : ""
          }`}
        >
          <span className="flex flex-col min-w-0 flex-1">
            <span className="font-bold text-white truncate">
              {selectedServer?.networkName || selectedServer?.name || "Home"}
            </span>
            {(upstreamSubtitle ||
              (selectedServer?.networkName &&
                selectedServer.name !== selectedServer.networkName)) && (
              <span className="text-xs text-discord-channels-default truncate flex items-center gap-1">
                <span className="truncate">
                  {upstreamSubtitle || selectedServer?.name}
                </span>
                {(selectedServer?.isBouncerControl ||
                  !!selectedServer?.bouncerNetid) && (
                  <span
                    className="inline-flex items-center gap-0.5 bg-discord-dark-300 border border-discord-dark-500 rounded-full px-1 py-0.5 flex-shrink-0"
                    title={
                      selectedServer?.isBouncerControl
                        ? t`soju bouncer (control)`
                        : t`Network bound through soju bouncer`
                    }
                  >
                    <GiGlassShot className="text-amber-300 text-[10px]" />
                    {selectedServer?.isBouncerControl ? (
                      <FaCrown className="text-yellow-400 text-[8px]" />
                    ) : (
                      <FaPlug className="text-sky-300 text-[8px]" />
                    )}
                  </span>
                )}
              </span>
            )}
          </span>
          {(selectedServer?.connectionState === "connecting" ||
            selectedServer?.connectionState === "reconnecting") && (
            <span
              role="status"
              title={t`Connecting`}
              aria-label={t`Connecting`}
              className="flex-shrink-0"
            >
              <FaRedo className="text-[10px] text-discord-text-muted animate-spin" />
            </span>
          )}
          {selectedServer && (
            <FaChevronDown
              className={`flex-shrink-0 text-xs text-discord-text-normal transition-transform ${
                networkMenuAnchor ? "rotate-180" : ""
              }`}
            />
          )}
        </button>
      </h1>
      {/* Channel list */}
      <div className="flex-grow overflow-y-auto overflow-x-hidden px-2 pt-4 max-w-full">
        {/* Home/Direct Messages view */}
        {!selectedServer && (
          <div className="px-2">
            <div className="text-discord-channels-default font-medium mb-1 text-xs">
              <Trans>HOME</Trans>
            </div>
            {(
              [
                [undefined, <Trans key="discover">Discover</Trans>],
                ["plugins", <Trans key="plugins">Plugins</Trans>],
              ] as const
            ).map(([view, label]) => (
              <button
                type="button"
                key={view ?? "discover"}
                className={`
                  w-full text-left px-2 py-1 mb-1 rounded flex items-center gap-2 cursor-pointer
                  ${homeView === view ? "bg-discord-dark-400 text-white" : hoverSubtle}
                `}
                onClick={() => {
                  setHomeView(view);
                  selectChannel(null, { navigate: true });
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {/* Server Channels */}
        {selectedServer && (
          <>
            <ConnectionStrip server={selectedServer} />
            <NickClaimStrip server={selectedServer} />
            {isReordering ? (
              <div className="flex items-center gap-2 mb-2 px-1">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-white">
                    <Trans>Reorder list</Trans>
                  </div>
                  <div className="text-xs">
                    <Trans>
                      Drag a handle to move a channel or chat, or a channel into
                      a folder
                    </Trans>
                  </div>
                </div>
                <button
                  type="button"
                  className="px-3 h-9 rounded-md bg-discord-primary text-white text-sm font-semibold"
                  onClick={() => setIsReordering(false)}
                >
                  <Trans>Done</Trans>
                </button>
              </div>
            ) : (
              <AddChannelRow
                canAddLive={voiceCapEnabled}
                onAdd={(name) =>
                  selectedServerId &&
                  joinAndSelectChannel(selectedServerId, name)
                }
              />
            )}

            {renderChannelEntries()}

            {/* Private Messages */}
            <div className="mt-4 pt-1 mb-2 border-t border-discord-dark-500/50">
              <div className="flex items-center mt-2 mb-1 pl-1">
                <button
                  type="button"
                  aria-expanded={isPrivateChatsOpen}
                  onClick={() => setIsPrivateChatsOpen(!isPrivateChatsOpen)}
                  className={`flex items-center gap-1.5 flex-1 min-w-0 ${isTouch ? "h-10" : "h-6"} text-left text-xs font-semibold whitespace-nowrap hover:text-discord-text-normal`}
                >
                  <span className="truncate">
                    <Trans>Private messages</Trans>
                  </span>
                  <FaChevronRight
                    className={`text-[9px] opacity-70 transition-transform ${
                      isPrivateChatsOpen ? "rotate-90" : ""
                    }`}
                  />
                </button>
              </div>

              {isPrivateChatsOpen && (
                <div>
                  {selectedServerId && (
                    <StartPrivateChatRow serverId={selectedServerId} />
                  )}
                  {sortedPrivateChats.map((privateChat) => (
                    <PrivateChatRow
                      key={privateChat.id}
                      privateChat={privateChat}
                      server={selectedServer}
                      mediaSettings={mediaSettings}
                      isSelected={selectedPrivateChatId === privateChat.id}
                      isPrevious={
                        prevItemId === privateChat.id &&
                        selectedPrivateChatId !== privateChat.id
                      }
                      isTouch={isTouch}
                      hoverClass={hoverPrimary}
                      drag={rowDragProps(pmDrag, privateChat.id)}
                      leading={dragHandle(pmDrag, privateChat.id)}
                      onSelect={() => {
                        if (isReordering) return;
                        if (lastSelectedPM.current === privateChat.id) return;
                        lastSelectedPM.current = privateChat.id;
                        selectPrivateChat(privateChat.id, { navigate: true });
                      }}
                      onOpenMenu={(anchor) =>
                        !isReordering &&
                        setOpenMenu({
                          kind: "pm",
                          privateChatId: privateChat.id,
                          anchor,
                        })
                      }
                    />
                  ))}
                </div>
              )}
            </div>

            <div className="pt-3 mb-2 border-t border-discord-dark-500/50">
              <div
                className={`
                  px-2 min-h-10 rounded-md flex items-center gap-2 cursor-pointer shadow-sm
                  transition-all duration-200 ease-in-out
                  ${selectedChannelId === "server-notices" ? "bg-black text-white" : `bg-discord-dark-400/50 ${hoverPrimary}`}
                `}
                onClick={() =>
                  selectChannel("server-notices", { navigate: true })
                }
              >
                <span className="w-6 flex justify-center flex-shrink-0">
                  <FaCommentDots className="text-lg" />
                </span>
                <span className="truncate font-medium flex-1">
                  <Trans>Server Notices</Trans>
                </span>
                {serverAlertCount > 0 ? (
                  <span
                    className="min-w-5 h-5 px-1.5 rounded-full bg-discord-red text-white text-xs font-semibold flex items-center justify-center"
                    title={t`Open Server Notices to see what went wrong`}
                  >
                    {serverAlertCount}
                  </span>
                ) : (
                  hasUnreadServerNotices &&
                  selectedChannelId !== "server-notices" && (
                    <span className="w-2 h-2 bg-blue-500 rounded-full flex-shrink-0" />
                  )
                )}
              </div>
            </div>
          </>
        )}
      </div>
      <UserPanel
        serverId={selectedServerId}
        username={currentUser?.username || "User"}
        avatarUrl={
          canShowAvatarUrl(
            currentUser?.metadata?.avatar?.value,
            serverFilehosts(selectedServer),
            mediaSettings,
          )
            ? currentUser?.metadata?.avatar?.value
            : undefined
        }
        status={userStatus}
        awayMessage={selectedServer?.awayMessage}
        displayName={currentUser?.metadata?.["display-name"]?.value}
        customStatus={currentUser?.metadata?.status?.value}
        pronouns={currentUser?.metadata?.pronouns?.value}
        networkName={selectedServer?.networkName ?? selectedServer?.name}
        isIrcOp={isIrcOp}
        onOpenSettings={() => openPage({ kind: "settings" })}
      />
      {selectedServerId && (
        <>
          <Menu
            isOpen={!!menuPrivateChat}
            anchorElement={openMenu?.kind === "pm" ? openMenu.anchor : null}
            onClose={closeMenu}
            placement="side"
            menuItems={
              menuPrivateChat
                ? [
                    {
                      id: "pin",
                      label: menuPrivateChat.isPinned
                        ? t`Unpin conversation`
                        : t`Pin conversation`,
                      icon: <FaThumbtack />,
                      onClick: () => togglePin(menuPrivateChat),
                    },
                    {
                      id: "profile",
                      label: t`See profile`,
                      icon: <FaInfoCircle />,
                      onClick: () =>
                        openProfile(selectedServerId, menuPrivateChat.username),
                    },
                    {
                      id: "reorder",
                      label: t`Reorder list`,
                      icon: <FaArrowsAltV />,
                      show: isTouch,
                      onClick: () => setIsReordering(true),
                    },
                    {
                      id: "delete",
                      label: t`Close conversation`,
                      icon: <FaTrash />,
                      divider: true,
                      danger: true,
                      show: !menuPrivateChat.isPinned,
                      onClick: () =>
                        deletePrivateChat(selectedServerId, menuPrivateChat.id),
                    },
                  ]
                : []
            }
          />
          <NetworkMenu
            serverId={selectedServerId}
            anchor={networkMenuAnchor}
            isTouch={isTouch}
            onClose={closeMenu}
            onNewFolder={createFolderAndRename}
            onReorder={() => setIsReordering(true)}
          />
          {channelMenu && (
            <ChannelContextMenu
              serverId={selectedServerId}
              channel={channelMenu.channel}
              anchor={channelMenu.anchor}
              onClose={closeMenu}
              onInvite={() => setInviteChannel(channelMenu.channel.name)}
              onOpenSettings={() =>
                openPage({
                  kind: "channelSettings",
                  serverId: selectedServerId,
                  channelName: channelMenu.channel.name,
                })
              }
              onNewFolder={setRenamingFolderId}
              onReorder={isTouch ? () => setIsReordering(true) : undefined}
            />
          )}
          <Menu
            isOpen={!!folderMenu}
            anchorElement={folderMenu?.anchor ?? null}
            onClose={closeMenu}
            menuItems={
              folderMenu
                ? [
                    {
                      id: "rename",
                      label: t`Rename folder`,
                      icon: <FaPen />,
                      show: true,
                      onClick: () => setRenamingFolderId(folderMenu.folderId),
                    },
                    {
                      id: "up",
                      label: t`Move folder up`,
                      icon: <FaArrowUp />,
                      show: menuFolderIndex > 0,
                      onClick: () =>
                        useChannelFolders
                          .getState()
                          .moveFolder(
                            selectedServerId,
                            folderMenu.folderId,
                            -1,
                          ),
                    },
                    {
                      id: "down",
                      label: t`Move folder down`,
                      icon: <FaArrowDown />,
                      show: menuFolderIndex < (folders?.length ?? 0) - 1,
                      onClick: () =>
                        useChannelFolders
                          .getState()
                          .moveFolder(selectedServerId, folderMenu.folderId, 1),
                    },
                    {
                      id: "delete",
                      label: t`Delete folder`,
                      icon: <FaTrash />,
                      show: true,
                      divider: true,
                      danger: true,
                      onClick: () =>
                        useChannelFolders
                          .getState()
                          .deleteFolder(selectedServerId, folderMenu.folderId),
                    },
                  ]
                : []
            }
          />
          {inviteChannel && (
            <InviteUserModal
              isOpen
              onClose={() => setInviteChannel(null)}
              serverId={selectedServerId}
              channelName={inviteChannel}
            />
          )}
        </>
      )}
    </div>
  );
};

export default ChannelList;
