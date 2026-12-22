import { lookup as dnsLookup } from "node:dns";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

/**
 * Fetch a contractor's web page without letting a "company website" reach our
 * own network (SSRF, docs/safety.md, D-041).
 *
 * - https only, standard port only, no credentials in the URL.
 * - The host must be a name, not an IP address.
 * - Every address the name resolves to is checked at connect time (inside the
 *   socket's DNS lookup), so a name that flips to an internal address after a
 *   first check (DNS rebinding) is still refused.
 * - Redirects are followed by hand, at most 3, and only within the same site.
 * - Only HTML or plain text, within TIMEOUT_MS. At most MAX_PAGE_BYTES are read;
 *   a bigger page is cut there, not refused (real homepages are often 0.3 to
 *   1 MB of markup, D-067), and only the first MAX_TEXT_CHARS of text are used.
 */

export const MAX_PAGE_BYTES = 2 * 1024 * 1024;
export const TIMEOUT_MS = 5000;
export const MAX_REDIRECTS = 3;

export class UnsafeUrlError extends Error {
  override readonly name = "UnsafeUrlError";
}
export class FetchFailedError extends Error {
  override readonly name = "FetchFailedError";
}

/** Addresses no company website may resolve to. */
const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, including cloud metadata 169.254.169.254
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, including broadcast
] as const) blocked.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [
  ["::", 128], // unspecified
  ["::1", 128], // loopback
  // IPv4-mapped addresses (::ffff:a.b.c.d) are not listed here: Node's BlockList would then
  // match every IPv4 address. isPublicAddress unwraps them and checks the IPv4 part instead.
  ["64:ff9b::", 96], // NAT64
  ["100::", 64], // discard
  ["2001:db8::", 32], // documentation
  ["fc00::", 7], // unique local (private)
  ["fe80::", 10], // link-local
  ["ff00::", 8], // multicast
] as const) blocked.addSubnet(net, prefix, "ipv6");

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  if (family === 6) {
    const mapped = address.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPublicAddress(mapped[1]!);
    return !blocked.check(address, "ipv6");
  }
  return !blocked.check(address, "ipv4");
}

/** Throws UnsafeUrlError unless the URL is one we are willing to fetch. */
export function assertSafeUrl(raw: string | URL): URL {
  let url: URL;
  try {
    url = new URL(String(raw));
  } catch {
    throw new UnsafeUrlError("Not a valid URL");
  }
  if (url.protocol !== "https:") throw new UnsafeUrlError("Only https:// websites are read");
  if (url.username || url.password) throw new UnsafeUrlError("URLs with credentials are not read");
  if (url.port && url.port !== "443") throw new UnsafeUrlError("Only the standard https port is read");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) !== 0) throw new UnsafeUrlError("IP addresses are not read; a company website has a name");
  if (!host.includes(".") || /\.(local|internal|localhost|lan|home|corp)$/i.test(host) || host === "localhost") {
    throw new UnsafeUrlError("Internal host names are not read");
  }
  return url;
}

/** The site's own name without "www.", so example.com and www.example.com count as one site. */
export const siteOf = (url: URL) => url.hostname.toLowerCase().replace(/^www\./, "");

/** A DNS lookup that refuses non-public answers. Used by the socket itself. */
export const safeLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 0);
    const list = Array.isArray(addresses) ? addresses : [];
    const bad = list.find((a) => !isPublicAddress(a.address));
    if (list.length === 0 || bad) {
      return callback(new UnsafeUrlError(`${hostname} resolves to a non-public address`) as NodeJS.ErrnoException, "", 0);
    }
    if ((options as { all?: boolean }).all) return (callback as unknown as (e: null, a: typeof list) => void)(null, list);
    return callback(null, list[0]!.address, list[0]!.family);
  });
};

export interface FetchedPage {
  url: string;
  status: number;
  contentType: string;
  body: string;
}

export interface PageFetcher {
  fetchPage(url: string): Promise<FetchedPage>;
}

/**
 * Read a response body up to `max` bytes. A longer body is cut at `max` and the
 * download stopped: the cap bounds memory, it is not a reason to refuse a page (D-067).
 */
export function readCapped(stream: NodeJS.ReadableStream & { destroy(): void }, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks));
    };
    stream.on("data", (c: Buffer | string) => {
      if (done) return;
      const b = typeof c === "string" ? Buffer.from(c) : c;
      const room = max - size;
      chunks.push(b.length > room ? b.subarray(0, room) : b);
      size += Math.min(b.length, room);
      if (size >= max) {
        finish();
        stream.destroy();
      }
    });
    stream.on("end", finish);
    stream.on("error", (e: Error) => (done ? undefined : ((done = true), reject(e))));
  });
}

/** The real fetcher: node:https with the safe lookup, manual redirects, size and time limits. */
export const safeFetcher: PageFetcher = {
  async fetchPage(start) {
    let url = assertSafeUrl(start);
    const site = siteOf(url);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await getOnce(url);
      if (res.status >= 300 && res.status < 400 && res.location) {
        const next = assertSafeUrl(new URL(res.location, url));
        if (siteOf(next) !== site) throw new UnsafeUrlError("Redirect to another site is not followed");
        url = next;
        continue;
      }
      return { url: url.toString(), status: res.status, contentType: res.contentType, body: res.body };
    }
    throw new FetchFailedError("Too many redirects");
  },
};

function getOnce(url: URL): Promise<{ status: number; contentType: string; body: string; location?: string }> {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        lookup: safeLookup,
        timeout: TIMEOUT_MS,
        headers: { "user-agent": "KitchenTableAgent/0.1 (interview concept; reads public company pages)", accept: "text/html,text/plain" },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const contentType = String(res.headers["content-type"] ?? "");
        if (status >= 300 && status < 400) {
          res.resume();
          return resolve({ status, contentType, body: "", ...(res.headers.location ? { location: res.headers.location } : {}) });
        }
        if (!/^(text\/html|text\/plain|application\/xhtml\+xml)/i.test(contentType)) {
          res.destroy();
          return reject(new FetchFailedError(`Not a web page (${contentType || "no content type"})`));
        }
        readCapped(res, MAX_PAGE_BYTES).then(
          (buf) => resolve({ status, contentType, body: buf.toString("utf8") }),
          (e: Error) => reject(new FetchFailedError(e.message)),
        );
      },
    );
    req.on("timeout", () => req.destroy(new FetchFailedError("Timed out")));
    req.on("error", (e) => reject(e instanceof UnsafeUrlError || e instanceof FetchFailedError ? e : new FetchFailedError(e.message)));
  });
}
