import type { AssetRef, ItemView, SequenceView, TrackView } from "@frameforge/schemas";
import { formatTickTimecode } from "../../audio/mixer-core.js";
import { DESIGN_TOKENS } from "../../styles/tokens.js";
import {
  CLIP_HEIGHT_PX,
  computeRulerMarks,
  computeVisibleTickRange,
  filterVisibleItems,
  RULER_HEIGHT_PX,
  TRACK_HEIGHT_PX,
  tickToPx,
} from "./timeline-math.js";
import type { TransientDragState } from "./timeline-store.js";

export interface TimelineRenderParams {
  width: number;
  height: number;
  sequence: SequenceView | null;
  assets: Record<string, AssetRef>;
  playheadTick: number;
  pixelsPerSecond: number;
  scrollLeftPx: number;
  scrollTopPx: number;
  selectedItemIds: readonly string[];
  snapGuideTick: number | null;
  transientDrag: TransientDragState | null;
  waveformCache?: ReadonlyMap<string, Float32Array>;
  thumbnailCache?: ReadonlyMap<string, ImageBitmap>;
}

function trackColor(kind: TrackView["kind"]): string {
  switch (kind) {
    case "video":
      return DESIGN_TOKENS.clipVideo;
    case "audio":
      return DESIGN_TOKENS.clipAudio;
    case "caption":
      return DESIGN_TOKENS.clipCaption;
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, w, h, radius);
  } else {
    ctx.rect(x, y, w, h);
  }
}

function drawWaveform(
  ctx: CanvasRenderingContext2D,
  peaks: Float32Array,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  if (peaks.length === 0 || w < 4) return;
  const midY = y + h / 2;
  const maxAmp = h * 0.38;
  const stepPx = Math.max(2, w / Math.min(peaks.length, Math.floor(w / 2)));
  ctx.fillStyle = "rgba(232, 235, 240, 0.45)";
  for (let px = 0; px < w - 1; px += stepPx) {
    const idx = Math.min(peaks.length - 1, Math.floor((px / w) * peaks.length));
    const amp = Math.min(1, Math.abs(peaks[idx] ?? 0)) * maxAmp;
    ctx.fillRect(x + px, midY - amp, Math.max(1, stepPx - 1), Math.max(2, amp * 2));
  }
}

/**
 * Renders the virtualized timeline (ruler, visible tracks/clips, waveforms, thumbnails,
 * transitions, drag preview, snap guide, and playhead) onto a 2D canvas.
 */
