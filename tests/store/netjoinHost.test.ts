import { expect, it, vi } from "vitest";
import ircClient from "../../src/lib/ircClient";
import "../../src/store";

it("keeps the host of a join that arrives in a netjoin batch", async () => {
  const batch = { serverId: "s1", batchId: "b" };
  const joins = vi.fn();
  ircClient.on("JOIN", joins);
  ircClient.triggerEvent("BATCH_START", { ...batch, type: "netjoin" });
  const join = {
    serverId: "s1",
    username: "ann",
    channelName: "#lobby",
    host: "host.example",
  };
  ircClient.triggerEvent("JOIN", { ...join, batchTag: "b" });
  ircClient.triggerEvent("BATCH_END", batch);
  await vi.waitFor(() => expect(joins).toHaveBeenCalledTimes(2));
  expect(joins.mock.lastCall?.[0]).toMatchObject(join);
  expect(joins.mock.lastCall?.[0].batchTag).toBeUndefined();
});
