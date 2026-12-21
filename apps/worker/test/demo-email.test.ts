import { describe, expect, it } from "vitest";
import { demoContactEmail } from "../src/demo-email.ts";

describe("demoContactEmail", () => {
  it("makes a +tag alias of the demo inbox", () => {
    expect(demoContactEmail("demo@mail.test", "mike")).toBe("demo+mike@mail.test");
  });
  it("replaces an existing +tag instead of stacking them", () => {
    expect(demoContactEmail("demo+inbox@mail.test", "dana")).toBe("demo+dana@mail.test");
  });
  it("refuses a missing or malformed inbox, so a demo contact never gets someone else's address", () => {
    expect(() => demoContactEmail(undefined, "mike")).toThrow(/DEMO_INBOX/);
    expect(() => demoContactEmail("not-an-email", "mike")).toThrow(/DEMO_INBOX/);
    expect(() => demoContactEmail("a b@mail.test", "mike")).toThrow(/DEMO_INBOX/);
  });
  it("refuses tags that could change the address", () => {
    expect(() => demoContactEmail("demo@mail.test", "x@evil")).toThrow(/tag/);
  });
});
