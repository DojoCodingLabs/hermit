import { describe, expect, it } from "vitest";
import { binaryString } from "../src/mail-socket.ts";
import { utf8Encode } from "../src/mime.ts";
import { decodeCharset, decodeHeader, headerParams, mailHeaderDate, quotedPrintable, readMessage } from "../src/mime-read.ts";

/** A message as IMAP hands it over: bytes, here as a binary string. */
const raw = (text: string) => binaryString(utf8Encode(text.replace(/\n/g, "\r\n")));

describe("reading a raw message (FR-MAIL-02, IMAP accounts)", () => {
  it("decodes encoded words (B and Q, any case), joins adjacent ones, and reads 8-bit UTF-8 headers", () => {
    expect(decodeHeader("=?UTF-8?B?wqFIb2xhIQ==?= =?utf-8?q?_qu=C3=A9_tal?=")).toBe("¡Hola! qué tal");
    expect(decodeHeader("=?ISO-8859-1?Q?Jos=E9?= <jose@example.com>")).toBe("José <jose@example.com>");
    expect(decodeHeader(binaryString(utf8Encode("Pérez <p@example.com>")))).toBe("Pérez <p@example.com>");
    expect(decodeHeader("one\r\n two\tthree\x00")).toBe("one two three");
  });

  it("takes the first text/plain of a multipart/alternative, out of quoted-printable and Windows-1252", () => {
    const m = readMessage(raw([
      "From: Ana <ana@example.com>",
      "To: Luis <luis@example.com>, \"Pérez, Hugo\" <hugo@example.com>",
      "Cc: team@example.com",
      "Subject: =?UTF-8?Q?Reuni=C3=B3n?=",
      "Date: Tue, 1 Jul 2025 10:52:37 +0200",
      "Message-ID: <abc@example.com>",
      "References: <r1@example.com>\n <r2@example.com>",
      "Content-Type: multipart/alternative; boundary=\"b1\"",
      "",
      "preamble",
      "--b1",
      "Content-Type: text/plain; charset=windows-1252",
      "Content-Transfer-Encoding: quoted-printable",
      "",
      "Ma=F1ana a las 10=",
      " en punto =93OK=94",
      "--b1",
      "Content-Type: text/html; charset=utf-8",
      "",
      "<p>Mañana</p>",
      "--b1--",
      "",
    ].join("\n")));
    expect(m.from).toBe("Ana <ana@example.com>");
    expect(m.to).toEqual(["Luis <luis@example.com>", "\"Pérez, Hugo\" <hugo@example.com>"]);
    expect(m.cc).toEqual(["team@example.com"]);
    expect(m.subject).toBe("Reunión");
    expect(m.date).toBe(Date.UTC(2025, 6, 1, 8, 52, 37));
    expect(m.messageId).toBe("<abc@example.com>");
    expect(m.references).toBe("<r1@example.com> <r2@example.com>");
    expect(m.text).toBe("Mañana a las 10 en punto “OK”");
    // The plain text is what Hermit reads, so the walk stops there; an HTML-only message gives its HTML.
    expect(m.html).toBeUndefined();
    expect(readMessage(raw("Content-Type: text/html; charset=utf-8\n\n<p>Mañana</p>")).html).toBe("<p>Mañana</p>");
  });

  it("skips attachments, reads nested parts, and keeps a boundary from matching a longer one", () => {
    const m = readMessage(raw([
      "Content-Type: multipart/mixed; boundary=a",
      "",
      "--a",
      "Content-Type: text/plain; name=notes.txt",
      "Content-Disposition: attachment; filename=notes.txt",
      "",
      "not the body",
      "--a",
      "Content-Type: multipart/alternative; boundary=ab",
      "",
      "--ab",
      "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: base64",
      "",
      "w6lsIGN1ZXJwbw==",
      "--ab--",
      "--a--",
    ].join("\n")));
    expect(m.text).toBe("él cuerpo");
  });

  it("reads what arrived of a message cut short by a partial fetch", () => {
    const m = readMessage(raw("Subject: long\nContent-Type: multipart/mixed; boundary=z\n\n--z\nContent-Type: text/plain\n\nthe start of a long bo"));
    expect(m.subject).toBe("long");
    expect(m.text).toBe("the start of a long bo");
    expect(readMessage(raw("Subject: only headers, cut")).subject).toBe("only headers, cut");
  });

  it("a hostile structure costs no more than the caps: deep nesting, many parts, a bad boundary", () => {
    let deep = "x";
    for (let i = 0; i < 200; i++) deep = `Content-Type: multipart/mixed; boundary=b${i}\r\n\r\n--b${i}\r\n${deep}\r\n--b${i}--`;
    expect(readMessage(deep).text).toBeUndefined();
    const many = `Content-Type: multipart/mixed; boundary=m\r\n\r\n${"--m\r\nContent-Type: image/png\r\n\r\nx\r\n".repeat(5000)}--m\r\nContent-Type: text/plain\r\n\r\nlate\r\n--m--`;
    expect(readMessage(many).text).toBeUndefined();
    expect(readMessage("Content-Type: multipart/mixed; boundary=\"bad\rboundary\"\r\n\r\n--x").text).toBeUndefined();
  });

  it("Message-ID and References keep only <id> tokens, so nothing else reaches a reply's headers", () => {
    const m = readMessage(raw("Message-ID: <a@x> Bcc: evil@x.com\nReferences: junk <b@x> \"<c@x>\"\n\nbody"));
    expect(m.messageId).toBe("<a@x>");
    expect(m.references).toBe("<b@x> <c@x>");
  });

  it("dates: RFC 5322 with a zone or a name, two-digit years, and nothing for a date that isn't one", () => {
    expect(mailHeaderDate("1 Jul 2025 10:52 -0500")).toBe(Date.UTC(2025, 6, 1, 15, 52));
    expect(mailHeaderDate("Wed, 02 Jul 25 00:00:00 GMT")).toBe(Date.UTC(2025, 6, 2));
    expect(mailHeaderDate("yesterday")).toBeUndefined();
    expect(mailHeaderDate("31 Foo 2025 10:00 +0000")).toBeUndefined();
  });

  it("quoted-printable keeps a stray = and drops soft line breaks", () => {
    expect(binaryString(quotedPrintable("a=3Db=\r\nc = d=ZZ"))).toBe("a=bc = d=ZZ");
  });
});

