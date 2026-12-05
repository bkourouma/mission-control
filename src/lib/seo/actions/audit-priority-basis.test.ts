import { describe, expect, it } from "vitest";
import { VISIBILITY_SUPPRESSING_CHECKS as FROM_GENERATORS } from "./generators-audit";
import { auditCheckOfDedupKey, auditPriorityBasis, VISIBILITY_SUPPRESSING_CHECKS } from "./audit-priority-basis";
import { ideaDedupKey } from "./types";
import { toIdeaDto } from "./tasks";

const key = (subject: string) => ideaDedupKey({ siteId: "s1", rule: "audit-issue", subject });

describe("auditPriorityBasis", () => {
  it("la liste des contrôles sans descente est la même que celle des générateurs", () => {
    expect(FROM_GENERATORS).toBe(VISIBILITY_SUPPRESSING_CHECKS);
  });
  it("lit le contrôle dans la clé, y compris un contrôle personnalisé encodé", () => {
    expect(auditCheckOfDedupKey(key("title-missing"))).toBe("title-missing");
    expect(auditCheckOfDedupKey(key("custom:abc"))).toBe("custom:abc");
    expect(auditCheckOfDedupKey("idea:s1:low-ctr:x")).toBeNull();
    expect(auditCheckOfDedupKey(null)).toBeNull();
  });
  it("impressions connues sur un contrôle ordinaire : impressions", () => {
    expect(auditPriorityBasis("audit-issue", key("title-missing"), { impressions_concernees: 120 })).toBe("impressions");
    expect(auditPriorityBasis("audit-issue", key("title-missing"), { impressions_concernees: 0 })).toBe("impressions");
  });
  it("contrôle qui supprime la visibilité, ou personnalisé : gravité seule, même avec impressions", () => {
    expect(auditPriorityBasis("audit-issue", key("page-noindex"), { impressions_concernees: 500 })).toBe("severity-visibility");
    expect(auditPriorityBasis("audit-issue", key("custom:abc"), { impressions_concernees: 500 })).toBe("severity-custom");
    expect(auditPriorityBasis("audit-issue", key("custom:abc"), {})).toBe("severity-custom");
  });
  it("impressions inconnues : gravité seule, impressions non disponibles", () => {
    expect(auditPriorityBasis("audit-issue", key("title-missing"), { impressions_concernees: null })).toBe("severity-no-impressions");
  });
  it("idée ancienne sans la clé : inconnu ; autre règle : null", () => {
    expect(auditPriorityBasis("audit-issue", key("title-missing"), { gravite: "ERROR" })).toBe("unknown");
    expect(auditPriorityBasis("audit-issue", null, {})).toBe("unknown");
    expect(auditPriorityBasis("low-ctr", "idea:s1:low-ctr:x", { impressions_concernees: 5 })).toBeNull();
    expect(auditPriorityBasis(null, null, {})).toBeNull();
  });
  it("le DTO l'expose sans toucher priorité, titre ni score", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const row = {
      id: "i1", siteId: "s1", type: "technical", source: "audit", page: null, keyword: null, title: "Corriger : titre manquant",
      rationale: JSON.stringify({ impressions_concernees: 40 }), priority: "medium", status: "NEW", dedupKey: key("title-missing"),
      createdAt: now, updatedAt: now, lastSeenAt: now, opportunityScore: 0,
    } as unknown as Parameters<typeof toIdeaDto>[0];
    const dto = toIdeaDto(row);
    expect(dto.auditPriorityBasis).toBe("impressions");
    expect(dto.priority).toBe("medium");
    expect(dto.title).toBe("Corriger : titre manquant");
    expect(dto.opportunityScore).toBe(0);
    expect(dto.rule).toBe("audit-issue");
  });
});
