# Hermit website

The website at [joinhermit.com](https://joinhermit.com) lives in `apps/site`. It is a
static export: no server functions, cookies, analytics or third-party scripts. English
pages are under `/en/` and Spanish pages under `/es/`, each with a privacy page and a
download page. The root address is a language chooser; on Vercel the browser's language
decides before the chooser is reached.

`next build` writes plain files to `out/`, and no page needs JavaScript.
[`scripts/finalize.mjs`](scripts/finalize.mjs), run at the end of the build, removes every
script tag, preload and JavaScript or payload file Next leaves behind. The only scripts
that stay are the two inline theme scripts in [`lib/theme.mjs`](lib/theme.mjs), which set
the theme before the first paint and run its switch. The content security policy in
[`vercel.json`](vercel.json) allows exactly those two, by hash, and nothing else.

## Commands

From the repository root, after `pnpm install`:

```sh
pnpm --filter @hermit/site build
pnpm --filter @hermit/site check
pnpm --filter @hermit/site test
pnpm --filter @hermit/site typecheck
```

- `build` copies the brand files, builds the static export into `apps/site/out` and
  strips Next's scripts from it.
- `check` checks the built `out/` (run `build` first): the pages and styles load nothing
  from elsewhere, no JavaScript is left but the two theme scripts, the partners line is as
  [`lib/site-config.mjs`](lib/site-config.mjs) says, the brand files and store badges are
  unmodified, and a published release has every field filled.
- `test` runs the Vitest tests: copy keys and placeholders, the release fields, badges,
  theme and contrast, and the checks above on made-up pages.
- `typecheck` runs TypeScript over the site's source and tests.

These commands are written for macOS and Linux today. The build script sets its telemetry
variable the POSIX way, and `check` assumes forward slashes in file paths, so neither
behaves on Windows yet.

## Look at it

There is no dev script. Serve the built files with any static file server, for example
Python's, from the repository root:

```sh
python3 -m http.server 8000 --directory apps/site/out
```

Then open <http://localhost:8000/> and pick a language, or go straight to
<http://localhost:8000/en/> or <http://localhost:8000/es/>.

## Words

Every string a person sees is a key in [`locales/en.json`](locales/en.json) and
[`locales/es-419.json`](locales/es-419.json), with the same keys and the same
`{placeholders}` in both. The rules are the app copy's rules, from `packages/copy`: plain
words, short sentences, no em or en dashes, and Latin American Spanish that uses tú.
[`test/locales.test.ts`](test/locales.test.ts) holds the keys, placeholders and dashes to
that.

## Brand files

[`docs/brand`](../../docs/brand) is the source of truth, under the logo lock: the drawing
is served as it is, never redrawn or recolored. The build first runs
[`scripts/copy-brand.mjs`](scripts/copy-brand.mjs), which copies the files listed in
[`lib/brand.mjs`](lib/brand.mjs) from there into `public/brand`, byte for byte. `check`
fails if a served copy differs from its source.

## The download page

The download page reads [`lib/release.ts`](lib/release.ts): the APK's file name and link,
its SHA-256, the signing certificate's SHA-256 and the rebuild recipe's link. A maintainer
updates it for each preview release, following the tag and release steps in
[CONTRIBUTING.md, For maintainers](../../CONTRIBUTING.md#for-maintainers). While
`published` is false every field is a placeholder and the page shows its pending notice
instead.
