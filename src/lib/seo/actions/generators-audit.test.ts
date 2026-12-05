import { describe, expect, it, vi } from "vitest";

// Ces tests restent purs : aucune base ne doit s'ouvrir.
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { MAX_CANDIDATES_PER_RULE } from "./idea-candidate";
import {
  brokenPriority,
  linkIdeaCandidates,
  orphanPriority,
  technicalIdeaCandidates,
  technicalPriority,
  VISIBILITY_SUPPRESSING_CHECKS,
  weakPriority,
  type AuditIssueInput,
  type BrokenTargetInput,
  type LinkIdeaInput,
  type WeakPageInput,
} from "./generators-audit";
import { getCheck } from "@/lib/seo/audit/checks-catalog";
import type { AuditSeverity } from "@/lib/seo/audit/types";
import type { IdeaPriority } from "./types";
import { parseIdeaRationale } from "./types";

const issue = (over: Partial<AuditIssueInput> = {}): AuditIssueInput => ({
  checkId: "title-missing",
  severity: "WARNING",
  count: 3,
  pageCount: 3,
  label: "Titres manquants",
  ...over,
});

const linkInput = (over: Partial<LinkIdeaInput> = {}): LinkIdeaInput => ({ totalPages: 100, orphanCount: 0, orphanExamples: [], weakPages: [], brokenTargets: [], ...over });
const weak = (over: Partial<WeakPageInput> = {}): WeakPageInput => ({ url: "https://exemple.com/a", statusCode: 200, indexable: true, inlinks: 1, depth: 2, inSitemap: false, ...over });
const broken = (over: Partial<BrokenTargetInput> = {}): BrokenTargetInput => ({ url: "https://exemple.com/x", status: 404, linkCount: 2, sourceCount: 2, sourceExamples: ["https://exemple.com/a"], ...over });

