import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import {
  DEFAULT_EXPORT_COLUMNS,
  KEYWORD_EXPORT_COLUMNS,
  MAX_ITEMS_PER_REQUEST,
  addListItemsSchema,
  type KeywordHandoff,
  type KeywordIdea,
} from "@/lib/seo/keywords-research/types";
import type { KeywordHandoffResult } from "./api-types";
import {
  MAX_HANDOFF_KEYWORDS,
  addItemsInBatches,
  addResultMessage,
  buildExportRequest,
  chunkItems,
  defaultScope,
  describeAddError,
  effectiveScope,
  exportSummary,
  fallbackFileName,
  ideaToListItem,
  ideasToListItems,
  orderColumns,
  parseTagsInput,
  planHandoff,
  selectionHint,
  selectionLabel,
  sendHandoffs,
  summarizeHandoffs,
  toggleColumn,
  validateNewList,
  type IdeasExportBase,
} from "./ideas-actions-logic";

const norm = (s: string) => s.replace(/[  ]/g, " ");

function idea(keyword: string, over: Partial<KeywordIdea> = {}): KeywordIdea {
  return {
    keyword,
    volume: 1200,
    difficulty: 42,
    difficultyLevel: "easy",
    intent: "informational",
    cpc: 1.25,
    competition: 0.3,
    wordCount: 2,
    serpFeatures: ["featured_snippet"],
    ...over,
  };
}

const where = { locationCode: 2250, languageCode: "fr" };
const BASE: IdeasExportBase = { type: "ideas", mode: "broad", seed: "vélo route", filter: {}, ...where };

describe("ideaToListItem", () => {
  it("normalise le mot-clé, reprend lieu et langue, fige les chiffres", () => {
    const item = ideaToListItem(idea("  Vélo   ROUTE ", { trend: [1, null, 3], parentTopic: "vélo" }), where, "2026-10-22T08:00:00.000Z");
    expect(item.keyword).toBe("vélo route");
    expect(item.locationCode).toBe(2250);
    expect(item.languageCode).toBe("fr");
    expect(item.tags).toEqual([]);
    expect(item.data).toMatchObject({
      query: "vélo route",
      volume: 1200,
      difficulty: 42,
      difficultyLevel: "easy",
      intent: "informational",
      cpc: 1.25,
      competition: 0.3,
      trend: [1, null, 3],
      parentTopic: "vélo",
      collectedAt: "2026-10-22T08:00:00.000Z",
    });
  });

  it("chiffres inconnus : nuls, jamais 0", () => {
    const item = ideaToListItem(idea("vélo", { volume: null, difficulty: null, difficultyLevel: null, intent: null, cpc: null, competition: null, serpFeatures: [] }), where, "2026-10-22T08:00:00.000Z");
    expect(item.data).toMatchObject({ volume: null, globalVolume: null, difficulty: null, cpc: null, competition: null, intent: null, trafficPotential: null, parentTopic: null, trend: [], serpFeatures: [] });
  });

  it("le résultat passe le schéma d'ajout du serveur", () => {
    const items = ideasToListItems([idea("a"), idea("b", { volume: null })], where, "2026-10-22T08:00:00.000Z");
    expect(addListItemsSchema.safeParse({ items }).success).toBe(true);
  });

  it("ne partage pas les tableaux avec l'idée d'origine", () => {
    const source = idea("a", { trend: [1, 2], serpFeatures: ["video"] });
    const item = ideaToListItem(source, where, "x");
    expect(item.data?.trend).not.toBe(source.trend);
    expect(item.data?.serpFeatures).not.toBe(source.serpFeatures);
  });
});

describe("ideasToListItems", () => {
  it("écarte les doublons (après normalisation) et les mots vides", () => {
    const items = ideasToListItems([idea("Vélo"), idea(" vélo "), idea("   "), idea("route")], where, "x");
    expect(items.map((i) => i.keyword)).toEqual(["vélo", "route"]);
  });
  it("liste vide", () => {
    expect(ideasToListItems([], where, "x")).toEqual([]);
  });
});

describe("chunkItems", () => {
  it("découpe par lots de 500 par défaut", () => {
    const items = Array.from({ length: MAX_ITEMS_PER_REQUEST * 2 + 1 }, (_, i) => i);
    const chunks = chunkItems(items);
    expect(chunks.map((c) => c.length)).toEqual([500, 500, 1]);
    expect(chunks.flat()).toEqual(items);
  });
  it("vide, exact et taille invalide", () => {
    expect(chunkItems([])).toEqual([]);
    expect(chunkItems([1, 2, 3, 4], 2)).toEqual([[1, 2], [3, 4]]);
    expect(chunkItems([1, 2], 0)).toEqual([[1], [2]]);
  });
});

