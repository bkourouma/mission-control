import { describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";
import { WordPressError } from "@/lib/seo/wordpress/types";
import type { Recommendation } from "../types";
import { createWordPressDraftExecutor, deriveKeyword, documentIdsFromLog, VALIDER_AVANT_ENVOI, type DraftDocument, type WordPressDraftDeps } from "./wordpress";
import { PrerequisManquant, type ExecContext, type ExecSite } from "./types";

const site: ExecSite = { id: "site1", name: "Site", domain: "exemple.fr", umamiWebsiteId: null, gscProperty: null, archivedAt: null };
const rec = { id: "rec1", siteId: "site1", title: "SEO : Créer une page sur le devis, gratuit !", pageUrl: "https://exemple.fr/devis", kind: "WORDPRESS_DRAFT" } as unknown as Recommendation;

function makeCtx(logs: string[]): ExecContext {
  return { rec, site, actionRunId: "run1", now: () => new Date("2026-10-27T10:00:00Z"), log: async (l) => void logs.push(l) };
}

function makeDeps(over: Partial<WordPressDraftDeps> = {}) {
  const fresh: DraftDocument = { id: "doc1", title: "Titre", content: "" };
  const base = {
    hasConnection: vi.fn(async () => true),
    findPreviousDocumentId: vi.fn(async () => null),
    createDocument: vi.fn(async () => fresh),
    generateContent: vi.fn(async () => ({ html: "<p>Texte</p>", costUsd: 0.05, serpCostUsd: 0.01 })),
    saveContent: vi.fn(async () => undefined),
    validate: vi.fn(async () => undefined),
    publish: vi.fn<WordPressDraftDeps["publish"]>(async () => ({ editUrl: "https://wp.exemple.fr/wp-admin/post.php?post=7&action=edit" })),
    defaultCategoryId: vi.fn(async () => null as number | null),
  };
  return { ...base, ...over } as typeof base;
}

describe("deriveKeyword", () => {
  it("retire le préfixe « SEO : » et la ponctuation superflue", () => {
    expect(deriveKeyword({ title: "SEO : Créer une page sur le devis, gratuit !" })).toBe("Créer une page sur le devis, gratuit");
    expect(deriveKeyword({ title: "  « Refonte  du blog » . " })).toBe("Refonte du blog");
  });
  it("borne à 200 caractères et n'est jamais vide", () => {
    expect(deriveKeyword({ title: "a".repeat(500) })).toHaveLength(200);
    expect(deriveKeyword({ title: "SEO :" }).length).toBeGreaterThan(0);
    expect(deriveKeyword({ title: "" }).length).toBeGreaterThan(0);
  });
});

describe("repère de document", () => {
  it("retrouve les identifiants, le plus récent d'abord", () => {
    expect(documentIdsFromLog("a [document:x1] b\n[document:y2]")).toEqual(["y2", "x1"]);
  });
  it("la publication en brouillon avec validation automatique est l'hypothèse retenue", () => {
    expect(VALIDER_AVANT_ENVOI).toBe(true);
  });
});

describe("WORDPRESS_DRAFT : check", () => {
  it("refuse sans connexion WordPress", async () => {
    const ex = createWordPressDraftExecutor(makeDeps({ hasConnection: async () => false }));
    expect(ex.background).toBe(true);
    await expect(ex.check(rec, site)).rejects.toBeInstanceOf(PrerequisManquant);
    await expect(ex.check(rec, site)).rejects.toThrow("Reliez d'abord WordPress à ce site");
  });
  it("accepte avec une connexion", async () => {
    await expect(createWordPressDraftExecutor(makeDeps()).check(rec, site)).resolves.toBeUndefined();
  });
});

describe("WORDPRESS_DRAFT : run", () => {
  it("chemin heureux : crée, rédige, valide, envoie en brouillon", async () => {
    const deps = makeDeps({ defaultCategoryId: async () => 12 });
    const logs: string[] = [];
    const out = await createWordPressDraftExecutor(deps).run(makeCtx(logs));
    expect(deps.createDocument).toHaveBeenCalledWith(site, { keyword: "Créer une page sur le devis, gratuit", title: "SEO : Créer une page sur le devis, gratuit !", type: "ARTICLE", sourceUrl: "https://exemple.fr/devis" });
    expect(deps.saveContent).toHaveBeenCalledWith(site, "doc1", "<p>Texte</p>", "Titre");
    expect(deps.validate).toHaveBeenCalledWith(site, "doc1");
    expect(deps.publish).toHaveBeenCalledTimes(1);
    expect(deps.publish).toHaveBeenCalledWith("site1", "doc1", { categoryIds: [12], tagIds: [], newTags: [], excerpt: "" });
    const sent = deps.publish.mock.calls[0][2];
    expect(Object.keys(sent).sort()).toEqual(["categoryIds", "excerpt", "newTags", "tagIds"]);
    expect(deps.validate.mock.invocationCallOrder[0]).toBeLessThan(deps.publish.mock.invocationCallOrder[0]);
    expect(out.type).toBe("done");
    expect(out.costUsd).toBe(0.05);
    expect(out.summary).toContain("https://wp.exemple.fr/wp-admin/post.php?post=7&action=edit");
    expect(out.summary).toContain("rien n'est publié");
    expect(logs.some((l) => l.includes("[document:doc1]"))).toBe(true);
    expect(logs.some((l) => l.includes("/seo/site1/redaction/doc1"))).toBe(true);
    expect(logs).toContain("Texte marqué Validé pour l'envoi en brouillon");
    expect(logs.some((l) => l.includes("0.0100"))).toBe(true);
  });

  it("sans catégorie par défaut, envoie une liste vide", async () => {
    const deps = makeDeps();
    await createWordPressDraftExecutor(deps).run(makeCtx([]));
    expect(deps.publish.mock.calls[0][2].categoryIds).toEqual([]);
  });

  it.each([
    ["IA non configurée", new HttpError(503, "L'IA n'est pas configurée : ajoutez la clé.")],
    ["plafond atteint", new HttpError(402, "Le plafond mensuel d'IA est atteint.")],
    ["génération en échec", new Error("La génération a échoué.")],
  ])("repli quand : %s", async (_nom, err) => {
    const deps = makeDeps({ generateContent: vi.fn(async () => Promise.reject(err)) });
    const logs: string[] = [];
    const out = await createWordPressDraftExecutor(deps).run(makeCtx(logs));
    expect(out.type).toBe("waiting");
    expect(out.summary).toContain("Le texte n'a pas pu être rédigé automatiquement");
    expect(out.summary).toContain("/seo/site1/redaction/doc1");
    expect(out.summary).toContain("marquez cette recommandation comme faite");
    expect(deps.validate).not.toHaveBeenCalled();
    expect(deps.publish).not.toHaveBeenCalled();
    expect(logs.some((l) => l.includes("[document:doc1]"))).toBe(true);
  });

  it("repli quand le texte généré est vide, en conservant le coût", async () => {
    const deps = makeDeps({ generateContent: async () => ({ html: "  ", costUsd: 0.02 }) });
    const out = await createWordPressDraftExecutor(deps).run(makeCtx([]));
    expect(out.type).toBe("waiting");
    expect(out.costUsd).toBe(0.02);
    expect(deps.publish).not.toHaveBeenCalled();
  });

  it("réutilise le document d'une exécution précédente sans en créer un autre", async () => {
    const deps = makeDeps({ findPreviousDocumentId: async () => ({ id: "docOld", title: "Ancien", content: "<p>Déjà là</p>" }) });
    const logs: string[] = [];
    const out = await createWordPressDraftExecutor(deps).run(makeCtx(logs));
    expect(deps.createDocument).not.toHaveBeenCalled();
    expect(deps.generateContent).not.toHaveBeenCalled();
    expect(deps.publish).toHaveBeenCalledWith("site1", "docOld", expect.any(Object));
    expect(out.type).toBe("done");
    expect(out.costUsd).toBeNull();
    expect(logs.some((l) => l.includes("[document:docOld]"))).toBe(true);
  });

  it("réutilise un document vide et le rédige", async () => {
    const deps = makeDeps({ findPreviousDocumentId: async () => ({ id: "docOld", title: "Ancien", content: "" }) });
    await createWordPressDraftExecutor(deps).run(makeCtx([]));
    expect(deps.createDocument).not.toHaveBeenCalled();
    expect(deps.generateContent).toHaveBeenCalledTimes(1);
  });

  it("une erreur d'envoi remonte avec un message français et le lien du document", async () => {
    const deps = makeDeps({ publish: vi.fn(async () => Promise.reject(new WordPressError("ALREADY_LIVE", "Cet article est déjà en ligne dans WordPress."))) });
    const logs: string[] = [];
    await expect(createWordPressDraftExecutor(deps).run(makeCtx(logs))).rejects.toThrow(/L'envoi à WordPress a échoué : Cet article est déjà en ligne dans WordPress\. Le document est conservé dans la rédaction : \/seo\/site1\/redaction\/doc1/);
    expect(logs.some((l) => l.includes("conservé"))).toBe(true);
  });
});
