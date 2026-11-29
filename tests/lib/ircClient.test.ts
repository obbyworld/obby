import { beforeEach, describe, expect, test, vi } from "vitest";
import { ConnectionClosedError } from "../../src/lib/irc/IRCClient";
import { IRCClient } from "../../src/lib/ircClient";
import type { Server } from "../../src/types";

// Mock WebSocket class
class MockWebSocket extends EventTarget {
  public readyState: number = WebSocket.CONNECTING;
  public bufferedAmount = 0;
  public extensions = "";
  public protocol = "";
  public binaryType: BinaryType = "blob";
  public url: string;
  public sentMessages: string[] = [];

  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;

  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  constructor(url: string) {
    super();
    this.url = url;
  }

  send(message: string): void {
    this.sentMessages.push(message);
  }

  close(): void {
    this.readyState = WebSocket.CLOSED;
    if (this.onclose) {
      this.onclose(new CloseEvent("close"));
    }
  }

  // Helper methods for testing
  simulateOpen(): void {
    this.readyState = WebSocket.OPEN;
    if (this.onopen) {
      this.onopen(new Event("open"));
    }
  }

  simulateMessage(data: string): void {
    if (this.onmessage) {
      this.onmessage(new MessageEvent("message", { data }));
    }
  }

  simulateError(error: Error): void {
    if (this.onerror) {
      this.onerror(new Event("error"));
    }
  }
}

// vitest 4 rejects `mockReturnValue` on a mock invoked with `new`; a plain
// function that returns a prebuilt instance is the supported replacement.
function returnsSocket(socket: MockWebSocket): () => WebSocket {
  function construct() {
    return socket;
  }
  return construct as unknown as () => WebSocket;
}

// Mock WebSocket globally
const MockWebSocketSpy = vi.fn();
vi.stubGlobal("WebSocket", MockWebSocketSpy);

