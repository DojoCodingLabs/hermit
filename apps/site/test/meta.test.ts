// #267: the metadata of every page, without a build. pageMetadata and chooserMetadata (lib/meta.ts) give each page its
// title, description, canonical address, hreflang alternates and link preview, on the copy translator (lib/i18n.ts)
// returns, so these tests ask the translator too and a copy change doesn't break them. Tests only: lib/meta.ts, the
// locale files and everything else under apps/site stay as they are.
import { describe, expect, test } from "vitest";
import { BRAND_FILES } from "../lib/brand.mjs";
import { href, isLang, LANGS, LOCALE, translator, type Lang, type Page } from "../lib/i18n";
import { chooserMetadata, OG_IMAGE, pageMetadata } from "../lib/meta";
import { SITE_URL } from "../lib/site-config.mjs";

/** Open Graph's locale names (language_TERRITORY): es_LA is the one link previews know for Latin American Spanish. */
const OG_LOCALE: Readonly<Record<Lang, string>> = { en: "en_US", es: "es_LA" };

/** The three pages of the site: the home, the privacy policy and the download page. */
const PAGES: ReadonlyArray<["HM-SITE-01" | "HM-SITE-02" | "HM-SITE-03", Page]> = [
  ["HM-SITE-01", ""],
  ["HM-SITE-02", "privacy/"],
  ["HM-SITE-03", "download/"],
];

describe("lib/meta.ts", () => {
  describe("pageMetadata", () => {
    for (const lang of LANGS) {
      for (const [screen, page] of PAGES) {
        test(`${screen} in ${lang} carries the copy, the addresses and the preview`, () => {
          const t = translator(lang);
          const m = pageMetadata(lang, screen, page);
          // The copy comes from the translator, so a copy change moves both together.
          expect(m.title).toBe(t(`${screen}.metaTitle`));
          expect(m.description).toBe(t(`${screen}.metaDescription`));
          // The canonical address is the page's own in this language, and the alternates point at the same page in
          // each language, with the chooser at the root as the default.
          expect(m.alternates?.canonical).toBe(href(lang, page));
          expect(m.alternates?.languages).toEqual({
            "es-419": href("es", page),
            en: href("en", page),
            "x-default": "/",
          });
          // The link preview: the same copy and address in Open Graph and in the Twitter card, one image from
          // OG_IMAGE with the common alt text, and the locale of the page's language plus the other one.
          const image = { url: OG_IMAGE.url, width: OG_IMAGE.width, height: OG_IMAGE.height, alt: t("common.ogAlt") };
          expect(m.openGraph?.title).toBe(m.title);
          expect(m.openGraph?.description).toBe(m.description);
          expect(m.openGraph?.url).toBe(href(lang, page));
          expect(m.openGraph?.images).toEqual([image]);
          expect(m.twitter?.images).toEqual(m.openGraph?.images);
          expect(m.openGraph?.locale).toBe(OG_LOCALE[lang]);
          expect(m.openGraph?.alternateLocale).toEqual([OG_LOCALE[LOCALE[lang].other]]);
          // Relative paths resolve against the site's address.
          expect(String(m.metadataBase)).toBe(new URL(SITE_URL).href);
        });
      }
    }

    test("chooserMetadata points at the chooser, with the home page's alternates, in Spanish", () => {
      const m = chooserMetadata();
      expect(m.alternates?.canonical).toBe("/");
      expect(m.alternates?.languages).toEqual({
        "es-419": href("es", ""),
        en: href("en", ""),
        "x-default": "/",
      });
      expect(m.openGraph?.locale).toBe("es_LA");
    });

    test("the preview image is a brand file the build copies from docs/brand", () => {
      expect(OG_IMAGE.url.startsWith("/brand/")).toBe(true);
      expect(BRAND_FILES, `OG_IMAGE.url ${OG_IMAGE.url}`).toContain(OG_IMAGE.url.slice("/brand/".length));
    });
  });

  describe("lib/i18n.ts", () => {
    test("a missing key is named with its language", () => {
      expect(() => translator("es")("HM-SITE-99.nope")).toThrow(/Missing copy key HM-SITE-99\.nope \(es\)/);
    });

    test("a placeholder with no value is named in the error", () => {
      expect(() => translator("en")("HM-SITE-02.updated")).toThrow(/needs \{date\}/);
    });

    test("isLang accepts only the two URL segments, es and en", () => {
      expect([...LANGS]).toEqual(["es", "en"]);
      for (const lang of LANGS) expect(isLang(lang), lang).toBe(true);
      expect(isLang("es-419")).toBe(false);
      expect(isLang("EN")).toBe(false);
    });
  });
});