describe("addItemsInBatches", () => {
  const items = ideasToListItems(Array.from({ length: 1100 }, (_, i) => idea(`mot ${i}`)), where, "x");
  it("cumule les lots", async () => {
    const send = vi.fn(async (batch: unknown[]) => ({ added: batch.length - 1, skipped: 1 }));
    const out = await addItemsInBatches(send, items);
    expect(send).toHaveBeenCalledTimes(3);
    expect(out).toEqual({ added: 1100 - 3, skipped: 3, error: null });
  });
  it("s'arrête à la première erreur et garde le début", async () => {
    const boom = new ApiError(404, "Liste introuvable.");
    const send = vi
      .fn<(b: unknown[]) => Promise<{ added: number; skipped: number }>>()
      .mockResolvedValueOnce({ added: 500, skipped: 0 })
      .mockRejectedValueOnce(boom);
    const out = await addItemsInBatches(send, items);
    expect(send).toHaveBeenCalledTimes(2);
    expect(out).toEqual({ added: 500, skipped: 0, error: boom });
  });
  it("aucun élément : aucun appel", async () => {
    const send = vi.fn();
    expect(await addItemsInBatches(send, [])).toEqual({ added: 0, skipped: 0, error: null });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("addResultMessage", () => {
  it("cas courants", () => {
    expect(norm(addResultMessage(18, 2))).toBe("18 ajoutés, 2 déjà dans la liste");
    expect(addResultMessage(1, 0)).toBe("1 ajouté");
    expect(addResultMessage(5, 0)).toBe("5 ajoutés");
    expect(addResultMessage(0, 2)).toBe("Aucun mot-clé ajouté : les 2 étaient déjà dans la liste.");
    expect(addResultMessage(0, 1)).toBe("Aucun mot-clé ajouté : il était déjà dans la liste.");
    expect(addResultMessage(0, 0)).toBe("Aucun mot-clé ajouté.");
  });
});

describe("describeAddError", () => {
  it("409, 404, 402/503 et autre", () => {
    expect(describeAddError(new ApiError(409, "x"))).toMatchObject({ kind: "message", message: expect.stringContaining("porte déjà ce nom") });
    expect(describeAddError(new ApiError(404, "x"))).toMatchObject({ kind: "message", message: expect.stringContaining("n’existe plus") });
    expect(describeAddError(new ApiError(402, "x"))).toEqual({ kind: "service" });
    expect(describeAddError(new ApiError(503, "x"))).toEqual({ kind: "service" });
    expect(describeAddError(new ApiError(400, "Le nom est trop long."))).toEqual({ kind: "message", message: "Le nom est trop long." });
    expect(describeAddError(null)).toMatchObject({ kind: "message" });
  });
});

describe("parseTagsInput et validateNewList", () => {
  it("sépare par virgules, normalise, dédoublonne", () => {
    expect(parseTagsInput(" Blog, Printemps ,, blog ,  Marque  Phare")).toEqual(["blog", "printemps", "marque phare"]);
    expect(parseTagsInput("")).toEqual([]);
  });
  it("nom vide ou trop long", () => {
    expect(validateNewList("   ", "")).toMatchObject({ ok: false, nameError: "Indiquez le nom de la liste.", tagsError: null });
    const long = validateNewList("a".repeat(81), "");
    expect(long).toMatchObject({ ok: false });
    expect(!long.ok && long.nameError).toContain("80");
  });
  it("nom valide, espaces compressés, étiquettes normalisées", () => {
    expect(validateNewList("  Idées   blog ", "Blog, SEO")).toEqual({ ok: true, input: { name: "Idées blog", tags: ["blog", "seo"] } });
  });
  it("20 étiquettes au plus, 40 caractères au plus", () => {
    const ok = Array.from({ length: 20 }, (_, i) => `t${i}`).join(",");
    expect(validateNewList("Liste", ok).ok).toBe(true);
    const many = validateNewList("Liste", `${ok},t20`);
    expect(many).toMatchObject({ ok: false, tagsError: "Au plus 20 étiquettes." });
    const longTag = validateNewList("Liste", "x".repeat(41));
    expect(!longTag.ok && longTag.tagsError).toContain("40");
  });
  it("signale les deux erreurs ensemble", () => {
    expect(validateNewList("", "x".repeat(41))).toMatchObject({ ok: false, nameError: expect.any(String), tagsError: expect.any(String) });
  });
});

describe("planHandoff", () => {
  it("une demande par mot-clé normalisé et distinct", () => {
    const plan = planHandoff("tracking", [idea("Vélo"), idea("vélo "), idea("route")], where);
    expect(plan).toEqual({
      ok: true,
      requests: [
        { to: "tracking", keyword: "vélo", locationCode: 2250, languageCode: "fr" },
        { to: "tracking", keyword: "route", locationCode: 2250, languageCode: "fr" },
      ],
    });
  });
  it("20 acceptés (limite de la rédaction), 21 refusés avec un message clair", () => {
    expect(MAX_HANDOFF_KEYWORDS).toBe(20);
    const max = Array.from({ length: MAX_HANDOFF_KEYWORDS }, (_, i) => idea(`mot ${i}`));
    expect(planHandoff("writing", max, where).ok).toBe(true);
    const plan = planHandoff("writing", [...max, idea("mot 20")], where);
    expect(plan.ok).toBe(false);
    expect(!plan.ok && plan.message).toContain("limité à 20");
    expect(!plan.ok && plan.message).toContain("21");
  });
  it("sélection vide", () => {
    expect(planHandoff("tracking", [], where)).toEqual({ ok: false, message: "Sélectionnez au moins un mot-clé dans le tableau." });
  });
});

describe("sendHandoffs et summarizeHandoffs", () => {
  const requests: KeywordHandoff[] = ["a", "b", "c", "d"].map((keyword) => ({ to: "tracking", keyword, locationCode: 2250, languageCode: "fr" }));
  const reply = (created: boolean, href: string | null): KeywordHandoffResult => ({ message: "ok", href, created });

  it("une erreur n'arrête pas les envois suivants", async () => {
    const send = vi
      .fn<(h: KeywordHandoff) => Promise<KeywordHandoffResult>>()
      .mockResolvedValueOnce(reply(true, "/seo/s/positions"))
      .mockRejectedValueOnce(new ApiError(409, "Mot-clé refusé."))
      .mockResolvedValueOnce(reply(false, "/seo/s/positions"))
      .mockResolvedValueOnce(reply(true, null));
    const outcomes = await sendHandoffs(send, requests);
    expect(send).toHaveBeenCalledTimes(4);
    const summary = summarizeHandoffs("tracking", outcomes);
    expect(summary.created).toBe(2);
    expect(summary.existing).toBe(1);
    expect(summary.failed).toEqual([{ keyword: "b", message: "Mot-clé refusé." }]);
    expect(summary.links).toEqual([{ keyword: "a", href: "/seo/s/positions" }]);
    expect(summary.text).toBe("Suivre les positions : 2 envoyés, 1 déjà présent, 1 en échec.");
  });

  it("un envoi refusé (plafond de mots-clés suivis) est un échec, pas un « déjà présent »", () => {
    const refused: KeywordHandoffResult = { message: "1 non ajouté : le plafond de 500 mots-clés suivis est atteint.", href: null, created: false, outcome: "refused" };
    const summary = summarizeHandoffs("tracking", [
      { keyword: "a", result: refused },
      { keyword: "b", result: { message: "ok", href: "/seo/s/positions", created: false, outcome: "existing" } },
    ]);
    expect(summary.failed).toEqual([{ keyword: "a", message: refused.message }]);
    expect(summary.existing).toBe(1);
    expect(summary.text).toBe("Suivre les positions : 1 déjà présent, 1 en échec.");
  });

  it("tout réussi, un seul envoi", () => {
    const summary = summarizeHandoffs("writing", [{ keyword: "a", result: reply(true, "/seo/s/redaction/d1") }]);
    expect(summary.text).toBe("Rédiger un contenu : 1 envoyé.");
    expect(summary.links).toEqual([{ keyword: "a", href: "/seo/s/redaction/d1" }]);
    expect(summary.failed).toEqual([]);
  });

  it("tout en échec, aucun résultat", () => {
    expect(summarizeHandoffs("writing", [{ keyword: "a", error: new Error("Boum") }]).text).toBe("Rédiger un contenu : 1 en échec.");
    expect(summarizeHandoffs("writing", []).text).toBe("Rédiger un contenu : rien à envoyer.");
  });
});

describe("textes de la barre", () => {
  it("compteur de sélection", () => {
    expect(selectionLabel(0)).toBe("Aucun mot-clé sélectionné");
    expect(selectionLabel(1)).toBe("1 mot-clé sélectionné");
    expect(norm(selectionLabel(1234))).toBe("1 234 mots-clés sélectionnés");
  });
  it("explication selon la sélection", () => {
    expect(selectionHint(0)).toContain("Cochez des lignes");
    expect(selectionHint(3)).toBeNull();
    expect(selectionHint(20)).toBeNull();
    expect(selectionHint(21)).toContain("limité à 20");
  });
});

describe("colonnes d'export", () => {
  const ids = KEYWORD_EXPORT_COLUMNS.map((c) => c.id);
  it("orderColumns suit l'ordre des fichiers et écarte les doublons", () => {
    expect(orderColumns(["cpc", "keyword", "cpc", "volume"])).toEqual(["keyword", "volume", "cpc"]);
    expect(orderColumns(new Set(ids.slice().reverse()))).toEqual(ids);
  });
  it("cocher insère à la bonne place", () => {
    expect(toggleColumn(["keyword", "cpc"], "volume", true)).toEqual(["keyword", "volume", "cpc"]);
  });
  it("décocher retire, mais jamais la dernière", () => {
    expect(toggleColumn(["keyword", "cpc"], "cpc", false)).toEqual(["keyword"]);
    expect(toggleColumn(["keyword"], "keyword", false)).toEqual(["keyword"]);
    expect(toggleColumn(["keyword"], "cpc", false)).toEqual(["keyword"]);
  });
  it("les colonnes par défaut sont valides et ordonnées", () => {
    expect(orderColumns(DEFAULT_EXPORT_COLUMNS)).toEqual([...DEFAULT_EXPORT_COLUMNS]);
  });
});

describe("portée et requête d'export", () => {
  it("portée par défaut et effective", () => {
    expect(defaultScope(3)).toBe("selection");
    expect(defaultScope(0)).toBe("filtered");
    expect(effectiveScope("selection", 0)).toBe("filtered");
    expect(effectiveScope("selection", 2)).toBe("selection");
    expect(effectiveScope("filtered", 2)).toBe("filtered");
  });

  it("sélection : mots-clés dans la source, normalisés et sans doublon", () => {
    const built = buildExportRequest({ format: "csv", columns: ["cpc", "keyword"], scope: "selection", source: BASE, selectedKeywords: ["Vélo", "vélo", "route"], filteredCount: 50 });
    expect(built).toEqual({
      ok: true,
      request: { format: "csv", columns: ["keyword", "cpc"], source: { ...BASE, keywords: ["vélo", "route"] } },
    });
  });

  it("sélection au format Excel : acceptée, avec les mêmes mots-clés", () => {
    const built = buildExportRequest({ format: "xlsx", columns: ["keyword"], scope: "selection", source: BASE, selectedKeywords: ["Vélo", "route"], filteredCount: 50 });
    expect(built).toEqual({ ok: true, request: { format: "xlsx", columns: ["keyword"], source: { ...BASE, keywords: ["vélo", "route"] } } });
  });

  it("résultats filtrés : aucune propriété keywords", () => {
    const built = buildExportRequest({ format: "xlsx", columns: [...DEFAULT_EXPORT_COLUMNS], scope: "filtered", source: BASE, selectedKeywords: ["a"], filteredCount: 50 });
    expect(built.ok).toBe(true);
    if (built.ok) {
      expect("keywords" in built.request.source).toBe(false);
      expect(built.request.format).toBe("xlsx");
    }
  });

  it("refus : aucune colonne, sélection vide, aucun résultat", () => {
    expect(buildExportRequest({ format: "csv", columns: [], scope: "filtered", source: BASE, selectedKeywords: [], filteredCount: 5 })).toEqual({ ok: false, message: "Cochez au moins une colonne à exporter." });
    expect(buildExportRequest({ format: "csv", columns: ["keyword"], scope: "selection", source: BASE, selectedKeywords: [], filteredCount: 5 }).ok).toBe(false);
    expect(buildExportRequest({ format: "csv", columns: ["keyword"], scope: "filtered", source: BASE, selectedKeywords: [], filteredCount: 0 })).toEqual({ ok: false, message: "Aucun résultat à exporter avec ces filtres." });
  });
});

describe("nom de fichier et synthèse", () => {
  it("nom de repli : sans accents, tirets, date et extension", () => {
    expect(fallbackFileName("csv", "Vélo de Route !", "2026-10-22")).toBe("mots-cles-velo-de-route-2026-10-22.csv");
    expect(fallbackFileName("xlsx", "", "2026-10-22")).toBe("mots-cles-2026-10-22.xlsx");
    expect(fallbackFileName("csv", "???", "2026-10-22")).toBe("mots-cles-2026-10-22.csv");
  });
  it("nom de repli borné", () => {
    const name = fallbackFileName("csv", "a".repeat(100), "2026-10-22");
    expect(name.length).toBeLessThanOrEqual("mots-cles-".length + 40 + "-2026-10-22.csv".length);
  });
  it("synthèse", () => {
    expect(norm(exportSummary({ format: "csv", scope: "selection", selectedCount: 12, filteredCount: 340, columnCount: 7 }))).toBe("CSV · 12 mots-clés sélectionnés · 7 colonnes");
    expect(norm(exportSummary({ format: "xlsx", scope: "filtered", selectedCount: 0, filteredCount: 1, columnCount: 1 }))).toBe("XLSX · 1 résultat filtré · 1 colonne");
    expect(norm(exportSummary({ format: "csv", scope: "filtered", selectedCount: 0, filteredCount: 1200, columnCount: 3 }))).toBe("CSV · 1 200 résultats filtrés · 3 colonnes");
  });
});
