import type { AssetRef, Op, SequenceView, TrackView } from "@frameforge/schemas";
import {
  Captions,
  Eye,
  EyeOff,
  Lock,
  Magnet,
  Scissors,
  Trash2,
  Unlock,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useRef } from "react";
import { formatTickTimecode } from "../../audio/mixer-core.js";
import type { PersistenceSession } from "../../storage/session.js";
import { Button } from "../../ui/Button.js";
import { getPlaybackController } from "../preview/playback-controller.js";
import { usePlaybackStore } from "../preview/playback-store.js";
import { TimelineAccessibleMirror } from "./TimelineAccessibleMirror.js";
import { renderTimelineCanvas } from "./timeline-canvas.js";
import {
  findSnapTick,
  hitTestTimeline,
  pxToTick,
  RULER_HEIGHT_PX,
  TRACK_HEADER_WIDTH_PX,
  TRACK_HEIGHT_PX,
} from "./timeline-math.js";
import {
  buildMoveItemOps,
  buildRemoveItemOps,
  buildSplitAtPlayheadOps,
  buildTrimItemOps,
  dispatchTimelineOps,
  locateItem,
  mintTimelineUuidV7,
} from "./timeline-ops.js";
import { useTimelineStore } from "./timeline-store.js";

export interface TimelinePaneProps {
  sequence: SequenceView | null;
  assets: Record<string, AssetRef>;
  readOnly: boolean;
  session: PersistenceSession | null;
  onOpenContextMenu?: (pos: { x: number; y: number; itemId: string | null }) => void;
}

