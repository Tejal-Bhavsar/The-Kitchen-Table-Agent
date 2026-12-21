import { findInfoLinks, htmlToText } from "./html-text.ts";
import { assertSafeUrl, type PageFetcher } from "./safe-fetch.ts";

export interface WebsitePage {
  url: string;
  text: string;
}

export interface WebsiteRead {
  pages: WebsitePage[];
  /** Why a page could not be read. Shown as the reason for unknown facts. */
  problems: string[];
}

/** Read the homepage and up to two about/contact pages of a contractor's site (D-041). */
export async function readWebsite(website: string, fetcher: PageFetcher): Promise<WebsiteRead> {
  const problems: string[] = [];
  let home: URL;
  try {
    // A form may give "http://"; we only ever read the https:// version.
    home = assertSafeUrl(website.replace(/^http:\/\//i, "https://"));
  } catch (err) {
    return { pages: [], problems: [`Website not read: ${(err as Error).message}`] };
  }

  const pages: WebsitePage[] = [];
  let homeHtml = "";
  try {
    const res = await fetcher.fetchPage(home.toString());
    if (res.status !== 200) problems.push(`Homepage answered ${res.status}`);
    else {
      homeHtml = res.body;
      pages.push({ url: res.url, text: htmlToText(res.body) });
    }
  } catch (err) {
    problems.push(`Homepage not read: ${(err as Error).message}`);
  }

  for (const link of homeHtml ? findInfoLinks(homeHtml, new URL(pages[0]?.url ?? home.toString())) : []) {
    try {
      const res = await fetcher.fetchPage(link.toString());
      if (res.status === 200) pages.push({ url: res.url, text: htmlToText(res.body) });
      else problems.push(`${link.pathname} answered ${res.status}`);
    } catch (err) {
      problems.push(`${link.pathname} not read: ${(err as Error).message}`);
    }
  }
  return { pages, problems };
}