describe("technicalIdeaCandidates", () => {
  it("ne propose rien sans problème", () => {
    expect(technicalIdeaCandidates({ totalPages: 100, issues: [] })).toEqual([]);
  });

  it("construit la candidate : type, source, règle, sujet, titre et justification", () => {
    const [c] = technicalIdeaCandidates({ totalPages: 40, issues: [issue({ pageCount: 12, count: 15, label: "Titres manquants" })] });
    expect(c).toMatchObject({ type: "technical", source: "audit", rule: "audit-issue", subject: "title-missing", page: null, keyword: null });
    expect(c.title).toBe("Corriger : Titres manquants (12 pages)");
    expect(c.rationale).toEqual({ controle: "Titres manquants", gravite: "Avertissement", occurrences: 15, pages: 12, pages_explorees: 40, part_pages_pct: 30, impressions_concernees: null, clics_concernes: null });
  });

  it("accorde « page » au singulier et omet le nombre pour un problème de site", () => {
    const [one, site] = technicalIdeaCandidates({ totalPages: 10, issues: [issue({ pageCount: 1 }), issue({ checkId: "robots-missing", label: "robots.txt absent", pageCount: 0 })] });
    expect(one.title).toBe("Corriger : Titres manquants (1 page)");
    expect(site.title).toBe("Corriger : robots.txt absent");
  });

  it("ignore un contrôle sans occurrence", () => {
    expect(technicalIdeaCandidates({ totalPages: 10, issues: [issue({ count: 0, pageCount: 0 })] })).toEqual([]);
  });

  it("ERROR est toujours haute, même sur une seule page", () => {
    const [c] = technicalIdeaCandidates({ totalPages: 1000, issues: [issue({ severity: "ERROR", pageCount: 1, count: 1 })] });
    expect(c.priority).toBe("high");
  });

  describe("priorité", () => {
    it("plafond selon la gravité sans donnée d'impact", () => {
      expect(technicalPriority("ERROR")).toBe("high");
      expect(technicalPriority("WARNING")).toBe("medium");
      expect(technicalPriority("NOTICE")).toBe("low");
    });
    it("un Avertissement très répandu n'est plus haut : plus de montée selon le nombre de pages", () => {
      const [c] = technicalIdeaCandidates({ totalPages: 40, issues: [issue({ severity: "WARNING", pageCount: 31, count: 31, label: "Titres trop longs" })] });
      expect(c.priority).toBe("medium");
      const [n] = technicalIdeaCandidates({ totalPages: 40, issues: [issue({ severity: "NOTICE", pageCount: 40, count: 40 })] });
      expect(n.priority).toBe("low");
    });
    it("descend d'un cran sous 1 % des impressions du site (y compris 0)", () => {
      expect(technicalPriority("ERROR", 0, 10_000)).toBe("medium");
      expect(technicalPriority("WARNING", 99, 10_000)).toBe("low");
      expect(technicalPriority("NOTICE", 0, 10_000)).toBe("low");
    });
    it("garde le plafond à 1 % des impressions du site ou plus", () => {
      expect(technicalPriority("ERROR", 100, 10_000)).toBe("high");
      expect(technicalPriority("WARNING", 5_000, 10_000)).toBe("medium");
    });
    it("garde le plafond sans impressions connues (contrôle de site) ou sans total exploitable", () => {
      expect(technicalPriority("ERROR", null, 10_000)).toBe("high");
      expect(technicalPriority("WARNING", 0, null)).toBe("medium");
      expect(technicalPriority("WARNING", 0, 0)).toBe("medium");
    });
    it("chaque identifiant de VISIBILITY_SUPPRESSING_CHECKS existe dans le catalogue", () => {
      expect(VISIBILITY_SUPPRESSING_CHECKS).toHaveLength(35);
      for (const id of VISIBILITY_SUPPRESSING_CHECKS) expect(getCheck(id), id).toBeDefined();
    });
    it("un contrôle qui supprime la visibilité garde son plafond à 0 impression sur un site à 60 000 impressions", () => {
      const cases: Array<[string, AuditSeverity, IdeaPriority]> = [
        ["robots-blocks-important-page", "ERROR", "high"],
        ["page-http-5xx", "ERROR", "high"],
        ["page-no-response", "ERROR", "high"],
        ["redirect-loop", "ERROR", "high"],
        ["redirect-to-error", "ERROR", "high"],
        ["canonical-to-error", "ERROR", "high"],
        ["canonical-to-noindex", "ERROR", "high"],
        ["sitemap-url-noindex", "WARNING", "medium"],
        ["hreflang-target-noindex", "WARNING", "medium"],
      ];
      for (const [id, severity, expected] of cases) {
        expect(technicalPriority(severity, 0, 60_000, id), id).toBe(expected);
        const [c] = technicalIdeaCandidates({ totalPages: 40, siteImpressions: 60_000, issues: [issue({ checkId: id, severity, pageCount: 3, count: 3, impressions: 0, clicks: 0 })] });
        expect(c.priority, id).toBe(expected);
      }
    });
    it("un contrôle personnalisé garde son plafond", () => {
      expect(technicalPriority("ERROR", 0, 60_000, "custom:x")).toBe("high");
      expect(technicalPriority("WARNING", 0, 60_000, "custom:x")).toBe("medium");
    });
    it("les contrôles de contenu descendent toujours à 0 impression", () => {
      expect(technicalPriority("WARNING", 0, 60_000, "response-very-slow")).toBe("low");
      expect(technicalPriority("WARNING", 0, 60_000, "title-too-long")).toBe("low");
      expect(technicalPriority("ERROR", 0, 60_000, "title-missing")).toBe("medium");
    });
    it("la candidate porte la priorité modulée et les chiffres d'impact dans sa justification", () => {
      const list = technicalIdeaCandidates({
        totalPages: 40,
        siteImpressions: 20_000,
        issues: [
          issue({ checkId: "title-too-long", severity: "WARNING", pageCount: 31, count: 31, label: "Titres trop longs", impressions: 120, clicks: 3 }),
          issue({ checkId: "mixed-content", severity: "ERROR", pageCount: 2, count: 2, label: "Contenu mixte", impressions: 4_000, clicks: 80 }),
          issue({ checkId: "robots-missing", severity: "WARNING", pageCount: 0, count: 1, label: "robots.txt absent", impressions: null, clicks: null }),
        ],
      });
      const by = (id: string) => list.find((c) => c.subject === id)!;
      expect(by("title-too-long").priority).toBe("low");
      expect(by("title-too-long").rationale).toMatchObject({ impressions_concernees: 120, clics_concernes: 3 });
      expect(by("mixed-content").priority).toBe("high");
      expect(by("robots-missing").priority).toBe("medium");
      expect(by("robots-missing").rationale).toMatchObject({ impressions_concernees: null, clics_concernes: null });
    });
  });

  it("écarte les contrôles informatifs, les personnalisés supprimés et les contrôles de liens", () => {
    const list = technicalIdeaCandidates({
      totalPages: 100,
      issues: [
        issue({ checkId: "a-info", informational: true }),
        issue({ checkId: "custom:abc", deletedCustom: true, label: "Contrôle supprimé" }),
        issue({ checkId: "page-orphan" }),
        issue({ checkId: "internal-link-broken" }),
        issue({ checkId: "page-one-inlink" }),
        issue({ checkId: "custom:vivant", label: "Mon contrôle" }),
        issue({ checkId: "h1-missing" }),
      ],
    });
    expect(list.map((c) => c.subject).sort()).toEqual(["custom:vivant", "h1-missing"]);
  });

  it("ordonne par priorité puis par pages concernées, et plafonne", () => {
    const issues: AuditIssueInput[] = [];
    for (let i = 0; i < 40; i++) issues.push(issue({ checkId: `n-${i}`, severity: "NOTICE", pageCount: 1 + i, count: 1 + i }));
    issues.push(issue({ checkId: "err", severity: "ERROR", pageCount: 1 }));
    const list = technicalIdeaCandidates({ totalPages: 1000, issues });
    expect(list).toHaveLength(MAX_CANDIDATES_PER_RULE);
    expect(list[0].subject).toBe("err");
    expect(list[1].subject).toBe("n-39");
  });

  it("produit une justification relisible par parseIdeaRationale", () => {
    const [c] = technicalIdeaCandidates({ totalPages: 0, issues: [issue({ pageCount: 0, count: 1 })] });
    expect(c.rationale.part_pages_pct).toBe(0);
    expect(parseIdeaRationale(JSON.stringify(c.rationale))).toEqual(c.rationale);
  });
});

