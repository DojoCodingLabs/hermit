// The small Markdown reading the docs link test needs: the targets of inline links, and GitHub's heading anchors.
// Pure and offline: nothing here fetches or follows a link, and the parser only covers what the docs use.

/** The GitHub anchor for a heading: lower case, punctuation dropped, spaces as `-`. Accents are kept. */
export function slug(heading) {
  return heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
}

/** One line with its inline code spans taken out, so a link written as an example is not read as a link. */
function withoutInlineCode(line) {
  let out = "";
  let i = 0;
  while (i < line.length) {
    if (line[i] !== "`") {
      out += line[i];
      i++;
      continue;
    }
    let j = i;
    while (line[j] === "`") j++;
    const ticks = line.slice(i, j);
    const end = line.indexOf(ticks, j);
    if (end < 0) {
      out += line.slice(i);
      break;
    }
    i = end + ticks.length;
  }
  return out;
}

/** The target inside a link's parentheses: an `<angle>` target as it stands, otherwise the first word (a title may follow). */
function targetOf(inner) {
  const t = inner.trim();
  if (!t) return "";
  if (t.startsWith("<")) {
    const end = t.indexOf(">");
    return end < 0 ? t.slice(1) : t.slice(1, end);
  }
  return t.split(/\s+/)[0] ?? "";
}

/** The targets of the inline links `[text](target)` in a Markdown text, skipping fenced code blocks and inline code.
 *  External targets (`https:`, `mailto:` and the like) are returned too, so the caller can skip them. */
export function linksIn(markdown) {
  const targets = [];
  let fence = null;
  for (const rawLine of markdown.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!fence) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      continue;
    }
    if (fence) continue;
    for (const m of withoutInlineCode(line).matchAll(/\[[^\]]*\]\(([^)]*)\)/g)) targets.push(targetOf(m[1]));
  }
  return targets;
}
