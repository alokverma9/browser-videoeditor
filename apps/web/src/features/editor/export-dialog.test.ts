import { beforeEach, describe, expect, it } from "vitest";
import { COPY } from "../../content/en.js";
import { createExportJob, transitionExportJob } from "../../export/job-state.js";
import { useExportStore } from "./export-store.js";

describe("P7-T07 ExportDialog store & error/resume state", () => {
  beforeEach(() => {
    useExportStore.getState().reset();
    useExportStore.getState().setOpen(false);
    useExportStore.getState().setPresetId("1080p");
  });

  it("tracks preset selection, dialog open state, and active job progress", () => {
    const store = useExportStore.getState();
    store.setOpen(true);
    store.setPresetId("9:16");
    expect(useExportStore.getState().open).toBe(true);
    expect(useExportStore.getState().presetId).toBe("9:16");

    const job = transitionExportJob(
      createExportJob({
        jobId: "job-ui-1",
        projectId: "proj-1",
        sequenceId: "seq-1",
        presetId: "9:16",
        outputFileName: "vertical.mp4",
        totalFrames: 100,
        totalSamples: 160_000,
      }),
      { type: "START" },
    );
    store.setActiveJob(job);
    expect(useExportStore.getState().activeJob?.status).toBe("running");
  });

  it("formats E_EXPORT_FAILED copy with percentage for resumable/error states", () => {
    const msg = COPY.errors.exportFailed.replace("{percent}", "42");
    expect(msg).toBe("Export stopped at 42%. Your project is safe.");
    expect(COPY.toast.exportDone).toBe("Export finished.");
    expect(COPY.toast.exportShowFile).toBe("Show file");
  });
});