describe("IRCClient", () => {
  let client: IRCClient;

  beforeEach(() => {
    client = new IRCClient();
    vi.clearAllMocks();
    MockWebSocketSpy.mockClear();
  });

  describe("capabilities of the current connection", () => {
    async function connectSocket(serverId?: string) {
      const socket = new MockWebSocket("wss://irc.example.com:443");
      MockWebSocketSpy.mockImplementation(returnsSocket(socket));
      const pending = client.connect(
        "Test Server",
        "irc.example.com",
        443,
        "testuser",
        undefined,
        undefined,
        undefined,
        serverId,
      );
      socket.simulateOpen();
      const server = await pending;
      socket.simulateMessage(":irc.example.com CAP * LS :draft/metadata-2\r\n");
      return { server, socket };
    }

    const metadataSent = (socket: MockWebSocket) =>
      socket.sentMessages.filter((line) => line.startsWith("METADATA"));

    test("sends METADATA only after the server ACKs draft/metadata-2", async () => {
      const { server, socket } = await connectSocket();
      expect(socket.sentMessages).toContain("CAP REQ :draft/metadata-2");

      client.metadataGet(server.id, "alice", ["avatar"]);
      expect(metadataSent(socket)).toEqual([]);

      socket.simulateMessage(
        ":irc.example.com CAP * ACK :draft/metadata-2\r\n",
      );
      client.metadataGet(server.id, "alice", ["avatar"]);
      expect(metadataSent(socket)).toEqual(["METADATA alice GET avatar"]);
    });

    test("a reconnect forgets the previous connection's ACKs", async () => {
      const first = await connectSocket();
      first.socket.simulateMessage(
        ":irc.example.com CAP * ACK :draft/metadata-2\r\n",
      );
      const second = await connectSocket(first.server.id);

      client.metadataGet(first.server.id, "alice", ["avatar"]);
      expect(metadataSent(second.socket)).toEqual([]);

      second.socket.simulateMessage(
        ":irc.example.com CAP * ACK :draft/metadata-2\r\n",
      );
      client.metadataGet(first.server.id, "alice", ["avatar"]);
      expect(metadataSent(second.socket)).toEqual([
        "METADATA alice GET avatar",
      ]);
    });

    test("CAP DEL withdraws the cap and CAP NEW alone does not restore it", async () => {
      const { server, socket } = await connectSocket();
      socket.simulateMessage(
        ":irc.example.com CAP * ACK :draft/metadata-2\r\n",
      );
      socket.simulateMessage(
        ":irc.example.com CAP * DEL :draft/metadata-2\r\n",
      );
      client.metadataGet(server.id, "alice", ["avatar"]);
      socket.simulateMessage(
        ":irc.example.com CAP * NEW :draft/metadata-2\r\n",
      );
      client.metadataGet(server.id, "alice", ["avatar"]);
      expect(metadataSent(socket)).toEqual([]);
    });

    test("emits the full list on every change", async () => {
      const lists: string[][] = [];
      client.on("CAPABILITIES_CHANGED", ({ capabilities }) =>
        lists.push(capabilities),
      );
      const { server, socket } = await connectSocket();
      socket.simulateMessage(
        ":irc.example.com CAP * ACK :draft/metadata-2 sasl=PLAIN\r\n",
      );
      socket.simulateMessage(":irc.example.com CAP * ACK :setname\r\n");
      socket.simulateMessage(":irc.example.com CAP * DEL :sasl\r\n");
      await connectSocket(server.id);
      expect(lists).toEqual([
        [],
        ["draft/metadata-2", "sasl"],
        ["draft/metadata-2", "sasl", "setname"],
        ["draft/metadata-2", "setname"],
        [],
      ]);
    });

    describe("CLIENTTAGDENY", () => {
      const isupport = (socket: MockWebSocket, tokens: string) =>
        socket.simulateMessage(
          `:irc.example.com 005 testuser ${tokens} :are supported by this server\r\n`,
        );
      const tagged = (socket: MockWebSocket) =>
        socket.sentMessages.filter((line) => line.includes("TAGMSG"));

      async function connectWithTags(serverId?: string) {
        const connection = await connectSocket(serverId);
        connection.socket.simulateMessage(
          ":irc.example.com CAP * ACK :message-tags draft/bot-cmds\r\n",
        );
        return connection;
      }

      test("sends every client tag while the token is absent", async () => {
        const { server, socket } = await connectWithTags();
        client.sendRaw(server.id, "@+draft/bot-cmds-query TAGMSG bot");
        expect(tagged(socket)).toEqual(["@+draft/bot-cmds-query TAGMSG bot"]);
      });

      test("strips denied tags and drops a TAGMSG left with none", async () => {
        const { server, socket } = await connectWithTags();
        isupport(socket, "CLIENTTAGDENY=*,-typing");
        client.sendRaw(server.id, "@+draft/bot-cmds-query TAGMSG bot");
        client.sendRaw(server.id, "@+typing=active;+draft/react=x TAGMSG #a");
        client.sendRaw(server.id, "@+draft/reply=1;label=a PRIVMSG #a :hi");
        expect(tagged(socket)).toEqual(["@+typing=active TAGMSG #a"]);
        expect(socket.sentMessages).toContain("@label=a PRIVMSG #a :hi");
        expect(client.clientTagDenied(server.id, "draft/bot-cmd")).toBe(true);
      });

      test("honours an ISUPPORT update and deletion", async () => {
        const { server, socket } = await connectWithTags();
        isupport(socket, "CLIENTTAGDENY=draft/bot-cmds-query");
        client.sendRaw(server.id, "@+draft/bot-cmds-query TAGMSG bot");
        isupport(socket, "-CLIENTTAGDENY");
        client.sendRaw(server.id, "@+draft/bot-cmds-query TAGMSG bot");
        expect(tagged(socket)).toEqual(["@+draft/bot-cmds-query TAGMSG bot"]);
      });

      test("a reconnect starts with nothing denied", async () => {
        const first = await connectWithTags();
        isupport(first.socket, "CLIENTTAGDENY=*");
        const second = await connectWithTags(first.server.id);
        client.sendRaw(first.server.id, "@+draft/bot-cmds-query TAGMSG bot");
        expect(tagged(second.socket)).toEqual([
          "@+draft/bot-cmds-query TAGMSG bot",
        ]);
      });
    });
  });

  describe("connect", () => {
    test("should connect to IRC server successfully", async () => {
      const mockSocket = new MockWebSocket("ws://irc.example.com:443");
      MockWebSocketSpy.mockImplementation(returnsSocket(mockSocket));

      const connectionPromise = client.connect(
        "Test Server",
        "irc.example.com",
        443,
        "testuser",
      );

      // Simulate successful connection
      mockSocket.simulateOpen();

      const server = await connectionPromise;

      expect(server).toBeDefined();
      expect(server.name).toBe("Test Server");
      expect(server.isConnected).toBe(true);

      // Verify sent messages
      expect(mockSocket.sentMessages).toContain("CAP LS 302");
    });

    test("asks for its nick only once capabilities and SASL are done", async () => {
      const mockSocket = new MockWebSocket("ws://irc.example.com:443");
      MockWebSocketSpy.mockImplementation(returnsSocket(mockSocket));
      const connecting = client.connect(
        "Test Server",
        "irc.example.com",
        443,
        "testuser",
      );
      mockSocket.simulateOpen();
      await connecting;
      expect(mockSocket.sentMessages.some((m) => m.startsWith("NICK"))).toBe(
        false,
      );

      mockSocket.simulateMessage(":irc.example.com CAP * LS :multi-prefix\r\n");
      mockSocket.simulateMessage(
        ":irc.example.com CAP * ACK :multi-prefix\r\n",
      );
      const sent = mockSocket.sentMessages;
      const capEnd = sent.indexOf("CAP END");
      expect(capEnd).toBeGreaterThan(-1);
      expect(sent.slice(capEnd + 1)).toEqual([
        "NICK testuser",
        "USER testuser 0 * :testuser",
      ]);
    });

    test("leaves a drop on a live connection to the reconnect path", async () => {
      const mockSocket = new MockWebSocket("ws://irc.example.com:443");
      MockWebSocketSpy.mockImplementation(returnsSocket(mockSocket));
      const connectionPromise = client.connect(
        "Test Server",
        "irc.example.com",
        443,
        "testuser",
      );
      mockSocket.simulateOpen();
      await connectionPromise;
      const onServerError = vi.fn();
      client.on("serverError", onServerError);

      mockSocket.onerror?.(new Event("error"));

      expect(onServerError).not.toHaveBeenCalled();
    });

    test("keeps reading the new socket after a late error from the dropped one", async () => {
      vi.useFakeTimers();
      const dead = new MockWebSocket("ws://irc.example.com:443");
      const fresh = new MockWebSocket("ws://irc.example.com:443");
      MockWebSocketSpy.mockImplementationOnce(
        returnsSocket(dead),
      ).mockImplementationOnce(returnsSocket(fresh));
      const connect = (serverId?: string) =>
        client.connect(
          "Test Server",
          "irc.example.com",
          443,
          "testuser",
          undefined,
          undefined,
          undefined,
          serverId,
        );
      const first = connect();
      dead.simulateOpen();
      const server = await first;
      dead.onclose?.(new CloseEvent("close"));

      connect(server.id);
      dead.onerror?.(new Event("error"));
      fresh.simulateOpen();
      fresh.simulateMessage(":irc.example.com CAP * LS :multi-prefix\r\n");

      expect(fresh.sentMessages).toContain("CAP REQ :multi-prefix");
      vi.useRealTimers();
    });

    test.skip("should handle connection errors", async () => {
      vi.useFakeTimers();

      const mockSocket = new MockWebSocket("ws://irc.example.com:443");
      MockWebSocketSpy.mockImplementation(returnsSocket(mockSocket));

      const connectionPromise = client.connect(
        "Test Server",
        "irc.example.com",
        443,
        "testuser",
      );

      // Trigger the error synchronously after the promise is set up
      if (mockSocket.onerror) {
        mockSocket.onerror(new Event("error"));
      }

      // Expect the promise to reject
      await expect(connectionPromise).rejects.toThrow(/Failed to connect/);

      vi.useRealTimers();
    });

    test("should return existing server when connecting to same host/port", async () => {
      // First connection
      const mockSocket1 = new MockWebSocket("ws://irc.example.com:443");
      MockWebSocketSpy.mockImplementation(returnsSocket(mockSocket1));

      const firstConnectionPromise = client.connect(
        "Test Server",
        "irc.example.com",
        443,
        "testuser",
      );

      mockSocket1.simulateOpen();
      const firstServer = await firstConnectionPromise;

      expect(firstServer).toBeDefined();
      expect(firstServer.name).toBe("Test Server");
      expect(firstServer.isConnected).toBe(true);
      expect(mockSocket1.sentMessages).toContain("CAP LS 302");
      expect(MockWebSocketSpy).toHaveBeenCalledTimes(1);

      // Second connection to same host/port should return existing server
      const secondConnectionPromise = client.connect(
        "Test Server 2",
        "irc.example.com",
        443,
        "testuser2", // Different nickname
      );

      const secondServer = await secondConnectionPromise;

      // Should return the same server instance
      expect(secondServer).toBe(firstServer);
      expect(secondServer.id).toBe(firstServer.id);

      // Should not have created a new WebSocket
      expect(MockWebSocketSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe("disconnect", () => {
    test("closes a socket that is still opening without sending QUIT", async () => {
      Object.assign(MockWebSocketSpy, { CONNECTING: 0, OPEN: 1, CLOSED: 3 });
      const mockSocket = new MockWebSocket("ws://irc.example.com:443");
      MockWebSocketSpy.mockImplementation(returnsSocket(mockSocket));
      const connecting = client.connect(
        "Test Server",
        "irc.example.com",
        443,
        "testuser",
      );
      const [server] = client.getServers();
      expect(mockSocket.readyState).toBe(WebSocket.CONNECTING);

      client.removeServer(server.id);

      expect(mockSocket.sentMessages).toEqual([]);
      expect(mockSocket.readyState).toBe(WebSocket.CLOSED);
      expect(client.getServers()).toHaveLength(0);
      await expect(connecting).rejects.toBeInstanceOf(ConnectionClosedError);
    });
  });

  describe("message handling", () => {
    test("should handle PRIVMSG correctly", async () => {
      const mockSocket = new MockWebSocket("ws://irc.example.com:443");
      MockWebSocketSpy.mockImplementation(returnsSocket(mockSocket));

      const connectionPromise = client.connect(
        "Test Server",
        "irc.example.com",
        443,
        "testuser",
      );

      mockSocket.simulateOpen();
      const server = await connectionPromise;

      // Set up event listener
      let receivedMessage: unknown;
      const messagePromise = new Promise<void>((resolve) => {
        client.on("CHANMSG", (msg) => {
          receivedMessage = msg;
          resolve();
        });
      });

      // Simulate receiving a PRIVMSG
      mockSocket.simulateMessage(
        "@time=2023-01-01T12:00:00.000Z :nick!user@host PRIVMSG #channel :Hello, world!\r\n",
      );

      await messagePromise;

      expect(receivedMessage).toEqual({
        serverId: server.id,
        mtags: expect.any(Object),
        sender: "nick",
        channelName: "#channel",
        message: "Hello, world!",
        timestamp: expect.any(Date),
      });
    });

    test("should parse MODE messages", async () => {
      const mockSocket = new MockWebSocket("ws://irc.example.com:443");
      MockWebSocketSpy.mockImplementation(returnsSocket(mockSocket));

      const connectionPromise = client.connect(
        "Test Server",
        "irc.example.com",
        443,
        "testuser",
      );

      mockSocket.simulateOpen();
      const server = await connectionPromise;

      // Set up event listener for MODE
      let receivedMode: unknown;
      const modePromise = new Promise<void>((resolve) => {
        client.on("MODE", (mode) => {
          receivedMode = mode;
          resolve();
        });
      });

      // Simulate receiving a MODE message for channel
      mockSocket.simulateMessage(
        ":ircuser!user@host MODE #testchannel +o nickname\r\n",
      );

      await modePromise;

      expect(receivedMode).toEqual({
        serverId: server.id,
        mtags: { time: expect.any(String) },
        sender: "ircuser",
        target: "#testchannel",
        modestring: "+o",
        modeargs: ["nickname"],
      });
    });

    test("should parse MODE messages with multiple modes", async () => {
      const mockSocket = new MockWebSocket("ws://irc.example.com:443");
      MockWebSocketSpy.mockImplementation(returnsSocket(mockSocket));

      const connectionPromise = client.connect(
        "Test Server",
        "irc.example.com",
        443,
        "testuser",
      );

      mockSocket.simulateOpen();
      const server = await connectionPromise;

      // Set up event listener for MODE
      let receivedMode: unknown;
      const modePromise = new Promise<void>((resolve) => {
        client.on("MODE", (mode) => {
          receivedMode = mode;
          resolve();
        });
      });

      // Simulate receiving a MODE message with multiple modes
      mockSocket.simulateMessage(
        ":ircuser!user@host MODE #testchannel +ov-v nickname1 nickname2 nickname3\r\n",
      );

      await modePromise;

      expect(receivedMode).toEqual({
        serverId: server.id,
        mtags: { time: expect.any(String) },
        sender: "ircuser",
        target: "#testchannel",
        modestring: "+ov-v",
        modeargs: ["nickname1", "nickname2", "nickname3"],
      });
    });

    test("should parse MODE messages for users", async () => {
      const mockSocket = new MockWebSocket("ws://irc.example.com:443");
      MockWebSocketSpy.mockImplementation(returnsSocket(mockSocket));

      const connectionPromise = client.connect(
        "Test Server",
        "irc.example.com",
        443,
        "testuser",
      );

      mockSocket.simulateOpen();
      const server = await connectionPromise;

      // Set up event listener for MODE
      let receivedMode: unknown;
      const modePromise = new Promise<void>((resolve) => {
        client.on("MODE", (mode) => {
          receivedMode = mode;
          resolve();
        });
      });

      // Simulate receiving a MODE message for user
      mockSocket.simulateMessage(":testuser!user@host MODE testuser +i\r\n");

      await modePromise;

      expect(receivedMode).toEqual({
        serverId: server.id,
        mtags: { time: expect.any(String) },
        sender: "testuser",
        target: "testuser",
        modestring: "+i",
        modeargs: [],
      });
    });
  });

  describe("channel operations", () => {
    let mockSocket: MockWebSocket;
    let server: Server;

    beforeEach(async () => {
      mockSocket = new MockWebSocket("ws://irc.example.com:443");
      MockWebSocketSpy.mockImplementation(returnsSocket(mockSocket));

      const connectionPromise = client.connect(
        "Test Server",
        "irc.example.com",
        443,
        "testuser",
      );

      mockSocket.simulateOpen();
      server = await connectionPromise;
    });

    test("should send LIST command", () => {
      client.listChannels(server.id);
      expect(mockSocket.sentMessages).toContain("LIST");
    });

    test("should handle LIST responses", () => {
      const listChannelPromise = new Promise<void>((resolve) => {
        client.on("LIST_CHANNEL", (data) => {
          expect(data.channel).toBe("#testchannel");
          expect(data.userCount).toBe(42);
          expect(data.topic).toBe("Test topic");
          resolve();
        });
      });

      mockSocket.simulateMessage("322 * #testchannel 42 :Test topic\r\n");
      return listChannelPromise;
    });

    test("should handle LIST end", () => {
      const listEndPromise = new Promise<void>((resolve) => {
        client.on("LIST_END", (data) => {
          expect(data.serverId).toBe(server.id);
          resolve();
        });
      });

      mockSocket.simulateMessage("323 * :End of LIST\r\n");
      return listEndPromise;
    });

    test("should send RENAME command", () => {
      client.renameChannel(
        server.id,
        "#oldname",
        "#newname",
        "Channel renamed",
      );
      expect(mockSocket.sentMessages).toContain(
        "RENAME #oldname #newname :Channel renamed",
      );
    });

    test("should send RENAME command without reason", () => {
      client.renameChannel(server.id, "#oldname", "#newname");
      expect(mockSocket.sentMessages).toContain("RENAME #oldname #newname");
    });

    test("should handle RENAME response", () => {
      const renamePromise = new Promise<void>((resolve) => {
        client.on("RENAME", (data) => {
          expect(data.oldName).toBe("#oldchannel");
          expect(data.newName).toBe("#newchannel");
          expect(data.reason).toBe("Channel renamed");
          resolve();
        });
      });

      mockSocket.simulateMessage(
        ":server RENAME #oldchannel #newchannel :Channel renamed\r\n",
      );
      return renamePromise;
    });

    test("should send SETNAME command once setname is acked", () => {
      client.onCapAck(server.id, "setname");
      client.setName(server.id, "New Real Name");
      expect(mockSocket.sentMessages).toContain("SETNAME :New Real Name");
    });

    test("drops cap-gated commands the server did not ack", () => {
      client.onCapAck(server.id, "message-tags");
      client.setName(server.id, "New Real Name");
      client.metadataGet(server.id, "#chan", ["avatar"]);
      client.sendRaw(server.id, "@+draft/bot-cmds-query TAGMSG somebody");
      client.sendTyping(server.id, "somebody", true);
      expect(mockSocket.sentMessages).not.toContain("SETNAME :New Real Name");
      expect(mockSocket.sentMessages).not.toContain(
        "METADATA #chan GET avatar",
      );
      expect(mockSocket.sentMessages).not.toContain(
        "@+draft/bot-cmds-query TAGMSG somebody",
      );
      expect(mockSocket.sentMessages).toContain(
        "@+typing=active TAGMSG somebody",
      );
    });

    test("stops sending a command after CAP DEL", () => {
      client.onCapAck(server.id, "draft/metadata-2");
      client.metadataGet(server.id, "#chan", ["avatar"]);
      client.onCapDel(server.id, "draft/metadata-2");
      client.metadataGet(server.id, "#other", ["avatar"]);
      expect(mockSocket.sentMessages).toContain("METADATA #chan GET avatar");
      expect(mockSocket.sentMessages).not.toContain(
        "METADATA #other GET avatar",
      );
    });

    test("should handle SETNAME response", () => {
      const setnamePromise = new Promise<void>((resolve) => {
        client.on("SETNAME", (data) => {
          expect(data.user).toBe("testuser");
          expect(data.realname).toBe("New Real Name");
          resolve();
        });
      });

      mockSocket.simulateMessage(
        ":testuser!user@host SETNAME :New Real Name\r\n",
      );
      return setnamePromise;
    });
  });

  describe("draft/authtoken", () => {
    let mockSocket: MockWebSocket;
    let server: Server;

    beforeEach(async () => {
      mockSocket = new MockWebSocket("ws://irc.example.com:443");
      MockWebSocketSpy.mockImplementation(returnsSocket(mockSocket));
      const connectionPromise = client.connect(
        "Test Server",
        "irc.example.com",
        443,
        "testuser",
      );
      mockSocket.simulateOpen();
      server = await connectionPromise;
    });

    test("requestToken sends TOKEN GENERATE", () => {
      client.requestToken(server.id, "filehost");
      expect(mockSocket.sentMessages).toContain("TOKEN GENERATE filehost");
    });

    test("requestToken with scope appends scope", () => {
      client.requestToken(server.id, "filehost", "channel:#foo");
      expect(mockSocket.sentMessages).toContain(
        "TOKEN GENERATE filehost channel:#foo",
      );
    });

    test("parses TOKEN GENERATE reply", async () => {
      const got = new Promise<{ service: string; url: string; token: string }>(
        (resolve) => {
          client.on("TOKEN_GENERATE", (data) => {
            resolve({
              service: data.service,
              url: data.url,
              token: data.token,
            });
          });
        },
      );
      mockSocket.simulateMessage(
        ":irc.example.com TOKEN GENERATE filehost https://files.example.com :abc123\r\n",
      );
      const out = await got;
      expect(out.service).toBe("filehost");
      expect(out.url).toBe("https://files.example.com");
      expect(out.token).toBe("abc123");
    });
  });
});
