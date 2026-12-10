#!/usr/bin/env bash
set -euo pipefail

# Generate small, deterministic synthetic media fixtures for Phase 5+ tests.
# Uses local `ffmpeg` when available, or Docker `linuxserver/ffmpeg` / `jrottenberg/ffmpeg`.
# Total output budget: <= 5 MiB (actual ~200 KiB).

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${ROOT_DIR}/fixtures/media"
MAX_TOTAL_BYTES=$((5 * 1024 * 1024))

mkdir -p "${OUT_DIR}"

run_ffmpeg() {
  if command -v ffmpeg >/dev/null 2>&1; then
    ffmpeg "$@"
  elif command -v docker >/dev/null 2>&1; then
    docker run --rm -v "${OUT_DIR}:/work" -w /work jrottenberg/ffmpeg:6.1-alpine "$@"
  else
    echo "error: neither ffmpeg nor docker is available" >&2
    exit 1
  fi
}

# When running inside Docker, paths must be relative to /work
if command -v ffmpeg >/dev/null 2>&1; then
  P="${OUT_DIR}"
else
  P="/work"
fi

echo "Generating synthetic media fixtures in ${OUT_DIR}..."

# 1. H.264 High + AAC-LC MP4 (320x240, 30fps, 2s)
run_ffmpeg -y -hide_banner -loglevel error \
  -f lavfi -i "testsrc=duration=2:size=320x240:rate=30" \
  -f lavfi -i "sine=frequency=440:duration=2:sample_rate=48000" \
  -c:v libx264 -pix_fmt yuv420p -profile:v high -c:a aac -b:a 128k \
  -movflags +faststart \
  "${P}/h264_aac.mp4"

# 2. HEVC (hvc1) + AAC-LC MOV (320x240, 30fps, 2s)
run_ffmpeg -y -hide_banner -loglevel error \
  -f lavfi -i "testsrc=duration=2:size=320x240:rate=30" \
  -f lavfi -i "sine=frequency=523:duration=2:sample_rate=48000" \
  -c:v libx265 -tag:v hvc1 -pix_fmt yuv420p -c:a aac -b:a 128k \
  "${P}/hevc_aac.mov"

# 3. VFR H.264 + AAC-LC MP4 (15fps for 1s -> 60fps for 1s, with B-frames)
run_ffmpeg -y -hide_banner -loglevel error \
  -f lavfi -i "testsrc=duration=1:size=320x240:rate=15" \
  -f lavfi -i "testsrc=duration=1:size=320x240:rate=60" \
  -f lavfi -i "sine=frequency=660:duration=2:sample_rate=48000" \
  -filter_complex "[0:v][1:v]concat=n=2:v=1:a=0[v]" -map "[v]" -map "2:a" \
  -fps_mode vfr -c:v libx264 -pix_fmt yuv420p -c:a aac -b:a 128k \
  "${P}/vfr_phone.mp4"

# 4. VP9 + Opus WebM (320x240, 30fps, 2s)
run_ffmpeg -y -hide_banner -loglevel error \
  -f lavfi -i "testsrc=duration=2:size=320x240:rate=30" \
  -f lavfi -i "sine=frequency=880:duration=2:sample_rate=48000" \
  -c:v libvpx-vp9 -b:v 200k -c:a libopus -b:a 64k \
  "${P}/vp9_opus.webm"

TOTAL_BYTES=$(du -sb "${OUT_DIR}" | awk '{print $1}')
echo "Generated fixtures total size: ${TOTAL_BYTES} bytes (limit: ${MAX_TOTAL_BYTES} bytes)"
if [ "${TOTAL_BYTES}" -gt "${MAX_TOTAL_BYTES}" ]; then
  echo "error: fixtures exceed 5 MiB budget" >&2
  exit 1
fi
