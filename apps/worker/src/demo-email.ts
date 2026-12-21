/**
 * The address a demo contact gets: a "+tag" alias of DEMO_INBOX. HubSpot's
 * scheduler refuses reserved domains (example.com, .test) when booking, so the
 * demo contact needs a real address, and the only real one we may use is our
 * own demo inbox (what-broke 2026-12-21). Any invite then reaches us, nobody else.
 */
export function demoContactEmail(demoInbox: string | undefined, tag: string): string {
  const inbox = demoInbox?.trim() ?? "";
  const at = inbox.lastIndexOf("@");
  if (at <= 0 || at === inbox.length - 1 || /\s/.test(inbox)) throw new Error("DEMO_INBOX must be an email address");
  if (!/^[a-z0-9]+$/.test(tag)) throw new Error("tag must be lowercase letters and digits");
  const local = inbox.slice(0, at).split("+")[0]!;
  return `${local}+${tag}@${inbox.slice(at + 1)}`;
}
