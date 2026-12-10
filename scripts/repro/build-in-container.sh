#!/bin/bash
# Runs inside the repro container with the source at /build/hermit (see Dockerfile).
# Mirrors .github/workflows/release-apk.yml step for step, ending with an unsigned-by-any
# key of the builder's own (no signing env is set here, so Gradle debug-signs): the check
# compares contents apart from the META-INF signature files, so the signer does not matter. Usage:
#   build-in-container.sh <output apk path>
set -euo pipefail
cd /build/hermit
OUT="${1:-/out/app.apk}"
mkdir -p "$(dirname "$OUT")"

# The app's version from the tag (versionName), and CODE as its versionCode: the same
# step the release workflow runs before building.
node -e '
  const fs = require("node:fs");
  const path = "apps/mobile/app.json";
  const app = JSON.parse(fs.readFileSync(path, "utf8"));
  app.expo.version = process.env.VERSION;
  app.expo.android.versionCode = Number(process.env.CODE);
  fs.writeFileSync(path, JSON.stringify(app, null, 2) + "\n");
'

pnpm install --frozen-lockfile
(cd apps/mobile && npx expo prebuild --platform android --no-install)
node scripts/qvac-bundle.mjs
node apps/mobile/worklets/wallet/build.mjs
/opt/gradle-9.4.1/bin/gradle -p apps/mobile/android :app:assembleRelease --no-daemon --max-workers=4 \
  "-Dorg.gradle.jvmargs=-Xmx3g -XX:MaxMetaspaceSize=1g -Dfile.encoding=UTF-8"
cp apps/mobile/android/app/build/outputs/apk/release/app-release.apk "$OUT"
echo "built $OUT"
