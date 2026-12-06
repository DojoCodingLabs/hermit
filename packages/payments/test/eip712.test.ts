import { describe, expect, test } from "vitest";
import { checksumAddress, isAddress, sameAddress } from "../src/eip712.ts";
import { X402Error } from "../src/errors.ts";
import { domainSeparator, localKeySigner, recoverTypedDataSigner, transferWithAuthorizationDigest, TESTNET_ASSETS } from "../src/index.ts";
import { MERCHANT, ONCHAIN_DOMAIN_SEPARATOR, USDT0_TOKEN } from "./fixtures.ts";

describe("EIP-712 domain separators match the deployed testnet token", () => {
  test("Stable testnet USD₮0 (name USD₮0, version 1)", () => {
    const usdt0 = TESTNET_ASSETS.find((a) => a.network === "eip155:2201")!;
    expect(domainSeparator({ name: usdt0.eip712.name, version: usdt0.eip712.version, chainId: usdt0.chainId, verifyingContract: usdt0.address })).toBe(
      ONCHAIN_DOMAIN_SEPARATOR.stableTestnetUsdt0,
    );
  });

  test("the ASCII spelling USDT0 is a different domain, so the token would reject it", () => {
    expect(domainSeparator({ name: "USDT0", version: "1", chainId: 2201, verifyingContract: USDT0_TOKEN })).not.toBe(ONCHAIN_DOMAIN_SEPARATOR.stableTestnetUsdt0);
  });
});

describe("a local secp256k1 key signs TransferWithAuthorization the way the token verifies it", () => {
  const signer = localKeySigner(new Uint8Array(32).fill(7));
  const typedData = {
    domain: { name: "USD₮0", version: "1", chainId: 2201, verifyingContract: USDT0_TOKEN },
    primaryType: "TransferWithAuthorization" as const,
    message: {
      from: signer.address,
      to: MERCHANT,
      value: "10000",
      validAfter: "0",
      validBefore: "1800000000",
      nonce: "0x" + "00".repeat(31) + "01",
    },
  };

  test("the address is a checksummed 20-byte EVM address", () => {
    expect(signer.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(signer.address).not.toBe(signer.address.toLowerCase());
  });

  test("the known test key derives the known address", () => {
    // Private key 0x...01 is the textbook secp256k1 generator point.
    const one = new Uint8Array(32);
    one[31] = 1;
    expect(localKeySigner(one).address).toBe("0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf");
  });

  test("the signature is 65 bytes with v in {27, 28} and recovers to the signer", async () => {
    const sig = await signer.signTypedData(typedData);
    expect(sig).toMatch(/^0x[0-9a-f]{130}$/);
    expect([27, 28]).toContain(parseInt(sig.slice(-2), 16));
    expect(recoverTypedDataSigner(typedData, sig)).toBe(signer.address);
  });

  test("changing any field changes the digest", () => {
    const base = transferWithAuthorizationDigest(typedData);
    expect(transferWithAuthorizationDigest({ ...typedData, message: { ...typedData.message, value: "10001" } })).not.toBe(base);
    expect(transferWithAuthorizationDigest({ ...typedData, domain: { ...typedData.domain, chainId: 9745 } })).not.toBe(base);
  });
});

describe("EVM addresses", () => {
  // The published EIP-55 test vectors. Public examples, not anyone's wallet.
  const vectors = [
    "0x52908400098527886E0F7030069857D2E4169EE7",
    "0x8617E340B3D01FA5F11F306F4090FD50E238070D",
    "0xde709f2102306220921060314715629080e2fb77",
    "0x27b1fdb04752bbc536007a920d24acb045561c26",
    "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
    "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
    "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB",
    "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb",
  ];
  const reason = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      return e instanceof X402Error ? e.code : String(e);
    }
    return "no error";
  };

  test("isAddress accepts only 0x and exactly 40 hex digits, in any case", () => {
    expect(isAddress("0x" + "a".repeat(40))).toBe(true);
    expect(isAddress("0x" + "A".repeat(40))).toBe(true);
    expect(isAddress("0x" + "aB".repeat(20))).toBe(true);
    expect(isAddress(vectors[0]!)).toBe(true);
    expect(isAddress(vectors[0]!.slice(2))).toBe(false);
    expect(isAddress("0X" + "a".repeat(40))).toBe(false);
    expect(isAddress("0x" + "a".repeat(39))).toBe(false);
    expect(isAddress("0x" + "a".repeat(41))).toBe(false);
    expect(isAddress(" 0x" + "a".repeat(40))).toBe(false);
    expect(isAddress("0x" + "a".repeat(40) + " ")).toBe(false);
    expect(isAddress("0x" + "a".repeat(39) + "g")).toBe(false);
    expect(isAddress("")).toBe(false);
  });

  test("checksumAddress gives the published EIP-55 vectors from the lower case form", () => {
    for (const vector of vectors) expect(checksumAddress("0x" + vector.slice(2).toLowerCase())).toBe(vector);
  });

  test("checksumAddress is stable on the checksummed form and on all upper case after 0x", () => {
    for (const vector of vectors) {
      expect(checksumAddress(vector)).toBe(vector);
      expect(checksumAddress("0x" + vector.slice(2).toUpperCase())).toBe(vector);
    }
  });

  test("checksumAddress throws bad_input for anything isAddress refuses", () => {
    for (const bad of ["", "0x12", "0X" + "a".repeat(40), "0x" + "a".repeat(39), "0x" + "a".repeat(41), "0x" + "a".repeat(39) + "g"]) {
      expect(reason(() => checksumAddress(bad))).toBe("bad_input");
    }
    expect(() => checksumAddress("0x12")).toThrow(X402Error);
  });

  // Pinned current behavior: a mixed case input with a wrong checksum is rewritten, not refused.
  test("checksumAddress rewrites a wrong mixed case checksum instead of refusing it", () => {
    const vector = vectors[0]!;
    const wrong = "0x" + vector.slice(2).replace("E", "e");
    expect(wrong).not.toBe(vector);
    expect(isAddress(wrong)).toBe(true);
    expect(checksumAddress(wrong)).toBe(vector);
  });

  test("sameAddress compares addresses ignoring case, and refuses non-addresses", () => {
    const vector = vectors[4]!;
    expect(sameAddress(vector, "0x" + vector.slice(2).toLowerCase())).toBe(true);
    expect(sameAddress(vector, "0x" + vector.slice(2).toUpperCase())).toBe(true);
    expect(sameAddress(vectors[0]!, vectors[1]!)).toBe(false);
    expect(sameAddress("0x12", "0x12")).toBe(false);
    expect(sameAddress(vector, "0x12")).toBe(false);
    expect(sameAddress("0x12", vector)).toBe(false);
  });
});