export function TimelinePane({
  sequence,
  assets,
  readOnly,
  session,
  onOpenContextMenu,
}: TimelinePaneProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const playheadTick = usePlaybackStore((s) => s.playheadTick);
  const selectedItemIds = useTimelineStore((s) => s.selectedItemIds);
  const primarySelectedItemId = useTimelineStore((s) => s.primarySelectedItemId);
  const pixelsPerSecond = useTimelineStore((s) => s.pixelsPerSecond);
  const scrollLeftPx = useTimelineStore((s) => s.scrollLeftPx);
  const scrollTopPx = useTimelineStore((s) => s.scrollTopPx);
  const snapEnabled = useTimelineStore((s) => s.snapEnabled);
  const snapGuideTick = useTimelineStore((s) => s.snapGuideTick);
  const transientDrag = useTimelineStore((s) => s.transientDrag);

  const dragStartRef = useRef<{
    mode: "ruler" | "move" | "trim-start" | "trim-end";
    startX: number;
    origStart: number;
    origDuration: number;
    trackId: string;
    itemId: string;
  } | null>(null);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight;
    if (cssW <= 0 || cssH <= 0) return;

    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    renderTimelineCanvas(ctx, {
      width: cssW,
      height: cssH,
      sequence,
      assets,
      playheadTick,
      pixelsPerSecond,
      scrollLeftPx,
      scrollTopPx,
      selectedItemIds,
      snapGuideTick,
      transientDrag,
    });
  }, [
    assets,
    pixelsPerSecond,
    playheadTick,
    scrollLeftPx,
    scrollTopPx,
    selectedItemIds,
    sequence,
    snapGuideTick,
    transientDrag,
  ]);

  useEffect(() => {
    redraw();
  }, [redraw]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(() => redraw());
    obs.observe(el);
    return () => obs.disconnect();
  }, [redraw]);

  const handleToggleTrackFlag = useCallback(
    async (track: TrackView, flag: "track_muted" | "track_solo" | "track_locked") => {
      if (!sequence || readOnly) return;
      const current =
        flag === "track_muted"
          ? track.flags.muted
          : flag === "track_solo"
            ? track.flags.solo
            : track.flags.locked;
      const ops: Op[] = [
        {
          op: "set_prop",
          target: { kind: "track", seq_id: sequence.id, track_id: track.id },
          path: flag,
          value: { type: "bool", value: !current },
        },
      ];
      await dispatchTimelineOps(
        ops,
        `Toggled ${flag.replace("track_", "")} on ${track.name}.`,
        session,
      );
    },
    [readOnly, sequence, session],
  );

  const handleSplit = useCallback(async () => {
    if (!sequence || readOnly || !primarySelectedItemId) return;
    const ops = buildSplitAtPlayheadOps(sequence, primarySelectedItemId, playheadTick);
    if (!ops) return;
    const tc = formatTickTimecode(playheadTick, sequence.timebase.num, sequence.timebase.den);
    await dispatchTimelineOps(ops, `Clip split at ${tc}.`, session);
  }, [playheadTick, primarySelectedItemId, readOnly, sequence, session]);

  const handleDelete = useCallback(
    async (mode: "ripple" | "lift") => {
      if (!sequence || readOnly || !primarySelectedItemId) return;
      const ops = buildRemoveItemOps(sequence, primarySelectedItemId, mode);
      if (!ops) return;
      const ok = await dispatchTimelineOps(
        ops,
        `${mode === "ripple" ? "Ripple deleted" : "Lifted"} selected item.`,
        session,
      );
      if (ok) useTimelineStore.getState().clearSelection();
    },
    [primarySelectedItemId, readOnly, sequence, session],
  );

  const handleAddCaption = useCallback(async () => {
    if (!sequence || readOnly) return;
    const captionTrack = sequence.tracks.find((t) => t.kind === "caption");
    const ops: Op[] = [];
    let trackId = captionTrack?.id;
    if (!trackId) {
      trackId = mintTimelineUuidV7();
      ops.push({
        op: "add_track",
        seq_id: sequence.id,
        track_id: trackId,
        kind: "caption",
        name: "Captions",
        index: sequence.tracks.length,
      });
    }
    const itemId = mintTimelineUuidV7();
    const captionId = mintTimelineUuidV7();
    const index = captionTrack ? captionTrack.items.length : 0;
    ops.push({
      op: "add_caption",
      seq_id: sequence.id,
      track_id: trackId,
      index,
      item_id: itemId,
      caption_id: captionId,
      duration: 705_600_000 * 2,
      text: "Welcome back to the channel.",
      style_ref: "default",
    });
    const ok = await dispatchTimelineOps(ops, "Added caption.", session);
    if (ok) useTimelineStore.getState().selectItem(itemId);
  }, [readOnly, sequence, session]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (e.button === 2) {
      const hit = hitTestTimeline(sequence, x, y, scrollLeftPx, scrollTopPx, pixelsPerSecond);
      const hitId =
        hit.kind === "item" || hit.kind === "trim-start" || hit.kind === "trim-end"
          ? hit.item.id
          : null;
      if (hitId) useTimelineStore.getState().selectItem(hitId);
      onOpenContextMenu?.({ x: e.clientX, y: e.clientY, itemId: hitId });
      return;
    }

    const hit = hitTestTimeline(sequence, x, y, scrollLeftPx, scrollTopPx, pixelsPerSecond);
    if (hit.kind === "ruler") {
      getPlaybackController().seek(hit.tick);
      dragStartRef.current = {
        mode: "ruler",
        startX: x,
        origStart: hit.tick,
        origDuration: 0,
        trackId: "",
        itemId: "",
      };
      canvas.setPointerCapture(e.pointerId);
      return;
    }

    if (hit.kind === "item" || hit.kind === "trim-start" || hit.kind === "trim-end") {
      const mode = e.shiftKey ? "range" : e.metaKey || e.ctrlKey ? "toggle" : "replace";
      const allIds = sequence?.tracks.flatMap((t) => t.items.map((i) => i.id)) ?? [];
      useTimelineStore.getState().selectItem(hit.item.id, mode, allIds);

      if (!readOnly) {
        const dragMode =
          hit.kind === "trim-start" ? "trim-start" : hit.kind === "trim-end" ? "trim-end" : "move";
        dragStartRef.current = {
          mode: dragMode,
          startX: x,
          origStart: hit.item.start,
          origDuration: hit.item.duration,
          trackId: hit.trackId,
          itemId: hit.item.id,
        };
        useTimelineStore.getState().setTransientDrag({
          kind: dragMode,
          trackId: hit.trackId,
          itemId: hit.item.id,
          origStartTick: hit.item.start,
          origDurationTick: hit.item.duration,
          currentStartTick: hit.item.start,
          currentDurationTick: hit.item.duration,
          targetTrackId: hit.trackId,
        });
        canvas.setPointerCapture(e.pointerId);
      }
      return;
    }

    useTimelineStore.getState().clearSelection();
    if (hit.kind === "track") {
      getPlaybackController().seek(hit.tick);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStartRef.current;
    const canvas = canvasRef.current;
    if (!drag || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;

    if (drag.mode === "ruler") {
      getPlaybackController().seek(pxToTick(x + scrollLeftPx, pixelsPerSecond));
      return;
    }

    if (!sequence) return;
    const deltaPx = x - drag.startX;
    const deltaTicksSigned = Math.round((deltaPx / Math.max(1, pixelsPerSecond)) * 705_600_000);
    const shouldSnap = snapEnabled && !e.altKey;

    if (drag.mode === "move") {
      let proposedStart = Math.max(0, drag.origStart + deltaTicksSigned);
      let snapTick: number | null = null;
      if (shouldSnap) {
        snapTick = findSnapTick(
          sequence,
          proposedStart,
          playheadTick,
          drag.itemId,
          pixelsPerSecond,
        );
        if (snapTick !== null) proposedStart = snapTick;
      }
      useTimelineStore.getState().setSnapGuideTick(snapTick);
      useTimelineStore.getState().setTransientDrag({
        kind: "move",
        trackId: drag.trackId,
        itemId: drag.itemId,
        origStartTick: drag.origStart,
        origDurationTick: drag.origDuration,
        currentStartTick: proposedStart,
        currentDurationTick: drag.origDuration,
        targetTrackId: drag.trackId,
      });
    } else if (drag.mode === "trim-end") {
      const minDur = 705_600_000 / 30;
      let proposedEnd = Math.max(
        drag.origStart + minDur,
        drag.origStart + drag.origDuration + deltaTicksSigned,
      );
      let snapTick: number | null = null;
      if (shouldSnap) {
        snapTick = findSnapTick(sequence, proposedEnd, playheadTick, drag.itemId, pixelsPerSecond);
        if (snapTick !== null && snapTick > drag.origStart + minDur) proposedEnd = snapTick;
      }
      useTimelineStore.getState().setSnapGuideTick(snapTick);
      useTimelineStore.getState().setTransientDrag({
        kind: "trim-end",
        trackId: drag.trackId,
        itemId: drag.itemId,
        origStartTick: drag.origStart,
        origDurationTick: drag.origDuration,
        currentStartTick: drag.origStart,
        currentDurationTick: Math.round(proposedEnd - drag.origStart),
        targetTrackId: drag.trackId,
      });
    } else if (drag.mode === "trim-start") {
      const minDur = 705_600_000 / 30;
      const maxStart = drag.origStart + drag.origDuration - minDur;
      let proposedStart = Math.max(0, Math.min(maxStart, drag.origStart + deltaTicksSigned));
      let snapTick: number | null = null;
      if (shouldSnap) {
        snapTick = findSnapTick(
          sequence,
          proposedStart,
          playheadTick,
          drag.itemId,
          pixelsPerSecond,
        );
        if (snapTick !== null && snapTick <= maxStart) proposedStart = snapTick;
      }
      useTimelineStore.getState().setSnapGuideTick(snapTick);
      useTimelineStore.getState().setTransientDrag({
        kind: "trim-start",
        trackId: drag.trackId,
        itemId: drag.itemId,
        origStartTick: drag.origStart,
        origDurationTick: drag.origDuration,
        currentStartTick: proposedStart,
        currentDurationTick: Math.round(drag.origStart + drag.origDuration - proposedStart),
        targetTrackId: drag.trackId,
      });
    }
  };

  const handlePointerUp = async (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStartRef.current;
    const transient = useTimelineStore.getState().transientDrag;
    dragStartRef.current = null;
    useTimelineStore.getState().setTransientDrag(null);
    useTimelineStore.getState().setSnapGuideTick(null);
    if (canvasRef.current?.hasPointerCapture(e.pointerId)) {
      canvasRef.current.releasePointerCapture(e.pointerId);
    }
    if (!drag || drag.mode === "ruler" || !sequence || !transient) return;

    if (transient.kind === "trim-end") {
      const delta = transient.currentDurationTick - transient.origDurationTick;
      const ops = buildTrimItemOps(sequence, transient.itemId, "end", delta);
      if (ops) await dispatchTimelineOps(ops, "Trimmed clip end.", session);
    } else if (transient.kind === "trim-start") {
      const delta = transient.currentStartTick - transient.origStartTick;
      const ops = buildTrimItemOps(sequence, transient.itemId, "start", delta);
      if (ops) await dispatchTimelineOps(ops, "Trimmed clip start.", session);
    } else if (transient.kind === "move") {
      const loc = locateItem(sequence, transient.itemId);
      const track = sequence.tracks.find((t) => t.id === transient.targetTrackId);
      if (loc && track) {
        // Determine target index by comparing proposed start against other items on target track
        let targetIndex = 0;
        for (const item of track.items) {
          if (item.id === transient.itemId) continue;
          if (item.start + item.duration / 2 < transient.currentStartTick) {
            targetIndex += 1;
          }
        }
        if (targetIndex !== loc.itemIndex || transient.targetTrackId !== loc.trackId) {
          const ops = buildMoveItemOps(
            sequence,
            transient.itemId,
            transient.targetTrackId,
            targetIndex,
          );
          if (ops) await dispatchTimelineOps(ops, "Moved clip.", session);
        }
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 0.87;
      useTimelineStore.getState().setPixelsPerSecond(pixelsPerSecond * factor);
    } else {
      useTimelineStore.getState().setScroll(scrollLeftPx + e.deltaX, scrollTopPx + e.deltaY);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0 gap-2" data-testid="timeline-pane">
      {/* Timeline Toolbar */}
      <div className="h-8 shrink-0 flex items-center justify-between gap-2 px-2 bg-surface-2 border border-hairline rounded-md">
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            className="h-6 px-2 text-xs gap-1"
            onClick={() => void handleSplit()}
            disabled={!primarySelectedItemId || readOnly}
            title="Split at playhead (S)"
            data-testid="btn-split-clip"
          >
            <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Split</span>
          </Button>
          <Button
            variant="ghost"
            className="h-6 px-2 text-xs gap-1"
            onClick={() => void handleDelete("ripple")}
            disabled={!primarySelectedItemId || readOnly}
            title="Ripple delete (Delete)"
            data-testid="btn-ripple-delete"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Delete</span>
          </Button>
          <Button
            variant="ghost"
            className="h-6 px-2 text-xs gap-1"
            onClick={() => void handleAddCaption()}
            disabled={!sequence || readOnly}
            title="Add caption at playhead"
            data-testid="btn-add-caption"
          >
            <Captions className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Caption</span>
          </Button>
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant={snapEnabled ? "secondary" : "ghost"}
            className="h-6 px-2 text-xs gap-1"
            aria-pressed={snapEnabled}
            onClick={() => useTimelineStore.getState().setSnapEnabled(!snapEnabled)}
            title="Toggle snapping (hold Alt to bypass)"
          >
            <Magnet className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Snap</span>
          </Button>
          <Button
            variant="ghost"
            className="h-6 px-1.5"
            aria-label="Zoom out timeline"
            onClick={() => useTimelineStore.getState().setPixelsPerSecond(pixelsPerSecond * 0.75)}
          >
            <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <span className="text-[11px] font-mono text-ink-subtle w-12 text-center tabular-nums">
            {Math.round(pixelsPerSecond)}px/s
          </span>
          <Button
            variant="ghost"
            className="h-6 px-1.5"
            aria-label="Zoom in timeline"
            onClick={() => useTimelineStore.getState().setPixelsPerSecond(pixelsPerSecond * 1.33)}
          >
            <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Main Track Headers + Virtualized Canvas */}
      <div
        className="flex-1 min-h-0 flex border border-hairline rounded-md overflow-hidden bg-canvas"
        onWheel={handleWheel}
      >
        {/* Track Headers Column (160px) */}
        <div
          className="shrink-0 bg-surface-1 border-r border-hairline flex flex-col select-none"
          style={{ width: `${TRACK_HEADER_WIDTH_PX}px` }}
        >
          <div
            className="shrink-0 border-b border-hairline px-2 flex items-center text-[11px] font-mono text-ink-subtle"
            style={{ height: `${RULER_HEIGHT_PX}px` }}
          >
            {sequence ? sequence.name : "No sequence"}
          </div>
          <div className="flex-1 overflow-hidden">
            {sequence?.tracks.map((track) => (
              <div
                key={track.id}
                className="border-b border-hairline px-2 flex items-center justify-between gap-1"
                style={{ height: `${TRACK_HEIGHT_PX}px` }}
              >
                <span className="text-xs font-medium text-ink truncate">{track.name}</span>
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    aria-label={`Mute ${track.name}`}
                    aria-pressed={track.flags.muted}
                    onClick={() => void handleToggleTrackFlag(track, "track_muted")}
                    className="h-6 w-6 rounded flex items-center justify-center text-ink-muted hover:bg-surface-3 aria-pressed:text-warning"
                  >
                    {track.flags.muted ? (
                      <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label={`Solo ${track.name}`}
                    aria-pressed={track.flags.solo}
                    onClick={() => void handleToggleTrackFlag(track, "track_solo")}
                    className="h-6 w-6 rounded text-[11px] font-mono flex items-center justify-center text-ink-muted hover:bg-surface-3 aria-pressed:text-primary"
                  >
                    S
                  </button>
                  <button
                    type="button"
                    aria-label={`Lock ${track.name}`}
                    aria-pressed={track.flags.locked}
                    onClick={() => void handleToggleTrackFlag(track, "track_locked")}
                    className="h-6 w-6 rounded flex items-center justify-center text-ink-muted hover:bg-surface-3 aria-pressed:text-danger"
                  >
                    {track.flags.locked ? (
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                  {track.kind === "video" && (
                    <span className="h-6 w-6 flex items-center justify-center text-ink-subtle">
                      {track.flags.hidden ? (
                        <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Virtualized Canvas */}
        <div ref={containerRef} className="flex-1 min-w-0 relative">
          <canvas
            ref={canvasRef}
            className="w-full h-full block cursor-pointer"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={(e) => void handlePointerUp(e)}
            onContextMenu={(e) => e.preventDefault()}
            data-testid="timeline-canvas"
          />
          <TimelineAccessibleMirror
            sequence={sequence}
            onSelectItem={(id) => useTimelineStore.getState().selectItem(id)}
          />
        </div>
      </div>
    </div>
  );
}