export function renderTimelineCanvas(
  ctx: CanvasRenderingContext2D,
  params: TimelineRenderParams,
): void {
  const {
    width,
    height,
    sequence,
    assets,
    playheadTick,
    pixelsPerSecond,
    scrollLeftPx,
    scrollTopPx,
    selectedItemIds,
    snapGuideTick,
    transientDrag,
    waveformCache,
    thumbnailCache,
  } = params;

  // Background
  ctx.fillStyle = DESIGN_TOKENS.canvas;
  ctx.fillRect(0, 0, width, height);

  // Ruler background
  ctx.fillStyle = DESIGN_TOKENS.surface1;
  ctx.fillRect(0, 0, width, RULER_HEIGHT_PX);
  ctx.strokeStyle = DESIGN_TOKENS.hairline;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, RULER_HEIGHT_PX - 0.5);
  ctx.lineTo(width, RULER_HEIGHT_PX - 0.5);
  ctx.stroke();

  const { startTick, endTick } = computeVisibleTickRange(scrollLeftPx, width, pixelsPerSecond);
  const marks = computeRulerMarks(startTick, endTick, pixelsPerSecond, scrollLeftPx);

  ctx.font = '400 11px "JetBrains Mono", monospace';
  ctx.textBaseline = "top";
  for (const mark of marks) {
    if (mark.xPx < -2 || mark.xPx > width + 2) continue;
    ctx.strokeStyle = mark.major ? DESIGN_TOKENS.hairlineStrong : DESIGN_TOKENS.hairline;
    ctx.beginPath();
    ctx.moveTo(Math.round(mark.xPx) + 0.5, mark.major ? 14 : 20);
    ctx.lineTo(Math.round(mark.xPx) + 0.5, RULER_HEIGHT_PX);
    ctx.stroke();
    if (mark.major && mark.label) {
      ctx.fillStyle = DESIGN_TOKENS.inkSubtle;
      ctx.fillText(mark.label, mark.xPx + 4, 4);
    }
  }

  if (!sequence) return;

  // Clip track area below ruler
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, RULER_HEIGHT_PX, width, Math.max(0, height - RULER_HEIGHT_PX));
  ctx.clip();

  const firstTrackIdx = Math.max(0, Math.floor(scrollTopPx / TRACK_HEIGHT_PX));
  const lastTrackIdx = Math.min(
    sequence.tracks.length - 1,
    Math.ceil((scrollTopPx + height - RULER_HEIGHT_PX) / TRACK_HEIGHT_PX),
  );

  for (let ti = firstTrackIdx; ti <= lastTrackIdx; ti++) {
    const track = sequence.tracks[ti];
    if (!track) continue;
    const trackTop = RULER_HEIGHT_PX + ti * TRACK_HEIGHT_PX - scrollTopPx;

    // Alternating subtle lane background
    ctx.fillStyle = ti % 2 === 0 ? DESIGN_TOKENS.canvas : DESIGN_TOKENS.surface1;
    ctx.fillRect(0, trackTop, width, TRACK_HEIGHT_PX);
    ctx.strokeStyle = DESIGN_TOKENS.hairline;
    ctx.beginPath();
    ctx.moveTo(0, trackTop + TRACK_HEIGHT_PX - 0.5);
    ctx.lineTo(width, trackTop + TRACK_HEIGHT_PX - 0.5);
    ctx.stroke();

    const visibleItems = filterVisibleItems(track.items, startTick, endTick);
    const clipY = trackTop + Math.floor((TRACK_HEIGHT_PX - CLIP_HEIGHT_PX) / 2);

    for (const entry of visibleItems) {
      if (entry.item.type === "gap") continue;

      const x = tickToPx(entry.start, pixelsPerSecond) - scrollLeftPx;
      const w = Math.max(4, tickToPx(entry.duration, pixelsPerSecond));
      const clippedX = Math.max(-2, x);
      const clippedRight = Math.min(width + 2, x + w);
      const drawW = clippedRight - clippedX;
      if (drawW <= 0) continue;

      const isSelected = selectedItemIds.includes(entry.id);
      const isMissing = entry.item.type === "clip" && Boolean(assets[entry.item.asset_id]?.missing);

      ctx.save();
      drawRoundedRect(ctx, x, clipY, w, CLIP_HEIGHT_PX, 4);
      ctx.fillStyle = trackColor(track.kind);
      ctx.globalAlpha = track.flags.hidden || track.flags.muted ? 0.38 : 0.85;
      ctx.fill();
      ctx.clip();

      // Thumbnail strip for video clips
      if (entry.item.type === "clip" && track.kind === "video" && thumbnailCache) {
        const thumb = thumbnailCache.get(entry.item.asset_id);
        if (thumb) {
          ctx.globalAlpha = 0.55;
          const thumbW = Math.min(
            w,
            Math.round((CLIP_HEIGHT_PX * thumb.width) / Math.max(1, thumb.height)),
          );
          ctx.drawImage(thumb, x, clipY, thumbW, CLIP_HEIGHT_PX);
        }
      }

      // Waveform for audio clips
      if (entry.item.type === "clip" && track.kind === "audio" && waveformCache) {
        const peaks = waveformCache.get(entry.item.asset_id);
        if (peaks) {
          ctx.globalAlpha = 0.9;
          drawWaveform(ctx, peaks, x, clipY, w, CLIP_HEIGHT_PX);
        }
      }

      // Missing media hatch
      if (isMissing) {
        ctx.globalAlpha = 0.6;
        ctx.strokeStyle = DESIGN_TOKENS.danger;
        ctx.lineWidth = 2;
        for (let hx = x - CLIP_HEIGHT_PX; hx < x + w; hx += 10) {
          ctx.beginPath();
          ctx.moveTo(hx, clipY + CLIP_HEIGHT_PX);
          ctx.lineTo(hx + CLIP_HEIGHT_PX, clipY);
          ctx.stroke();
        }
      }

      // Label
      ctx.globalAlpha = 1;
      ctx.font = '500 12px "Inter", sans-serif';
      ctx.fillStyle = DESIGN_TOKENS.ink;
      const label =
        entry.item.type === "caption"
          ? entry.item.text
          : isMissing
            ? "Missing media"
            : `Clip ${entry.id.slice(0, 6)}`;
      if (w > 24) {
        ctx.fillText(label, x + 8, clipY + 8, Math.max(1, w - 16));
      }
      ctx.restore();

      // Selection outline (2px primary)
      if (isSelected) {
        ctx.save();
        drawRoundedRect(ctx, x + 1, clipY + 1, Math.max(2, w - 2), CLIP_HEIGHT_PX - 2, 4);
        ctx.strokeStyle = DESIGN_TOKENS.primary;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }
    }

    // Crossfade transition wedges
    for (const tr of track.transitions) {
      const leftItem = track.items.find((i) => i.id === tr.left_item_id);
      if (!leftItem) continue;
      const junctionTick = leftItem.start + leftItem.duration;
      const trW = Math.max(6, tickToPx(tr.duration, pixelsPerSecond));
      const trX = tickToPx(junctionTick, pixelsPerSecond) - scrollLeftPx - trW / 2;
      if (trX + trW < 0 || trX > width) continue;
      ctx.fillStyle = "rgba(255, 122, 26, 0.35)";
      ctx.fillRect(trX, clipY, trW, CLIP_HEIGHT_PX);
      ctx.strokeStyle = DESIGN_TOKENS.primary;
      ctx.lineWidth = 1;
      ctx.strokeRect(trX, clipY, trW, CLIP_HEIGHT_PX);
    }
  }

  // Transient drag/trim preview ghost
  if (transientDrag) {
    const tIdx = sequence.tracks.findIndex((t) => t.id === transientDrag.targetTrackId);
    if (tIdx >= 0) {
      const y =
        RULER_HEIGHT_PX +
        tIdx * TRACK_HEIGHT_PX -
        scrollTopPx +
        Math.floor((TRACK_HEIGHT_PX - CLIP_HEIGHT_PX) / 2);
      const x = tickToPx(transientDrag.currentStartTick, pixelsPerSecond) - scrollLeftPx;
      const w = Math.max(4, tickToPx(transientDrag.currentDurationTick, pixelsPerSecond));
      ctx.save();
      drawRoundedRect(ctx, x, y, w, CLIP_HEIGHT_PX, 4);
      ctx.fillStyle = "rgba(255, 122, 26, 0.22)";
      ctx.fill();
      ctx.strokeStyle = DESIGN_TOKENS.primary;
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }
  }

  // Snap guide line
  if (snapGuideTick !== null) {
    const sx = Math.round(tickToPx(snapGuideTick, pixelsPerSecond) - scrollLeftPx) + 0.5;
    if (sx >= 0 && sx <= width) {
      ctx.strokeStyle = DESIGN_TOKENS.info;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(sx, RULER_HEIGHT_PX);
      ctx.lineTo(sx, height);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  ctx.restore();

  // Playhead (1px line + 10px handle + mono time bubble)
  const px = Math.round(tickToPx(playheadTick, pixelsPerSecond) - scrollLeftPx) + 0.5;
  if (px >= -20 && px <= width + 20) {
    ctx.strokeStyle = DESIGN_TOKENS.playhead;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, height);
    ctx.stroke();

    // 10px handle triangle
    ctx.fillStyle = DESIGN_TOKENS.playhead;
    ctx.beginPath();
    ctx.moveTo(px - 6, 0);
    ctx.lineTo(px + 6, 0);
    ctx.lineTo(px + 6, 8);
    ctx.lineTo(px, 14);
    ctx.lineTo(px - 6, 8);
    ctx.closePath();
    ctx.fill();

    // Mono time bubble
    const tc = formatTickTimecode(playheadTick, sequence.timebase.num, sequence.timebase.den);
    ctx.font = '500 10px "JetBrains Mono", monospace';
    const tw = ctx.measureText(tc).width + 8;
    ctx.fillStyle = DESIGN_TOKENS.playhead;
    drawRoundedRect(ctx, px + 8, 4, tw, 16, 3);
    ctx.fill();
    ctx.fillStyle = DESIGN_TOKENS.ink;
    ctx.fillText(tc, px + 12, 6);
  }
}

export function getClipLabel(entry: ItemView): string {
  if (entry.item.type === "caption") return entry.item.text;
  if (entry.item.type === "gap") return "Gap";
  return `Clip ${entry.id.slice(0, 6)}`;
}
