# Pinned toolchain for the reproducible-APK check (#26): the same Node, JDK, Android SDK
# pieces and pnpm lockfile tooling as .github/workflows/release-apk.yml, at one fixed
# absolute path (/build/hermit) on every machine. The fixed path matters: absolute clone
# paths are embedded in the JS bundle (QVAC worker file:// imports) and hashed into
# native build-ids, so two builds match only when the path is the same.
# Everything below is pinned: the base image by digest (linux/amd64 only, because the
# NDK's Linux tools are x86_64-only), the JDK and downloads by SHA-256, and the SDK
# packages, Gradle and pnpm by exact version.
FROM --platform=linux/amd64 node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8

ENV JAVA_HOME=/opt/temurin-17 \
    ANDROID_HOME=/opt/android-sdk \
    ANDROID_SDK_ROOT=/opt/android-sdk \
    GRADLE_HOME=/opt/gradle-9.4.1 \
    PATH=/opt/temurin-17/bin:/opt/gradle-9.4.1/bin:/opt/android-sdk/cmdline-tools/latest/bin:$PATH

ARG TEMURIN_URL=https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.21.1%2B2/OpenJDK17U-jdk_x64_linux_hotspot_17.0.21.1_2.tar.gz
ARG TEMURIN_SHA256=0b0ac5eab6db6abaec68c9913bcddb31321e5da411c45073d520d9c125e6f7b4
ARG CMDLINE_TOOLS_URL=https://dl.google.com/android/repository/commandlinetools-linux-13114758_latest.zip
ARG CMDLINE_TOOLS_SHA256=7ec965280a073311c339e571cd5de778b9975026cfcbe79f2b1cdcb1e15317ee
ARG GRADLE_VERSION=9.4.1
ARG GRADLE_SHA256=2ab2958f2a1e51120c326cad6f385153bb11ee93b3c216c5fccebfdfbb7ec6cb

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl python3 tar unzip \
    && rm -rf /var/lib/apt/lists/*

# Temurin 17, the same JDK distribution release-apk.yml sets up with actions/setup-java.
RUN mkdir -p /opt/temurin-17 \
    && curl -fsSL --retry 3 -o /tmp/temurin.tar.gz "$TEMURIN_URL" \
    && echo "${TEMURIN_SHA256}  /tmp/temurin.tar.gz" | sha256sum -c - \
    && tar -xzf /tmp/temurin.tar.gz -C /opt/temurin-17 --strip-components=1 \
    && rm /tmp/temurin.tar.gz \
    && java -version

RUN mkdir -p "$ANDROID_HOME/cmdline-tools" \
    && curl -fsSL -o /tmp/cmdtools.zip "$CMDLINE_TOOLS_URL" \
    && echo "${CMDLINE_TOOLS_SHA256}  /tmp/cmdtools.zip" | sha256sum -c - \
    && unzip -q /tmp/cmdtools.zip -d /tmp/cmdtools \
    && mv /tmp/cmdtools/cmdline-tools "$ANDROID_HOME/cmdline-tools/latest" \
    && rm /tmp/cmdtools.zip \
    && yes | sdkmanager --sdk_root="$ANDROID_HOME" --licenses >/dev/null \
    && sdkmanager --sdk_root="$ANDROID_HOME" \
         "platforms;android-37.0" "build-tools;37.0.0" "ndk;29.0.14206865" "cmake;3.22.1"

# The Gradle wrapper itself downloads from services.gradle.org, which redirects to GitHub
# release assets; fetch the same pinned distribution directly and verify its hash. No
# mirror fallback: an unreachable host should fail the build, not silently use another one.
RUN curl -fsSL --retry 3 -o /tmp/gradle.zip "https://services.gradle.org/distributions/gradle-${GRADLE_VERSION}-bin.zip" \
    && echo "${GRADLE_SHA256}  /tmp/gradle.zip" | sha256sum -c - \
    && unzip -q /tmp/gradle.zip -d /opt \
    && rm /tmp/gradle.zip

RUN npm install -g pnpm@10.15.1

WORKDIR /build/hermit
ENV VERSION=0.1.0-preview.1 CODE=412
CMD ["bash", "scripts/repro/build-in-container.sh", "/out/app.apk"]
