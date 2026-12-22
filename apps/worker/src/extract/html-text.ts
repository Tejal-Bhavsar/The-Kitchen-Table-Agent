/**
 * Turn HTML into the plain text the model reads, and find same-site links.
 * Scripts, styles, comments and hidden elements are dropped: text a visitor
 * never sees is a favourite place to hide instructions for an AI.
 */

/** Named entities real contractor sites use (counted on the real-site snapshots, D-067). Unknown ones are left as written. */
const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“",
  middot: "·", bull: "•", hellip: "…", raquo: "»", laquo: "«", rsaquo: "›", lsaquo: "‹", rarr: "→", larr: "←",
  copy: "©", reg: "®", trade: "™", times: "×", deg: "°", frac12: "½", frac14: "¼", frac34: "¾", cent: "¢", pound: "£", euro: "€",
  ntilde: "ñ", Ntilde: "Ñ", eacute: "é", Eacute: "É", aacute: "á", iacute: "í", oacute: "ó", uacute: "ú", uuml: "ü", ouml: "ö", auml: "ä", ccedil: "ç",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    }
    return ENTITIES[e] ?? ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Max characters of text kept per page: enough for a homepage, bounded for cost. */
export const MAX_TEXT_CHARS = 12_000;

export function htmlToText(html: string): string {
  let s = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|svg|iframe|object|head)\b[\s\S]*?<\/\1\s*>/gi, " ")
    // Elements hidden from visitors (hidden attribute, display:none, visibility:hidden, aria-hidden).
    .replace(/<([a-z0-9]+)\b[^>]*(\shidden(?=[\s>=/])|style\s*=\s*["'][^"']*(display\s*:\s*none|visibility\s*:\s*hidden)[^"']*["']|aria-hidden\s*=\s*["']true["'])[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/header|\/footer)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  s = decodeEntities(s)
    .replace(/[​-‍﻿⁠]/g, "") // zero-width characters
    .replace(/[ \t\f\v\r]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
  return s.length > MAX_TEXT_CHARS ? s.slice(0, MAX_TEXT_CHARS) : s;
}

/** Same-site links whose path or label suggests an about or contact page, best first. */
export function findInfoLinks(html: string, base: URL, max = 2): URL[] {
  const site = base.hostname.toLowerCase().replace(/^www\./, "");
  const found: Array<{ url: URL; rank: number }> = [];
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let url: URL;
    try {
      url = new URL(decodeEntities(m[1]!), base);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" || url.hostname.toLowerCase().replace(/^www\./, "") !== site) continue;
    const label = `${url.pathname} ${m[2]!.replace(/<[^>]+>/g, " ")}`.toLowerCase();
    const rank = /about|our[- ]story|who[- ]we/.test(label) ? 0 : /contact|location/.test(label) ? 1 : -1;
    if (rank < 0) continue;
    url.hash = "";
    if (url.pathname === base.pathname || found.some((f) => f.url.href === url.href)) continue;
    found.push({ url, rank });
  }
  // One about page and one contact page if both exist.
  found.sort((a, b) => a.rank - b.rank);
  const picked: URL[] = [];
  for (const rank of [0, 1]) {
    const f = found.find((x) => x.rank === rank);
    if (f) picked.push(f.url);
  }
  for (const f of found) if (picked.length < max && !picked.includes(f.url)) picked.push(f.url);
  return picked.slice(0, max);
}
