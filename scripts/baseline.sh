#!/bin/sh
set -eu
out="${1:-docs/capacity.md}"
{
  echo "# Capacity baseline"
  echo
  echo "Recorded on $(date -u +%Y-%m-%dT%H:%M:%SZ) from this machine. Re-run \`scripts/baseline.sh\` on the VPS before go-live. The figures below are from the build environment unless you ran the script on \`vmi3541295\`."
  echo
  echo '```'
  echo "$ uname -a"
  uname -a || true
  echo "$ nproc"
  nproc || true
  echo "$ free -h"
  free -h || true
  echo "$ df -h /"
  df -h / || true
  echo '```'
  echo
  echo "Phase 1 container caps in docker-compose.yml: API 192m, dashboard 256m, queue worker 128m, scheduler 96m, Redis 128m (maxmemory 96mb). Postgres stays on the existing instance and is not bundled in production."
} > "$out"
echo "wrote $out"
