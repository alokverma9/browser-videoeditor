import type { Op, SequenceView } from "@frameforge/schemas";
import { SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import type { PersistenceSession } from "../../storage/session.js";
import { Button } from "../../ui/Button.js";
import { dispatchTimelineOps, locateItem, mintTimelineUuidV7 } from "../timeline/timeline-ops.js";
import { useTimelineStore } from "../timeline/timeline-store.js";
import {
  dbToMilliDb,
  degToMicroDeg,
  microDegToDeg,
  milliDbToDb,
  percentToPpm,
  ppmToPercent,
  secondsToTicks,
  ticksToSeconds,
} from "./fixed-point-ui.js";

export interface InspectorPanelProps {
  sequence: SequenceView | null;
  readOnly: boolean;
  session: PersistenceSession | null;
}

export function InspectorPanel({ sequence, readOnly, session }: InspectorPanelProps) {
  const selectedId = useTimelineStore((s) => s.primarySelectedItemId);
  const located = sequence && selectedId ? locateItem(sequence, selectedId) : null;

  const entry = located?.entry;
  const item = entry?.item;

  const [captionText, setCaptionText] = useState("");
  const [captionDurationSec, setCaptionDurationSec] = useState(2);
  const [crossfadeSec, setCrossfadeSec] = useState(0.5);

  useEffect(() => {
    if (item?.type === "caption" && entry) {
      setCaptionText(item.text);
      setCaptionDurationSec(ticksToSeconds(entry.duration));
    }
  }, [entry, item]);

  if (!sequence || !located || !entry || !item || item.type === "gap") {
    return (
      <div className="text-xs text-ink-muted py-4 flex flex-col items-center text-center gap-2">
        <SlidersHorizontal className="h-5 w-5 text-ink-subtle" aria-hidden="true" />
        <p>Select a clip or caption on the timeline to inspect its properties.</p>
      </div>
    );
  }

  const dispatchProp = async (
    path:
      | "opacity"
      | "transform_x"
      | "transform_y"
      | "transform_scale_x"
      | "transform_scale_y"
      | "transform_rotation_deg"
      | "crop_top"
      | "crop_right"
      | "crop_bottom"
      | "crop_left",
    ppmValue: number,
    label: string,
  ) => {
    if (readOnly) return;
    const ops: Op[] = [
      {
        op: "set_prop",
        target: {
          kind: "clip",
          seq_id: sequence.id,
          track_id: located.trackId,
          item_id: entry.id,
        },
        path,
        value: { type: "ppm", value: ppmValue },
      },
    ];
    await dispatchTimelineOps(ops, `Updated ${label}.`, session);
  };

  if (item.type === "caption") {
    const handleSaveCaption = async () => {
      if (readOnly) return;
      const ops: Op[] = [
        {
          op: "edit_caption",
          seq_id: sequence.id,
          track_id: located.trackId,
          caption_id: item.caption_id,
          duration: secondsToTicks(captionDurationSec),
          text: captionText.slice(0, 500),
          style_ref: item.style_ref,
        },
      ];
      await dispatchTimelineOps(ops, "Updated caption.", session);
    };

    const handleRemoveCaption = async () => {
      if (readOnly) return;
      const ops: Op[] = [
        {
          op: "remove_caption",
          seq_id: sequence.id,
          track_id: located.trackId,
          caption_id: item.caption_id,
        },
      ];
      const ok = await dispatchTimelineOps(ops, "Removed caption.", session);
      if (ok) useTimelineStore.getState().clearSelection();
    };

    return (
      <div className="flex flex-col gap-3 text-xs" data-testid="inspector-caption">
        <div className="flex flex-col gap-1">
          <label htmlFor="insp-caption-text" className="text-ink-muted font-medium">
            Caption text
          </label>
          <textarea
            id="insp-caption-text"
            rows={3}
            maxLength={500}
            disabled={readOnly}
            value={captionText}
            onChange={(e) => setCaptionText(e.target.value)}
            className="w-full rounded-md bg-surface-2 border border-hairline px-2 py-1.5 text-ink focus:border-primary"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="insp-caption-dur" className="text-ink-muted font-medium">
            Duration (s)
          </label>
          <input
            id="insp-caption-dur"
            type="number"
            min={0.1}
            step={0.1}
            disabled={readOnly}
            value={captionDurationSec}
            onChange={(e) => setCaptionDurationSec(Number(e.target.value) || 0.1)}
            className="h-8 rounded-md bg-surface-2 border border-hairline px-2 font-mono text-ink"
          />
        </div>
        <div className="flex gap-2">
          <Button
            variant="primary"
            className="flex-1"
            disabled={readOnly}
            onClick={() => void handleSaveCaption()}
            data-testid="btn-save-caption"
          >
            Apply caption
          </Button>
          <Button
            variant="secondary"
            disabled={readOnly}
            onClick={() => void handleRemoveCaption()}
          >
            Remove
          </Button>
        </div>
      </div>
    );
  }

  // Clip inspector (video/audio)
  const track = sequence.tracks[located.trackIndex];
  const prevItem = located.itemIndex > 0 ? track?.items[located.itemIndex - 1] : undefined;
  const canCrossfadeLeft = prevItem && prevItem.item.type === "clip";
  const existingTransition =
    canCrossfadeLeft && track
      ? track.transitions.find(
          (t) => t.left_item_id === prevItem.id && t.right_item_id === entry.id,
        )
      : undefined;

  const handleToggleCrossfade = async () => {
    if (readOnly || !canCrossfadeLeft) return;
    const ops: Op[] = [
      {
        op: "set_transition",
        seq_id: sequence.id,
        track_id: located.trackId,
        between: [prevItem.id, entry.id],
        transition: existingTransition
          ? null
          : {
              id: mintTimelineUuidV7(),
              kind: "crossfade",
              duration: secondsToTicks(crossfadeSec),
            },
      },
    ];
    await dispatchTimelineOps(
      ops,
      existingTransition ? "Removed crossfade." : "Added crossfade.",
      session,
    );
  };

  return (
    <div className="flex flex-col gap-3 text-xs" data-testid="inspector-clip">
      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor="insp-x" className="text-ink-muted">
            Position X (%)
          </label>
          <input
            id="insp-x"
            type="number"
            step={1}
            disabled={readOnly}
            defaultValue={ppmToPercent(item.props.transform.x)}
            onBlur={(e) =>
              void dispatchProp(
                "transform_x",
                percentToPpm(Number(e.target.value) || 0),
                "position X",
              )
            }
            className="h-8 rounded-md bg-surface-2 border border-hairline px-2 font-mono text-ink"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="insp-y" className="text-ink-muted">
            Position Y (%)
          </label>
          <input
            id="insp-y"
            type="number"
            step={1}
            disabled={readOnly}
            defaultValue={ppmToPercent(item.props.transform.y)}
            onBlur={(e) =>
              void dispatchProp(
                "transform_y",
                percentToPpm(Number(e.target.value) || 0),
                "position Y",
              )
            }
            className="h-8 rounded-md bg-surface-2 border border-hairline px-2 font-mono text-ink"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="insp-sx" className="text-ink-muted">
            Scale X (%)
          </label>
          <input
            id="insp-sx"
            type="number"
            min={1}
            step={5}
            disabled={readOnly}
            defaultValue={ppmToPercent(item.props.transform.scale_x)}
            onBlur={(e) =>
              void dispatchProp(
                "transform_scale_x",
                Math.max(10_000, percentToPpm(Number(e.target.value) || 100)),
                "scale X",
              )
            }
            className="h-8 rounded-md bg-surface-2 border border-hairline px-2 font-mono text-ink"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="insp-rot" className="text-ink-muted">
            Rotation (°)
          </label>
          <input
            id="insp-rot"
            type="number"
            step={1}
            disabled={readOnly}
            defaultValue={microDegToDeg(item.props.transform.rotation_micro_deg)}
            onBlur={(e) =>
              void dispatchProp(
                "transform_rotation_deg",
                degToMicroDeg(Number(e.target.value) || 0),
                "rotation",
              )
            }
            className="h-8 rounded-md bg-surface-2 border border-hairline px-2 font-mono text-ink"
          />
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="insp-opacity" className="text-ink-muted">
          Opacity ({ppmToPercent(item.props.opacity)}%)
        </label>
        <input
          id="insp-opacity"
          type="range"
          min={0}
          max={100}
          disabled={readOnly}
          value={ppmToPercent(item.props.opacity)}
          onChange={(e) =>
            void dispatchProp("opacity", percentToPpm(Number(e.target.value)), "opacity")
          }
          className="accent-primary"
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor="insp-crop-l" className="text-ink-muted">
            Crop Left (%)
          </label>
          <input
            id="insp-crop-l"
            type="number"
            min={0}
            max={90}
            disabled={readOnly}
            defaultValue={ppmToPercent(item.props.crop.left)}
            onBlur={(e) =>
              void dispatchProp("crop_left", percentToPpm(Number(e.target.value) || 0), "crop left")
            }
            className="h-8 rounded-md bg-surface-2 border border-hairline px-2 font-mono text-ink"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="insp-crop-r" className="text-ink-muted">
            Crop Right (%)
          </label>
          <input
            id="insp-crop-r"
            type="number"
            min={0}
            max={90}
            disabled={readOnly}
            defaultValue={ppmToPercent(item.props.crop.right)}
            onBlur={(e) =>
              void dispatchProp(
                "crop_right",
                percentToPpm(Number(e.target.value) || 0),
                "crop right",
              )
            }
            className="h-8 rounded-md bg-surface-2 border border-hairline px-2 font-mono text-ink"
          />
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="insp-gain" className="text-ink-muted">
          Audio Gain ({milliDbToDb(item.props.gain)} dB)
        </label>
        <input
          id="insp-gain"
          type="range"
          min={-60}
          max={12}
          step={0.5}
          disabled={readOnly}
          value={milliDbToDb(item.props.gain)}
          onChange={(e) => {
            if (readOnly) return;
            const ops: Op[] = [
              {
                op: "set_gain",
                target: {
                  kind: "clip",
                  seq_id: sequence.id,
                  track_id: located.trackId,
                  item_id: entry.id,
                },
                gain: dbToMilliDb(Number(e.target.value)),
              },
            ];
            void dispatchTimelineOps(ops, "Updated audio gain.", session);
          }}
          className="accent-primary"
        />
      </div>

      {canCrossfadeLeft && (
        <div className="pt-2 border-t border-hairline flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="insp-crossfade-dur" className="text-ink-muted">
              Crossfade in (s)
            </label>
            <input
              id="insp-crossfade-dur"
              type="number"
              min={0.1}
              max={5}
              step={0.1}
              disabled={readOnly || Boolean(existingTransition)}
              value={
                existingTransition ? ticksToSeconds(existingTransition.duration) : crossfadeSec
              }
              onChange={(e) => setCrossfadeSec(Number(e.target.value) || 0.5)}
              className="w-20 h-7 rounded-md bg-surface-2 border border-hairline px-2 font-mono text-ink"
            />
          </div>
          <Button
            variant={existingTransition ? "secondary" : "primary"}
            disabled={readOnly}
            onClick={() => void handleToggleCrossfade()}
            data-testid="btn-toggle-crossfade"
          >
            {existingTransition ? "Remove crossfade" : "Add crossfade"}
          </Button>
        </div>
      )}
    </div>
  );
}
