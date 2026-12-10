import { useTaskTrayStore } from "../features/assets/task-tray-store.js";
import { Button } from "./Button.js";

/**
 * Background media task tray showing hash, waveform, thumbnail, and proxy jobs (P5-T09).
 */
export function TaskTray() {
  const tasks = useTaskTrayStore((s) => s.tasks);
  const cancelTask = useTaskTrayStore((s) => s.cancelTask);
  const clearFinished = useTaskTrayStore((s) => s.clearFinished);

  if (tasks.length === 0) {
    return null;
  }

  const hasFinished = tasks.some(
    (t) => t.status === "done" || t.status === "canceled" || t.status === "error",
  );

  return (
    <section
      aria-label="Background media tasks"
      className="flex flex-col gap-2 rounded-md border border-border bg-surface-1 p-3 text-xs text-text"
    >
      <div className="flex items-center justify-between">
        <h3 className="font-medium text-text">Background tasks ({tasks.length})</h3>
        {hasFinished ? (
          <Button variant="ghost" onClick={clearFinished}>
            Clear finished
          </Button>
        ) : null}
      </div>
      <ul className="flex flex-col gap-2">
        {tasks.map((task) => {
          const pct = Math.round(task.progress * 100);
          return (
            <li
              key={task.id}
              className="flex flex-col gap-1 rounded border border-border bg-surface-2 p-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium">{task.label}</span>
                <span className="shrink-0 font-mono text-text-muted">
                  {task.status === "running" || task.status === "queued" ? `${pct}%` : task.status}
                </span>
              </div>
              <div
                role="progressbar"
                aria-label={task.label}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pct}
                className="h-1.5 w-full overflow-hidden rounded bg-surface-0"
              >
                <div className="h-full bg-accent transition-all" style={{ width: `${pct}%` }} />
              </div>
              {task.error ? <p className="text-danger">{task.error}</p> : null}
              {(task.status === "running" || task.status === "queued") && task.cancel ? (
                <div className="flex justify-end">
                  <Button variant="ghost" onClick={() => cancelTask(task.id)}>
                    Cancel
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
