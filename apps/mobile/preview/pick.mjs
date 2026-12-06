// Dev-only and pure: the shots one run of shoot.mjs takes, so the filter can be checked without a browser.
// A shot is taken for each of its themes and languages, as a file named `${shot.file}-${theme}-${lang}.png`;
// a filter keeps only the files that contain it, as the loop in shoot.mjs always did.
export function pickShots(shots, filter) {
  const picked = [];
  for (const shot of shots) {
    for (const theme of shot.themes) {
      for (const lang of shot.langs) {
        const file = `${shot.file}-${theme}-${lang}.png`;
        if (filter && !file.includes(filter)) continue;
        picked.push({ shot, theme, lang, file });
      }
    }
  }
  return picked;
}
