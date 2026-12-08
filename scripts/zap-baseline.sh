#!/usr/bin/env bash
set -euo pipefail
TARGET_URL="${1:-http://localhost:3000}"
docker run --rm --network host -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t "$TARGET_URL" -m 2
