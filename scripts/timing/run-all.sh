#!/usr/bin/env bash
# Reproducible timing harness for TJR Trader.
# Usage: ./scripts/timing/run-all.sh [label]
# Writes JSON lines to docs/perf/raw/ and updates docs/perf/timings.md section.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
LABEL="${1:-baseline}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_DIR="docs/perf/raw"
mkdir -p "$OUT_DIR"

have_nm=0
[[ -d node_modules ]] && have_nm=1

time_cmd() {
  local name="$1"; shift
  local start end ms
  start=$(date +%s%N)
  "$@" >/tmp/timing-stdout.txt 2>/tmp/timing-stderr.txt || true
  end=$(date +%s%N)
  ms=$(( (end - start) / 1000000 ))
  echo "{\"name\":\"$name\",\"ms\":$ms,\"label\":\"$LABEL\"}"
}

echo "== timing label=$LABEL stamp=$STAMP =="

# Machine info
{
  echo "os: $(uname -srm)"
  echo "node: $(node -v)"
  echo "npm: $(npm -v)"
  echo "cpus: $(nproc)"
  echo "model: $(grep -m1 'model name' /proc/cpuinfo | cut -d: -f2 | xargs)"
  echo "mem_kb: $(awk '/MemTotal/ {print $2}' /proc/meminfo)"
} > "$OUT_DIR/machine-${STAMP}.txt"

RESULTS="$OUT_DIR/${LABEL}-${STAMP}.jsonl"
: > "$RESULTS"

if [[ "$have_nm" -eq 0 ]]; then
  time_cmd "npm_install" npm install | tee -a "$RESULTS"
else
  # cold-ish reinstall timing into a temp dir is expensive; measure npm ci --prefer-offline style
  echo "{\"name\":\"npm_install\",\"ms\":null,\"label\":\"$LABEL\",\"note\":\"skipped_node_modules_present\"}" | tee -a "$RESULTS"
fi

time_cmd "npm_test" npm test | tee -a "$RESULTS"
time_cmd "npm_build" npm run build | tee -a "$RESULTS"

# Hot paths (CPU)
if command -v npx >/dev/null; then
  start=$(date +%s%N)
  npx --yes tsx scripts/timing/bench-hotpaths.mjs > "$OUT_DIR/hotpaths-${LABEL}-${STAMP}.json"
  end=$(date +%s%N)
  ms=$(( (end - start) / 1000000 ))
  echo "{\"name\":\"bench_hotpaths_wall\",\"ms\":$ms,\"label\":\"$LABEL\"}" | tee -a "$RESULTS"
fi

# App startup / first render (requires env; see verify skill)
if [[ "${RUN_STARTUP_TIMING:-0}" == "1" ]]; then
  time_cmd "app_startup_first_html" node scripts/timing/startup-first-render.mjs | tee -a "$RESULTS"
fi

echo "Wrote $RESULTS"
echo "Hotpaths: $OUT_DIR/hotpaths-${LABEL}-${STAMP}.json"