describe("linkIdeaCandidates : pages orphelines", () => {
  const orphans = (orphanCount: number, totalPages = 1000) => linkIdeaCandidates(linkInput({ orphanCount, totalPages, orphanExamples: ["u1", "u2", "u3", "u4"] })).filter((c) => c.rule === "orphan-pages");

  it("ne propose rien sans page orpheline ni sans aucune donnée", () => {
    expect(orphans(0)).toEqual([]);
    expect(linkIdeaCandidates(linkInput({ totalPages: 0 }))).toEqual([]);
  });

  it("propose UNE idée pour le site, avec 3 exemples au plus", () => {
    const list = orphans(5);
    expect(list).toHaveLength(1);
    const [c] = list;
    expect(c).toMatchObject({ type: "links", source: "audit", subject: "site", page: null, keyword: null });
    expect(c.title).toBe("Relier 5 pages orphelines au maillage interne");
    expect(c.rationale).toEqual({ pages_orphelines: 5, pages_explorees: 1000, exemples: "u1 ; u2 ; u3" });
    expect(parseIdeaRationale(JSON.stringify(c.rationale))).toEqual(c.rationale);
  });

  it("accorde le titre au singulier", () => {
    expect(orphans(1)[0].title).toBe("Relier 1 page orpheline au maillage interne");
  });

  it("priorités : basse, moyenne dès 3, haute dès 20 pages ou 10 %", () => {
    expect(orphans(2)[0].priority).toBe("low");
    expect(orphans(3)[0].priority).toBe("medium");
    expect(orphans(19)[0].priority).toBe("medium");
    expect(orphans(20)[0].priority).toBe("high");
    expect(orphanPriority(10, 100)).toBe("high"); // 10 % pile
    expect(orphanPriority(9, 100)).toBe("medium");
    expect(orphanPriority(1, 10)).toBe("high"); // 10 % pile
    expect(orphanPriority(1, 0)).toBe("low"); // aucune page explorée : pas de part calculable
  });
});

