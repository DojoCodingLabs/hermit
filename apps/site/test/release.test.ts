// HM-SITE-03: the download page's release fields, checked before anyone copies a hash by hand. People check the APK
// against the SHA-256 on this page, so a short hash or a link to another tag must not ship. Tests only.
import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { RELEASE, type Release } from "../lib/release.ts";
import { REPO_URL } from "../lib/site-config.mjs";

const slug = (heading: string) => heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");

/** The anchors docs/devices.md actually has: its headings outside code fences, slugged as GitHub slugs them. */
function headingAnchors(markdown: string): Set<string> {
  const anchors = new Set<string>();
  const seen = new Map<string, number>();
  let fence: string | null = null;
  for (const rawLine of markdown.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1]!;
      if (!fence) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      continue;
    }
    if (fence) continue;
    const heading = line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/);
    if (!heading) continue;
    const plain = heading[1]!.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/<[^>]+>/g, "").replace(/[`*~]/g, "");
    const base = slug(plain);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${count}`);
  }
  return anchors;
}

const devicesAnchors = headingAnchors(readFileSync(new URL("../../../docs/devices.md", import.meta.url), "utf8"));

const HEX64 = /^[0-9a-f]{64}$/;

/** What is wrong with a published release, field by field. An unpublished one is placeholders, and is fine as it stands. */
function releaseProblems(r: Release, anchors: ReadonlySet<string>): string[] {
  if (!r.published) return [];
  const problems: string[] = [];
  if (!HEX64.test(r.sha256 ?? "")) problems.push(`sha256 should be 64 lowercase hex characters, got ${JSON.stringify(r.sha256)}`);
  if (!HEX64.test(r.certSha256 ?? "")) problems.push(`certSha256 should be 64 lowercase hex characters, got ${JSON.stringify(r.certSha256)}`);
  const version = /^hermit-(.+)\.apk$/.exec(r.file)?.[1];
  if (!version) problems.push(`file should look like hermit-<version>.apk, got ${JSON.stringify(r.file)}`);
  const tag = version ? `v${version}` : undefined;

  const downloadPrefix = `${REPO_URL}/releases/download/`;
  if (!r.url) {
    problems.push("url is missing: a published release needs the link to its APK");
  } else {
    if (!r.url.startsWith(downloadPrefix)) problems.push(`url should start with ${downloadPrefix}, got ${JSON.stringify(r.url)}`);
    else if (tag && r.url.slice(downloadPrefix.length).split("/")[0] !== tag) problems.push(`url is for tag ${JSON.stringify(r.url.slice(downloadPrefix.length).split("/")[0])} but file ${JSON.stringify(r.file)} is version ${JSON.stringify(version)}`);
    if (!r.url.endsWith(`/${r.file}`)) problems.push(`url should end with /${r.file}, got ${JSON.stringify(r.url)}`);
  }

  const recipePrefix = tag ? `${REPO_URL}/blob/${tag}/docs/devices.md#` : undefined;
  if (!r.recipeUrl) {
    problems.push("recipeUrl is missing: a published release needs the link to its rebuild recipe");
  } else if (recipePrefix && !r.recipeUrl.startsWith(recipePrefix)) {
    problems.push(`recipeUrl should point at docs/devices.md at tag ${tag}, got ${JSON.stringify(r.recipeUrl)}`);
  } else if (recipePrefix && !anchors.has(r.recipeUrl.slice(recipePrefix.length))) {
    problems.push(`recipeUrl anchor ${JSON.stringify(r.recipeUrl.slice(recipePrefix.length))} matches no heading in docs/devices.md`);
  }
  return problems;
}

const good: Release = {
  published: true,
  file: "hermit-1.2.3.apk",
  url: `${REPO_URL}/releases/download/v1.2.3/hermit-1.2.3.apk`,
  sha256: "a".repeat(64),
  certSha256: "b".repeat(64),
  recipeUrl: `${REPO_URL}/blob/v1.2.3/docs/devices.md#or-build-it-yourself`,
};

describe("the download page's release (#229)", () => {
  test("today's published release has no problems", () => {
    expect(RELEASE.published).toBe(true);
    expect(releaseProblems(RELEASE, devicesAnchors)).toEqual([]);
  });

  test("an unpublished release is placeholders, and checks out as it stands", () => {
    const placeholder: Release = { published: false, file: "", url: null, sha256: null, certSha256: null, recipeUrl: null };
    expect(releaseProblems(placeholder, new Set())).toEqual([]);
  });

  test("a good made-up release gives no problems", () => {
    expect(releaseProblems(good, devicesAnchors)).toEqual([]);
  });

  test("a short hash gives one problem naming sha256", () => {
    const problems = releaseProblems({ ...good, sha256: "a".repeat(63) }, devicesAnchors);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("sha256");
  });

  test("an upper case hash gives one problem naming the field", () => {
    const upper = releaseProblems({ ...good, sha256: "A".repeat(64) }, devicesAnchors);
    expect(upper).toHaveLength(1);
    expect(upper[0]).toContain("sha256");
    const upperCert = releaseProblems({ ...good, certSha256: "B".repeat(64) }, devicesAnchors);
    expect(upperCert).toHaveLength(1);
    expect(upperCert[0]).toContain("certSha256");
  });

  test("a link to another tag gives one problem naming url and the tag", () => {
    const problems = releaseProblems({ ...good, url: `${REPO_URL}/releases/download/v9.9.9/hermit-1.2.3.apk` }, devicesAnchors);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("url");
    expect(problems[0]).toContain("v9.9.9");
  });

  test("a file name that does not match gives one problem naming file", () => {
    const problems = releaseProblems({ ...good, file: "other-1.2.3.apk", url: `${REPO_URL}/releases/download/v1.2.3/other-1.2.3.apk` }, devicesAnchors);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("file");
  });

  test("a recipe link to another tag, or at a missing heading, gives one problem", () => {
    const otherTag = releaseProblems({ ...good, recipeUrl: `${REPO_URL}/blob/v9.9.9/docs/devices.md#or-build-it-yourself` }, devicesAnchors);
    expect(otherTag).toHaveLength(1);
    expect(otherTag[0]).toContain("recipeUrl");
    const missingAnchor = releaseProblems({ ...good, recipeUrl: `${REPO_URL}/blob/v1.2.3/docs/devices.md#no-such-heading` }, devicesAnchors);
    expect(missingAnchor).toHaveLength(1);
    expect(missingAnchor[0]).toContain("recipeUrl");
  });
});
