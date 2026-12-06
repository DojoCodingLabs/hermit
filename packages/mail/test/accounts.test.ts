// #219: how a request picks the email account (US-MAIL-08). Tests only, accounts.ts is unchanged.
import { describe, expect, test } from "vitest";
import { accountName, MemoryMailAccountStore, resolveAccounts, type MailAccount } from "../src/accounts.ts";

const gmail: MailAccount = { id: "a1", provider: "gmail", address: "ana.personal@example.com", label: "personal", credentialId: "c1", createdAt: 1 };
const outlook: MailAccount = { id: "a2", provider: "outlook", address: "ana.trabajo@example.com", label: "trabajo", credentialId: "c2", createdAt: 2 };
const imap: MailAccount = { id: "a3", provider: "imap", address: "bot@example.com", credentialId: "c3", createdAt: 3 };
const accounts: MailAccount[] = [gmail, outlook, imap];

const ids = (r: ReturnType<typeof resolveAccounts>): string[] => {
  if (!r.ok) throw new Error(`expected ok, got: ${r.modelText}`);
  return r.accounts.map((a) => a.id);
};

describe("accountName (#219)", () => {
  test("an account with a label reads address and label, one without reads just the address", () => {
    expect(accountName(gmail)).toBe("ana.personal@example.com (personal)");
    expect(accountName(imap)).toBe("bot@example.com");
  });
});

describe("resolveAccounts (#219)", () => {
  test("with no accounts connected it is not ok", () => {
    const r = resolveAccounts([], undefined);
    expect(r.ok).toBe(false);
    expect(resolveAccounts([], "ana.personal@example.com").ok).toBe(false);
  });

  test("with nothing wanted it gives every account in order", () => {
    for (const wanted of [undefined, "", 42, null, {}]) {
      expect(ids(resolveAccounts(accounts, wanted))).toEqual(["a1", "a2", "a3"]);
    }
  });

  test("an exact address wins in any case and with spaces around it", () => {
    expect(ids(resolveAccounts(accounts, "  ANA.PERSONAL@EXAMPLE.COM  "))).toEqual(["a1"]);
    expect(ids(resolveAccounts(accounts, "bot@example.com"))).toEqual(["a3"]);
  });

  test("a label matches without accents or case", () => {
    expect(ids(resolveAccounts(accounts, "Trabajo"))).toEqual(["a2"]);
    expect(ids(resolveAccounts(accounts, "trabájo"))).toEqual(["a2"]);
    expect(ids(resolveAccounts(accounts, "PERSONAL"))).toEqual(["a1"]);
  });

  test("a provider matches by id and by service name", () => {
    expect(ids(resolveAccounts(accounts, "gmail"))).toEqual(["a1"]);
    expect(ids(resolveAccounts(accounts, "Gmail"))).toEqual(["a1"]);
    expect(ids(resolveAccounts(accounts, "outlook"))).toEqual(["a2"]);
    expect(ids(resolveAccounts(accounts, "Outlook"))).toEqual(["a2"]);
    expect(ids(resolveAccounts(accounts, "imap"))).toEqual(["a3"]);
    expect(ids(resolveAccounts(accounts, "Email (IMAP)"))).toEqual(["a3"]);
  });

  test("when a higher tier matches a lower tier is never mixed in", () => {
    const labelled: MailAccount = { id: "a9", provider: "imap", address: "owner@example.com", label: "viajes", credentialId: "c9", createdAt: 9 };
    const inAddress: MailAccount = { id: "a8", provider: "gmail", address: "viajes.owner@example.com", credentialId: "c8", createdAt: 8 };
    expect(ids(resolveAccounts([inAddress, labelled], "viajes"))).toEqual(["a9"]);
    // An exact address also wins over a label that is part of the same words.
    expect(ids(resolveAccounts(accounts, "ana.trabajo@example.com"))).toEqual(["a2"]);
  });

  test("a part of an address or label matches when nothing exact does", () => {
    expect(ids(resolveAccounts(accounts, "personal@"))).toEqual(["a1"]);
    expect(ids(resolveAccounts(accounts, "trab"))).toEqual(["a2"]);
    expect(ids(resolveAccounts(accounts, "bot@exam"))).toEqual(["a3"]);
  });

  test("no match is not ok, names the connected accounts and cuts what was wanted to 100 characters", () => {
    const r = resolveAccounts(accounts, "no-existe@example.com");
    if (r.ok) throw new Error("expected a refusal");
    expect(r.modelText).toContain(accountName(gmail));
    expect(r.modelText).toContain(accountName(outlook));
    expect(r.modelText).toContain(accountName(imap));
    expect(r.modelText).toContain("no-existe@example.com");

    const long = resolveAccounts(accounts, "x".repeat(150));
    if (long.ok) throw new Error("expected a refusal");
    expect(long.modelText).toContain(`"${"x".repeat(100)}"`);
    expect(long.modelText).not.toContain("x".repeat(101));
  });
});

describe("MemoryMailAccountStore (#219)", () => {
  test("save replaces by id, get and list return copies, delete reports what it removed", async () => {
    const store = new MemoryMailAccountStore();
    await store.save(gmail);
    await store.save({ ...gmail, label: "nueva" });
    expect((await store.get("a1"))?.label).toBe("nueva");
    expect(await store.list()).toHaveLength(1);

    const got = (await store.get("a1"))!;
    got.label = "changed";
    got.address = "changed@example.com";
    expect((await store.get("a1"))?.label).toBe("nueva");
    expect((await store.get("a1"))?.address).toBe(gmail.address);

    const listed = await store.list();
    listed[0]!.label = "changed again";
    expect((await store.get("a1"))?.label).toBe("nueva");

    expect(await store.get("missing")).toBeUndefined();
    expect(await store.delete("a1")).toBe(true);
    expect(await store.get("a1")).toBeUndefined();
    expect(await store.delete("a1")).toBe(false);
  });
});