describe("linkIdeaCandidates : pages peu liées", () => {
  const run = (weakPages: WeakPageInput[]) => linkIdeaCandidates(linkInput({ weakPages })).filter((c) => c.rule === "weakly-linked");

  it("construit la candidate (sujet et page = adresse, priorité basse)", () => {
    const [c] = run([weak({ inlinks: 0, depth: 3 })]);
    expect(c).toMatchObject({ type: "links", source: "audit", subject: "https://exemple.com/a", page: "https://exemple.com/a", keyword: null, priority: "low" });
    expect(c.rationale).toEqual({ liens_entrants: 0, profondeur: 3, dans_sitemap: false });
    expect(c.title).toContain("https://exemple.com/a");
    expect(parseIdeaRationale(JSON.stringify(c.rationale))).toEqual(c.rationale);
  });

  it("moyenne si dans le sitemap et profondeur d'au moins 4", () => {
    expect(weakPriority({ inSitemap: true, depth: 4 })).toBe("medium");
    expect(weakPriority({ inSitemap: true, depth: 3 })).toBe("low");
    expect(weakPriority({ inSitemap: false, depth: 9 })).toBe("low");
    expect(weakPriority({ inSitemap: true, depth: null })).toBe("low");
  });

  it("écarte l'accueil, les pages non indexables, hors statut 200 ou avec 2 liens entrants", () => {
    const list = run([
      weak({ url: "https://exemple.com/", depth: 0 }),
      weak({ url: "https://exemple.com/b", depth: null }),
      weak({ url: "https://exemple.com/c", indexable: false }),
      weak({ url: "https://exemple.com/d", statusCode: 301 }),
      weak({ url: "https://exemple.com/e", statusCode: null }),
      weak({ url: "https://exemple.com/f", inlinks: 2 }),
      weak({ url: "https://exemple.com/ok", inlinks: 1, depth: 1 }),
    ]);
    expect(list.map((c) => c.subject)).toEqual(["https://exemple.com/ok"]);
  });

  it("respecte le plafond en gardant les moyennes d'abord", () => {
    const pages: WeakPageInput[] = [];
    for (let i = 0; i < 40; i++) pages.push(weak({ url: `https://exemple.com/b${i}` }));
    pages.push(weak({ url: "https://exemple.com/profonde", depth: 6, inSitemap: true }));
    const list = run(pages);
    expect(list).toHaveLength(MAX_CANDIDATES_PER_RULE);
    expect(list[0].subject).toBe("https://exemple.com/profonde");
    expect(list[0].priority).toBe("medium");
  });
});

describe("linkIdeaCandidates : liens internes cassés", () => {
  const run = (brokenTargets: BrokenTargetInput[]) => linkIdeaCandidates(linkInput({ brokenTargets })).filter((c) => c.rule === "broken-internal-links");

  it("construit la candidate avec statut, liens, pages sources et exemples (3 au plus)", () => {
    const [c] = run([broken({ linkCount: 6, sourceCount: 4, sourceExamples: ["s1", "s2", "s3", "s4"] })]);
    expect(c).toMatchObject({ type: "links", source: "audit", subject: "https://exemple.com/x", page: "https://exemple.com/x", priority: "medium" });
    expect(c.rationale).toEqual({ statut_http: 404, liens_entrants: 6, pages_sources: 4, exemples: "s1 ; s2 ; s3" });
    expect(c.title).toContain("404");
    expect(parseIdeaRationale(JSON.stringify(c.rationale))).toEqual(c.rationale);
  });

  it("priorité : haute dès 5 pages sources ou en 5xx, sinon moyenne", () => {
    expect(brokenPriority(4, 404)).toBe("medium");
    expect(brokenPriority(5, 404)).toBe("high");
    expect(brokenPriority(1, 500)).toBe("high");
    expect(brokenPriority(1, 410)).toBe("medium");
  });

  it("écarte une cible qui répond sous 400 et ne propose rien sans cible", () => {
    expect(run([])).toEqual([]);
    expect(run([broken({ status: 301 }), broken({ linkCount: 0 })])).toEqual([]);
  });

  it("plafonne les cibles et garde les plus prioritaires", () => {
    const targets: BrokenTargetInput[] = [];
    for (let i = 0; i < 40; i++) targets.push(broken({ url: `https://exemple.com/m${i}` }));
    targets.push(broken({ url: "https://exemple.com/grave", status: 503 }));
    const list = run(targets);
    expect(list).toHaveLength(MAX_CANDIDATES_PER_RULE);
    expect(list[0].subject).toBe("https://exemple.com/grave");
  });
});

describe("linkIdeaCandidates : ensemble", () => {
  it("concatène orphelines, peu liées puis cassées", () => {
    const list = linkIdeaCandidates(linkInput({ orphanCount: 1, weakPages: [weak()], brokenTargets: [broken()] }));
    expect(list.map((c) => c.rule)).toEqual(["orphan-pages", "weakly-linked", "broken-internal-links"]);
  });

  it("borne les textes de justification à 500 caractères", () => {
    const [c] = linkIdeaCandidates(linkInput({ orphanCount: 3, orphanExamples: ["x".repeat(400), "y".repeat(400)] }));
    expect(String(c.rationale.exemples).length).toBeLessThanOrEqual(500);
  });
});
