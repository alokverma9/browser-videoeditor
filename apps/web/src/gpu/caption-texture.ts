/**
 * Renders a caption overlay into an OffscreenCanvas (or HTMLCanvasElement fallback)
 * for upload as a WebGPU texture.
 */
export function renderCaptionSurface(
  text: string,
  width: number,
  height: number,
): OffscreenCanvas | HTMLCanvasElement {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));

  const surface: OffscreenCanvas | HTMLCanvasElement =
    typeof OffscreenCanvas !== "undefined"
      ? new OffscreenCanvas(safeW, safeH)
      : Object.assign(document.createElement("canvas"), { width: safeW, height: safeH });

  const ctx = surface.getContext("2d") as
    | OffscreenCanvasRenderingContext2D
    | CanvasRenderingContext2D
    | null;
  if (!ctx) return surface;

  ctx.clearRect(0, 0, safeW, safeH);
  const trimmed = text.trim();
  if (!trimmed) return surface;

  const fontSize = Math.max(18, Math.round(safeH * 0.042));
  ctx.font = `600 ${fontSize}px Inter, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const metrics = ctx.measureText(trimmed);
  const padX = Math.round(fontSize * 0.65);
  const padY = Math.round(fontSize * 0.35);
  const boxW = Math.min(safeW - 32, Math.ceil(metrics.width) + padX * 2);
  const boxH = fontSize + padY * 2;
  const centerX = safeW / 2;
  const centerY = safeH * 0.86;

  ctx.fillStyle = "rgba(11, 13, 16, 0.78)";
  const rx = centerX - boxW / 2;
  const ry = centerY - boxH / 2;
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(rx, ry, boxW, boxH, 8);
  } else {
    ctx.rect(rx, ry, boxW, boxH);
  }
  ctx.fill();

  ctx.fillStyle = "#E8EBF0";
  ctx.fillText(trimmed, centerX, centerY, boxW - padX);

  return surface;
}
