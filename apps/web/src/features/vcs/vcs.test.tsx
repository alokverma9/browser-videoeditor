import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { HistoryPanel } from "./HistoryPanel.js";
import { SaveVersionDialog } from "./SaveVersionDialog.js";
import { useVcsStore, type VcsCommitSummary } from "./vcs-store.js";

describe("VCS UI & store", () => {
  beforeEach(() => {
    useVcsStore.getState().reset();
  });

  it("renders SaveVersionDialog with expected copy and accessibility attributes", () => {
    const html = renderToStaticMarkup(
      <SaveVersionDialog open onSave={() => {}} onClose={() => {}} />,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain("Save version");
    expect(html).toContain("Describe what changed so you can find it later.");
    expect(html).toContain('placeholder="Tighten the intro"');
  });

  it("renders empty HistoryPanel state", () => {
    const html = renderToStaticMarkup(
      <HistoryPanel
        commits={[]}
        headCommitHash={null}
        selectedCommitHash={null}
        selectedDiff={null}
        toastMessage={null}
        restoreUndo={null}
        onSelectCommit={() => {}}
        onRestoreCommit={() => {}}
        onUndoRestore={() => {}}
        onDismissToast={() => {}}
        onOpenSaveDialog={() => {}}
      />,
    );

    expect(html).toContain("No saved versions yet. Save a version to mark this moment.");
  });

  it("renders commit list, diff summary, restore action, and undo toast", () => {
    const commit: VcsCommitSummary = {
      hash: "sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
      parents: [],
      snapshotHash: "sha256:1111111111111111111111111111111111111111111111111111111111111111",
      opsHash: "sha256:2222222222222222222222222222222222222222222222222222222222222222",
      message: "Cut intro",
      author: "local",
      committedAt: 1000,
    };

    const html = renderToStaticMarkup(
      <HistoryPanel
        commits={[commit]}
        headCommitHash={commit.hash}
        selectedCommitHash={commit.hash}
        selectedDiff={{
          total_changes: 1,
          changes: [{ kind: "item_added" }],
          groups: [],
        }}
        toastMessage="Restored “Cut intro”."
        restoreUndo={{
          restoredCommitHash: commit.hash,
          restoredLabel: "Cut intro",
          previousSnapshotJson: "{}",
        }}
        onSelectCommit={() => {}}
        onRestoreCommit={() => {}}
        onUndoRestore={() => {}}
        onDismissToast={() => {}}
        onOpenSaveDialog={() => {}}
      />,
    );

    expect(html).toContain("Cut intro");
    expect(html).toContain("Added clip/gap");
    expect(html).toContain("Restore this version");
    expect(html).toContain("Restored “Cut intro”.");
    expect(html).toContain("Undo");
  });

  it("manages commit history, selection, and restore undo state in useVcsStore", () => {
    const store = useVcsStore.getState();
    const commit: VcsCommitSummary = {
      hash: "sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
      parents: [],
      snapshotHash: "sha256:1111111111111111111111111111111111111111111111111111111111111111",
      opsHash: "sha256:2222222222222222222222222222222222222222222222222222222222222222",
      message: "V1",
      author: "local",
      committedAt: 2000,
    };

    store.addCommit(commit);
    expect(useVcsStore.getState().headCommitHash).toBe(commit.hash);
    expect(useVcsStore.getState().commits).toHaveLength(1);

    store.showSavedToast();
    expect(useVcsStore.getState().toastMessage).toBe("Version saved.");

    store.showRestoredToast({
      restoredCommitHash: commit.hash,
      restoredLabel: "V1",
      previousSnapshotJson: '{"old":true}',
    });
    expect(useVcsStore.getState().toastMessage).toBe("Restored “V1”.");
    expect(useVcsStore.getState().restoreUndo?.previousSnapshotJson).toBe('{"old":true}');
  });
});
