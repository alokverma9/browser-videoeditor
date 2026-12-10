import { describe, expect, it, vi } from "vitest";
import { useTaskTrayStore } from "./task-tray-store.js";

describe("useTaskTrayStore (P5-T09)", () => {
  it("tracks progress, completion, cancellation, and cleanup", () => {
    const cancelSpy = vi.fn();
    const store = useTaskTrayStore.getState();
    store.clearFinished();

    store.upsertTask({
      id: "job-1",
      assetId: "asset-1",
      kind: "proxy",
      label: "Generating 540p proxy",
      progress: 0,
      status: "queued",
      cancel: cancelSpy,
    });

    store.updateProgress("job-1", 0.5);
    expect(useTaskTrayStore.getState().tasks[0]?.progress).toBe(0.5);
    expect(useTaskTrayStore.getState().tasks[0]?.status).toBe("running");

    store.cancelTask("job-1");
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(useTaskTrayStore.getState().tasks[0]?.status).toBe("canceled");

    store.clearFinished();
    expect(useTaskTrayStore.getState().tasks).toHaveLength(0);
  });
});
