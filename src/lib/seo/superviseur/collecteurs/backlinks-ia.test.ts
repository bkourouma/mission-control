import { describe, it, expect, vi, beforeEach } from "vitest";
const db = vi.hoisted(() => ({ seoBacklinkSnapshot: { findMany: vi.fn() }, seoAiVisibilityRun: { findMany: vi.fn() } }));
vi.mock("@/lib/db", () => ({ prisma: db }));
import { collecteBacklinks, collecteVisibiliteIa } from "./backlinks-ia";

const now = new Date("2026-11-20T00:00:00Z");
const context = { site: { id: "site", name: "Site", domain: "site.example", umamiWebsiteId: null, hasWordPress: false }, now, since: null };
beforeEach(() => vi.clearAllMocks());

describe("read-only backlinks and AI collectors", () => {
  it("does not turn stale backlinks data into an actionable recommendation", async () => {
    db.seoBacklinkSnapshot.findMany.mockResolvedValue([
      { id: "new", date: "2026-09-01", createdAt: new Date("2026-09-01"), referringDomains: 10 },
      { id: "old", date: "2026-08-01", createdAt: new Date("2026-08-01"), referringDomains: 30 },
    ]);
    expect((await collecteBacklinks(context)).candidates).toEqual([]);
  });
  it("routes backlink loss to human investigation with a dated provenance", async () => {
    db.seoBacklinkSnapshot.findMany.mockResolvedValue([
      { id: "new", date: "2026-11-19", createdAt: new Date("2026-11-19"), referringDomains: 10 },
      { id: "old", date: "2026-11-01", createdAt: new Date("2026-11-01"), referringDomains: 30 },
    ]);
    const result = await collecteBacklinks(context);
    expect(result.source).toBe("BACKLINKS");
    expect(result.candidates[0]).toMatchObject({ sourceRef: "new", kind: "EXTERNAL_MANUAL" });
    expect(result.candidates[0].detail).toContain("2026-11-19");
  });
  it("requires the same prompt text and model to compare AI API observations", async () => {
    const base = { startedAt: new Date("2026-11-19"), finishedAt: new Date("2026-11-19") };
    db.seoAiVisibilityRun.findMany.mockResolvedValue([
      { ...base, id: "new", results: [{ promptText: "question", model: "new-model", cited: false, mentioned: false }] },
      { ...base, id: "old", results: [{ promptText: "question", model: "old-model", cited: true, mentioned: true }] },
    ]);
    expect((await collecteVisibiliteIa(context)).candidates).toEqual([]);
    db.seoAiVisibilityRun.findMany.mockResolvedValue([
      { ...base, id: "new", results: [{ promptText: "question", model: "same-model", cited: false, mentioned: false }] },
      { ...base, id: "old", results: [{ promptText: "question", model: "same-model", cited: true, mentioned: true }] },
    ]);
    const result = await collecteVisibiliteIa(context);
    expect(result.candidates[0]).toMatchObject({ source: "AI_VISIBILITY", sourceRef: "new", priority: "LOW" });
    expect(result.candidates[0].detail).toContain("API");
  });
});