describe("decodeCharset (#221)", () => {
  const enc = new TextEncoder();

  it("with utf-8 in any case and with spaces it decodes UTF-8", () => {
    for (const cs of ["utf-8", "UTF8", "  UtF-8  "]) {
      expect(decodeCharset(enc.encode("señal"), cs)).toBe("señal");
      expect(decodeCharset(enc.encode("acción"), cs)).toBe("acción");
      expect(decodeCharset(enc.encode("hola 🦀"), cs)).toBe("hola 🦀");
    }
  });

  it("with iso-8859-1, latin1 and windows-1252 the high bytes read as Windows-1252", () => {
    const latin1 = Uint8Array.from([0x73, 0x65, 0xf1, 0x61, 0x6c]);
    for (const cs of ["iso-8859-1", "latin1", "windows-1252"]) {
      expect(decodeCharset(latin1, cs)).toBe("señal");
      expect(decodeCharset(Uint8Array.from([0x80]), cs)).toBe("€");
      expect(decodeCharset(Uint8Array.from([0x93, 0x94]), cs)).toBe("“”");
    }
  });

  it("with no charset, or one it does not know, valid UTF-8 reads as UTF-8 and anything else falls back to Windows-1252", () => {
    const utf8 = enc.encode("acción 🦀");
    const latin1 = Uint8Array.from([0x73, 0x65, 0xf1, 0x61, 0x6c]);
    for (const cs of [undefined, "x-unknown-charset"]) {
      expect(decodeCharset(utf8, cs)).toBe("acción 🦀");
      const fallen = decodeCharset(latin1, cs);
      expect(fallen).toBe("señal");
      expect(fallen).not.toContain("�");
    }
  });
});

describe("headerParams (#221)", () => {
  it("splits the value from its parameters", () => {
    const r = headerParams("text/plain; charset=UTF-8");
    expect(r.value).toBe("text/plain");
    expect(r.params.get("charset")).toBe("UTF-8");
  });

  it("lowercases the value and the parameter names but keeps the case of parameter values", () => {
    const r = headerParams("TEXT/Plain; CHARSET=UTF-8; Name=Notas.TXT");
    expect(r.value).toBe("text/plain");
    expect(r.params.get("charset")).toBe("UTF-8");
    expect(r.params.get("name")).toBe("Notas.TXT");
  });

  it("a semicolon inside quotes does not split and a backslash escape keeps the next character", () => {
    // Today the quotes around a quoted value are dropped; pin it here so changing it is a choice made on purpose.
    const r = headerParams('text/plain; name="a;b"; other="x\\"y;z"');
    expect(r.params.get("name")).toBe("a;b");
    expect(r.params.get("other")).toBe('x"y;z');
    expect(r.params.size).toBe(2);
  });

  it("a repeated parameter keeps the first, a piece with no equals sign is skipped, and undefined gives nothing", () => {
    const r = headerParams("text/plain; charset=UTF-8; foo; charset=iso-8859-1");
    expect(r.params.get("charset")).toBe("UTF-8");
    expect(r.params.has("foo")).toBe(false);
    expect(r.params.size).toBe(1);

    const none = headerParams(undefined);
    expect(none.value).toBe("");
    expect(none.params.size).toBe(0);
  });

  it("only the first 31 parameters are read", () => {
    const many = `text/plain${Array.from({ length: 40 }, (_, i) => `; p${i}=v${i}`).join("")}`;
    const r = headerParams(many);
    expect(r.params.size).toBe(31);
    expect(r.params.get("p0")).toBe("v0");
    expect(r.params.get("p30")).toBe("v30");
    expect(r.params.has("p31")).toBe(false);
  });
});
