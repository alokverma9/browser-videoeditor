import { COPY } from "../../content/en.js";
import type { UserMediaError } from "../../media/codec-probe.js";
import type { AssetRecord } from "../../storage/idb.js";
import { Button } from "../../ui/Button.js";
import { TaskTray } from "../../ui/TaskTray.js";
import { UnsupportedCodecBanner } from "../../ui/UnsupportedCodecBanner.js";

export interface AssetPanelItem {
  asset: AssetRecord;
  thumbnailUrl?: string | undefined;
  proxyReady?: boolean | undefined;
  error?: UserMediaError | undefined;
}

export interface AssetPanelProps {
  items: AssetPanelItem[];
  importError?: UserMediaError | null | undefined;
  onDismissImportError?: (() => void) | undefined;
  onImportFiles?: ((files: FileList) => void) | undefined;
  onRelinkAsset?: ((assetId: string) => void) | undefined;
}

/**
 * Project Asset Panel displaying imported media, status badges, thumbnails,
 * error banners, and the background task tray (P5-T09).
 */
export function AssetPanel({
  items,
  importError,
  onDismissImportError,
  onImportFiles,
  onRelinkAsset,
}: AssetPanelProps) {
  return (
    <section
      aria-label="Media assets"
      className="flex h-full flex-col gap-3 p-3 text-sm text-text"
      onDragOver={(e) => {
        if (onImportFiles) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!onImportFiles) return;
        e.preventDefault();
        if (e.dataTransfer.files.length > 0) {
          onImportFiles(e.dataTransfer.files);
        }
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-medium text-text">Media Assets</h2>
        {onImportFiles ? (
          <label
            data-testid="btn-import-media"
            className="cursor-pointer rounded bg-accent px-2.5 py-1 text-xs font-medium text-surface-0 hover:opacity-90"
          >
            Import media
            <input
              type="file"
              multiple
              accept="video/*,audio/*"
              className="sr-only"
              data-testid="input-import-media"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  onImportFiles(e.target.files);
                  e.target.value = "";
                }
              }}
            />
          </label>
        ) : null}
      </div>

      {importError ? (
        <UnsupportedCodecBanner
          error={importError}
          {...(onDismissImportError ? { onDismiss: onDismissImportError } : {})}
        />
      ) : null}

      {items.length === 0 ? (
        <p className="rounded border border-dashed border-border p-4 text-xs text-text-muted">
          {COPY.empty.assets}
        </p>
      ) : (
        <ul className="flex flex-1 flex-col gap-2 overflow-y-auto">
          {items.map(({ asset, thumbnailUrl, proxyReady, error }) => (
            <li
              key={asset.assetId}
              className="flex flex-col gap-2 rounded-md border border-border bg-surface-1 p-2"
            >
              <div className="flex items-center gap-2">
                {thumbnailUrl ? (
                  <img
                    src={thumbnailUrl}
                    alt={`${asset.name} thumbnail`}
                    className="h-10 w-16 shrink-0 rounded object-cover"
                  />
                ) : (
                  <div className="flex h-10 w-16 shrink-0 items-center justify-center rounded bg-surface-2 font-mono text-[10px] text-text-muted">
                    {asset.codecs[0] ?? "MEDIA"}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-text">{asset.name}</p>
                  <p className="text-[11px] text-text-muted">
                    {asset.contentHash ? "Verified" : "Hashing…"}
                    {proxyReady ? " · Proxy ready" : ""}
                    {asset.status === "missing" ? " · Missing" : ""}
                  </p>
                </div>
                {asset.status === "missing" && onRelinkAsset ? (
                  <Button variant="secondary" onClick={() => onRelinkAsset(asset.assetId)}>
                    Relink file
                  </Button>
                ) : null}
              </div>
              {error ? <UnsupportedCodecBanner error={error} /> : null}
            </li>
          ))}
        </ul>
      )}

      <TaskTray />
    </section>
  );
}
