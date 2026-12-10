import type { SequenceView } from "@frameforge/schemas";
import { formatTickTimecode } from "../../audio/mixer-core.js";
import { getClipLabel } from "./timeline-canvas.js";
import { useTimelineStore } from "./timeline-store.js";

export interface TimelineAccessibleMirrorProps {
  sequence: SequenceView | null;
  onSelectItem: (itemId: string) => void;
}

/**
 * Visually-hidden ARIA tree mirroring the canvas timeline (tracks -> clips)
 * plus a polite live region for timeline operation announcements.
 */
export function TimelineAccessibleMirror({
  sequence,
  onSelectItem,
}: TimelineAccessibleMirrorProps) {
  const selectedItemIds = useTimelineStore((s) => s.selectedItemIds);
  const announcement = useTimelineStore((s) => s.announcement);

  if (!sequence) {
    return (
      <div className="sr-only" aria-live="polite" data-testid="timeline-live-region">
        {announcement}
      </div>
    );
  }

  return (
    <div className="sr-only">
      <div aria-live="polite" data-testid="timeline-live-region">
        {announcement}
      </div>
      <div role="tree" aria-label={`Timeline for ${sequence.name}`}>
        {sequence.tracks.map((track) => (
          <div
            key={track.id}
            role="treeitem"
            tabIndex={0}
            aria-expanded="true"
            aria-selected={false}
            aria-label={`${track.name} (${track.kind})`}
          >
            <fieldset className="border-0 p-0 m-0">
              {track.items
                .filter((entry) => entry.item.type !== "gap")
                .slice(0, 100)
                .map((entry) => {
                  const selected = selectedItemIds.includes(entry.id);
                  const startTc = formatTickTimecode(
                    entry.start,
                    sequence.timebase.num,
                    sequence.timebase.den,
                  );
                  const durTc = formatTickTimecode(
                    entry.duration,
                    sequence.timebase.num,
                    sequence.timebase.den,
                  );
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      role="treeitem"
                      aria-selected={selected}
                      onClick={() => onSelectItem(entry.id)}
                    >
                      {`${getClipLabel(entry)}, start ${startTc}, duration ${durTc}`}
                    </button>
                  );
                })}
            </fieldset>
          </div>
        ))}
      </div>
    </div>
  );
}
