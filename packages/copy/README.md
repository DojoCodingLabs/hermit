# Copy in Hermit

Every string a person sees in the app is a key in this package: [`locales/en.json`](locales/en.json) and
[`locales/es-419.json`](locales/es-419.json), read through the translator in [`src/index.ts`](src/index.ts). Spanish
and English are first class: a string exists in both or it does not exist.

## Naming a key

A key is `HM-XXX-NN.element` for one screen, or `common.*` for a string every screen shares, as `KEY_PATTERN` in
[`src/index.ts`](src/index.ts) requires. For example `HM-APPR-01.approve` is one screen's string and `common.retry`
is shared:

```json
"HM-APPR-01.approve": "Approve with {biometric}",
"common.retry": "Try again"
```

## Add a string

1. Name it as above.
2. Add the same key to both locale files, with the same `{placeholders}` in both. A test holds the two files to
   exactly the same keys and placeholders.
3. Use it with `t` from [`apps/mobile/src/i18n.ts`](../../apps/mobile/src/i18n.ts), passing a value for every
   placeholder: `t("common.retry")`, or `t("HM-APPR-01.approve")` where the phone's biometric name fills
   `{biometric}` by default.

## When a key or a value is missing

The translator throws a `CopyError` instead of returning an empty string: `Missing copy key ...` for a key that is
not there, and `Copy key ... needs {name}.` for a placeholder the call did not fill. A forgotten string fails the
tests instead of shipping blank.

## Counts

`tCount()` in `apps/mobile/src/i18n.ts` says a count right: with a count of 1 it uses the `key.one` form when the
copy has one, and `key` otherwise. The count fills `{count}` either way. One pair that exists today:

```json
"HM-SET-02.count": "{count} times",
"HM-SET-02.count.one": "{count} time"
```

In Spanish the same pair is `"{count} veces"` and `"{count} vez"`.

## House style

The tests in [`test/copy.test.ts`](test/copy.test.ts) hold the copy to it:

- no em or en dashes in either locale;
- Latin American Spanish (es-419), and tú, never vos: "Tienes un recordatorio:" (`HM-CHAT-01.reminders.one`), not a
  voseo form. The tú test names the key it flags.
- any Spanish the phone reports resolves to es-419, and everything else to English (`resolveLocale`).

## Tests

```sh
pnpm --filter @hermit/copy test
pnpm --filter @hermit/mobile test
```

The first runs this package's tests (key shape, key and placeholder parity, house style, the translator). The
second includes the test in `apps/mobile/src/copy-keys.test.ts` that every literal key named in the app and package
source exists in both locales.

## The website

The website has its own locale files in [`apps/site/locales`](../../apps/site/locales), with the same rules: the
same keys in both, the same placeholders, no em or en dashes, and tú in Spanish. It does not read this package.
