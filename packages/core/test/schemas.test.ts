import { describe, expect, it } from "vitest";
import { CompanyFactsSchema, LeadSubmissionSchema } from "../src/index.ts";

const unknown = { status: "unknown", reason: "not stated anywhere" } as const;

const mikeFacts = {
  trade: { status: "known", value: "fencing", confidence: 0.95, source: { kind: "website", ref: "https://example-fence.test/", quote: "Ohio's fence experts" } },
  isContractorBusiness: { status: "known", value: true, confidence: 0.95, source: { kind: "website", ref: "https://example-fence.test/" } },
  crewCount: { status: "known", value: 6, confidence: 0.8, source: { kind: "website", ref: "https://example-fence.test/about", quote: "our six install crews" } },
  locationCount: unknown,
  isFranchise: unknown,
  country: { status: "known", value: "US", confidence: 0.9, source: { kind: "website", ref: "https://example-fence.test/contact" } },
  currentTool: { status: "known", value: { category: "spreadsheet" }, confidence: 0.7, source: { kind: "conversation", ref: "msg_1" } },
  leadsPerMonth: { status: "known", value: 40, confidence: 1, source: { kind: "calculator", ref: "leadsPerMonth" } },
  avgJobValueUsd: { status: "known", value: 8000, confidence: 1, source: { kind: "calculator", ref: "avgJobValueUsd" } },
};

describe("CompanyFactsSchema", () => {
  it("accepts known and unknown facts", () => {
    expect(CompanyFactsSchema.safeParse(mikeFacts).success).toBe(true);
  });

  it("rejects a known fact with no source (no evidence, no fact)", () => {
    const { source: _dropped, ...noSource } = mikeFacts.crewCount;
    const result = CompanyFactsSchema.safeParse({ ...mikeFacts, crewCount: noSource });
    expect(result.success).toBe(false);
  });

  it("rejects an unknown fact with no reason", () => {
    const result = CompanyFactsSchema.safeParse({ ...mikeFacts, isFranchise: { status: "unknown" } });
    expect(result.success).toBe(false);
  });

  it("rejects a trade we do not recognise", () => {
    const result = CompanyFactsSchema.safeParse({ ...mikeFacts, trade: { ...mikeFacts.trade, value: "plumbing" } });
    expect(result.success).toBe(false);
  });
});

describe("LeadSubmissionSchema", () => {
  const lead = {
    hubspotContactId: "101",
    submittedAt: "2026-12-16T05:14:00Z",
    firstName: "Mike",
    email: "mike@example-fence.test",
    companyName: "Example Fence Co",
    companyWebsite: "https://example-fence.test",
    consentToContact: true,
    source: "profit_calculator",
    calculator: {
      trade: "fencing",
      avgJobValueUsd: 8000,
      materialCostPct: 40,
      laborCostPct: 25,
      leadsPerMonth: 40,
      costPerLeadUsd: 60,
      closeRatePct: 20,
      responseHabit: "next_day",
    },
  };

  it("accepts a complete calculator lead", () => {
    expect(LeadSubmissionSchema.safeParse(lead).success).toBe(true);
  });

  it("requires consent to be contacted", () => {
    expect(LeadSubmissionSchema.safeParse({ ...lead, consentToContact: false }).success).toBe(false);
  });

  it("rejects costs above 100% of the job value", () => {
    const bad = { ...lead, calculator: { ...lead.calculator, materialCostPct: 70, laborCostPct: 40 } };
    expect(LeadSubmissionSchema.safeParse(bad).success).toBe(false);
  });
});
