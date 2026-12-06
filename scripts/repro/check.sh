#!/bin/bash
# The reproducible-APK check (#26): build the preview APK twice, from two clean copies of
# this tree, inside the pinned container at the same absolute path (/build/hermit), and
# compare the two files apart from META-INF/ (signatures). Exits nonzero when they differ.
# Needs Docker and Python 3 on the host. VERSION and CODE (the versionName/versionCode
# stamped into app.json) default to the Dockerfile's; override them to check a release:
#   VERSION=0.1.0 CODE=412 bash scripts/repro/check.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

IMAGE="${REPRO_IMAGE:-hermit-repro:local}"
export VERSION="${VERSION:-0.1.0-preview.1}"
export CODE="${CODE:-412}"

docker build -f scripts/repro/Dockerfile -t "$IMAGE" scripts/repro

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
for run in 1 2; do
  SRC="$WORK/src$run"
  mkdir -p "$SRC" "$WORK/out$run"
  tar --exclude=.git --exclude=node_modules --exclude='*/node_modules' \
      --exclude=apps/mobile/android --exclude=apps/mobile/ios \
      --exclude=apps/mobile/preview/dist --exclude=apps/mobile/preview/out \
      --exclude=apps/mobile/worklets/wallet/dist --exclude=qvac \
      -cf - . | (cd "$SRC" && tar -xf -)
  echo "== build $run (VERSION=$VERSION CODE=$CODE) =="
  docker run --rm -e VERSION -e CODE \
    -v "$SRC:/build/hermit" -v "$WORK/out$run:/out" \
    "$IMAGE" bash scripts/repro/build-in-container.sh /out/app.apk
done

python3 scripts/repro/compare-apks.py "$WORK/out1/app.apk" "$WORK/out2/app.apk"
