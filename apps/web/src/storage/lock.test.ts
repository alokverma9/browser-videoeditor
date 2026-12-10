import { describe, expect, it, vi } from "vitest";
import { InMemoryBroadcastHub, InMemoryLockManager, ProjectLock } from "./lock.js";

describe("ProjectLock single-writer & takeover", () => {
  it("grants writer to first tab and read-only to second tab, then supports takeover", async () => {
    const locks = new InMemoryLockManager();
    const hub = new InMemoryBroadcastHub();
    const onBeforeYield = vi.fn();

    const tab1 = new ProjectLock({
      projectId: "proj-1",
      tabId: "tab-1",
      locks,
      createChannel: (name) => hub.createChannel(name),
      onBeforeYield,
    });

    const tab2 = new ProjectLock({
      projectId: "proj-1",
      tabId: "tab-2",
      locks,
      createChannel: (name) => hub.createChannel(name),
    });

    expect(await tab1.acquire()).toBe("writer");
    expect(tab1.isWriter).toBe(true);

    expect(await tab2.acquire()).toBe("read-only");
    expect(tab2.isWriter).toBe(false);

    // Tab 2 explicitly takes over
    const newMode = await tab2.takeOver();
    expect(newMode).toBe("writer");
    expect(tab2.isWriter).toBe(true);
    expect(tab1.currentMode).toBe("read-only");
    expect(tab1.isWriter).toBe(false);
    expect(onBeforeYield).toHaveBeenCalledTimes(1);

    await tab1.close();
    await tab2.close();
  });
});
