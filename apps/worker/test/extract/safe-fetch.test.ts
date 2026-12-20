import { describe, expect, it } from "vitest";
import { UnsafeUrlError, assertSafeUrl, isPublicAddress, safeLookup } from "../../src/extract/safe-fetch.ts";

describe("SSRF guard: addresses (D-041)", () => {
  it.each([
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1",
    "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "::ffff:127.0.0.1",
    "::ffff:169.254.169.254", "64:ff9b::a9fe:a9fe",
  ])("blocks %s", (a) => expect(isPublicAddress(a)).toBe(false));

  it.each(["93.184.216.34", "8.8.8.8", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"])("allows public %s", (a) =>
    expect(isPublicAddress(a)).toBe(true),
  );

  it("treats a non-address as not public", () => expect(isPublicAddress("example.com")).toBe(false));
});

describe("SSRF guard: URLs (D-041)", () => {
  it.each([
    ["http://example-fence.com", /Only https/],
    ["ftp://example-fence.com", /Only https/],
    ["file:///etc/passwd", /Only https/],
    ["https://169.254.169.254/latest/meta-data/", /IP addresses/],
    ["https://[::1]/", /IP addresses/],
    ["https://2130706433/", /IP addresses/], // 127.0.0.1 written as one number
    ["https://0x7f000001/", /IP addresses/],
    ["https://localhost/", /Internal host/],
    ["https://intranet/", /Internal host/],
    ["https://printer.local/", /Internal host/],
    ["https://db.internal/", /Internal host/],
    ["https://user:pass@example-fence.com/", /credentials/],
    ["https://example-fence.com:8443/", /standard https port/],
    ["not a url", /valid URL/],
  ])("refuses %s", (url, why) => expect(() => assertSafeUrl(url)).toThrow(why));

  it("accepts an ordinary company website", () => {
    expect(assertSafeUrl("https://www.example-fence.com/about").hostname).toBe("www.example-fence.com");
  });
});

describe("SSRF guard: checked again at connect time (DNS rebinding)", () => {
  it("refuses a name that resolves to a private address", async () => {
    const err = await new Promise<unknown>((resolve) => safeLookup("localhost", {}, (e) => resolve(e)));
    expect(err).toBeInstanceOf(UnsafeUrlError);
    expect(String((err as Error).message)).toMatch(/non-public address/);
  });
});
