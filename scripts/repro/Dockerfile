# Pinned toolchain for the reproducible-APK check (#26): the same Node, JDK, Android SDK
# pieces and pnpm lockfile tooling as .github/workflows/release-apk.yml, at one fixed
# absolute path (/build/hermit) on every machine. The fixed path matters: absolute clone
# paths are embedded in the JS bundle (QVAC worker file:// imports) and hashed into
# native build-ids, so two builds match only when the path is the same.
FROM node:24-bookworm-slim

ENV JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 \
    ANDROID_HOME=/opt/android-sdk \
    ANDROID_SDK_ROOT=/opt/android-sdk \
    GRADLE_HOME=/opt/gradle-9.4.1 \
    PATH=/opt/gradle-9.4.1/bin:/opt/android-sdk/cmdline-tools/latest/bin:$PATH

ARG CMDLINE_TOOLS_URL=https://dl.google.com/android/repository/commandlinetools-linux-13114758_latest.zip
ARG GRADLE_VERSION=9.4.1
ARG GRADLE_SHA256=2ab2958f2a1e51120c326cad6f385153bb11ee93b3c216c5fccebfdfbb7ec6cb

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl python3 unzip openjdk-17-jdk-headless \
    && rm -rf /var/lib/apt/lists/*

RUN mkdir -p "$ANDROID_HOME/cmdline-tools" \
    && curl -fsSL -o /tmp/cmdtools.zip "$CMDLINE_TOOLS_URL" \
    && unzip -q /tmp/cmdtools.zip -d /tmp/cmdtools \
    && mv /tmp/cmdtools/cmdline-tools "$ANDROID_HOME/cmdline-tools/latest" \
    && rm /tmp/cmdtools.zip \
    && yes | sdkmanager --sdk_root="$ANDROID_HOME" --licenses >/dev/null \
    && sdkmanager --sdk_root="$ANDROID_HOME" \
         "platforms;android-37.0" "build-tools;37.0.0" "ndk;29.0.14206865" "cmake;3.22.1"

# The Gradle wrapper itself downloads from services.gradle.org, which redirects to GitHub
# release assets; fetch the same pinned distribution directly and verify its hash, with a
# mirror as fallback for networks that cannot reach GitHub release assets.
RUN { curl -fsSL --retry 3 -o /tmp/gradle.zip "https://services.gradle.org/distributions/gradle-${GRADLE_VERSION}-bin.zip" \
      || curl -fsSL --retry 3 -o /tmp/gradle.zip "https://mirrors.cloud.tencent.com/gradle/gradle-${GRADLE_VERSION}-bin.zip"; } \
    && echo "${GRADLE_SHA256}  /tmp/gradle.zip" | sha256sum -c - \
    && unzip -q /tmp/gradle.zip -d /opt \
    && rm /tmp/gradle.zip

RUN npm install -g pnpm@10.15.1

WORKDIR /build/hermit
ENV VERSION=0.1.0-preview.1 CODE=412
CMD ["bash", "scripts/repro/build-in-container.sh", "/out/app.apk"]
