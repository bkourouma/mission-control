import { describe, expect, it, vi } from "vitest";
import type { ContentStrategyDto, ContentStrategyResult, StrategyTopic } from "@/lib/seo/keywords-research/types";
import type { StrategyState } from "./api-types";
import { DEMO_STRATEGY } from "./keywords-demo";
import {
  LEGACY_STRATEGY_NOTICE,
  MAX_POLL_ATTEMPTS,
  POLL_INTERVAL_MS,
  averageKnownDifficulty,
  describeStrategyStatus,
  groupingRuleText,
  isInProgress,
  isLegacyStrategyResult,
  isInternalHref,
  parseSeeds,
  pollDecision,
  pollStrategy,
  resultSummary,
  safeSharedUrls,
  seedsCounterLabel,
  similarityLabel,
  sortedDiscarded,
  sortedTopicCards,
  sortedUnassigned,
  subpageCountLabel,
  supportCountLabel,
  sumKnownVolumes,
  topicCardData,
  validateStrategyInput,
} from "./strategy-logic";

function dto(status: ContentStrategyDto["status"], extra: Partial<ContentStrategyDto> = {}): ContentStrategyDto {
  return {
    id: "s1",
    siteId: "site",
    seeds: ["a"],
    locationCode: 2250,
    languageCode: "fr",
    status,
    result: null,
    costUsd: 0,
    error: null,
    createdAt: "2026-10-08T09:00:00.000Z",
    completedAt: null,
    ...extra,
  };
}

describe("parseSeeds", () => {
  it("sépare par lignes et par virgules, normalise et retire les doublons", () => {
    const r = parseSeeds("Audit SEO\n  agence   seo, Audit seo ;\r\n\n référencement naturel,");
    expect(r.seeds).toEqual(["audit seo", "agence seo", "référencement naturel"]);
    expect(r.duplicates).toBe(1);
  });
  it("texte vide ou blanc : aucune graine", () => {
    expect(parseSeeds("").seeds).toEqual([]);
    expect(parseSeeds(" \n , ; ").seeds).toEqual([]);
  });
  it("compteur", () => {
    expect(seedsCounterLabel(3)).toBe("3 / 5");
  });
});

describe("validateStrategyInput", () => {
  const base = { locationCode: 2250, languageCode: "fr" };
  it("saisie valide : requête normalisée", () => {
    const r = validateStrategyInput({ text: "Audit SEO\nagence seo", ...base });
    expect(r).toEqual({ ok: true, request: { seeds: ["audit seo", "agence seo"], locationCode: 2250, languageCode: "fr" } });
  });
  it("saisie vide : message", () => {
    const r = validateStrategyInput({ text: "  ", ...base });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("1 à 5 mots-clés");
  });
  it("plus de 5 : message avec le nombre à retirer", () => {
    const r = validateStrategyInput({ text: "a\nb\nc\nd\ne\nf\ng", ...base });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toContain("5 mots-clés de départ au plus");
      expect(r.error).toContain("7");
      expect(r.error).toContain("Retirez-en 2");
    }
  });
  it("exactement 5 : accepté ; les doublons ne comptent pas", () => {
    expect(validateStrategyInput({ text: "a\nb\nc\nd\ne\nA", ...base }).ok).toBe(true);
  });
  it("mot-clé trop long : message du contrat", () => {
    const r = validateStrategyInput({ text: "x".repeat(101), ...base });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("100 caractères");
  });
  it("langue invalide : message du contrat", () => {
    const r = validateStrategyInput({ text: "a", locationCode: 2250, languageCode: "!!" });
    expect(r.ok).toBe(false);
  });
});

describe("describeStrategyStatus", () => {
  it("en attente et en cours : travail en cours, rien à afficher", () => {
    for (const status of ["PENDING", "RUNNING"] as const) {
      const v = describeStrategyStatus(dto(status));
      expect(v.inProgress).toBe(true);
      expect(v.showResult).toBe(false);
      expect(v.canRetry).toBe(false);
      expect(v.tone).toBe("info");
    }
    expect(describeStrategyStatus(dto("RUNNING")).message).toContain("En cours");
  });
  it("terminée avec résultat : carte affichée", () => {
    const v = describeStrategyStatus(dto("DONE", { result: DEMO_STRATEGY }));
    expect(v).toMatchObject({ label: "Terminée", message: "Terminée", tone: "ok", showResult: true, inProgress: false });
  });
  it("terminée sans résultat : pas de carte", () => {
    expect(describeStrategyStatus(dto("DONE")).showResult).toBe(false);
  });
  it("échouée : message du serveur ou de repli, bouton Réessayer", () => {
    const v = describeStrategyStatus(dto("FAILED", { error: "Service indisponible." }));
    expect(v).toMatchObject({ message: "Échouée : Service indisponible.", tone: "error", canRetry: true, showResult: false });
    expect(describeStrategyStatus(dto("FAILED")).message).toMatch(/^Échouée : /);
  });
});

describe("stratégie interrompue", () => {
  it("en cours mais reprenable : présentée comme interrompue, avec la reprise proposée", () => {
    const v = describeStrategyStatus(dto("RUNNING"), true);
    expect(v).toMatchObject({ label: "Interrompue", tone: "error", inProgress: false, canRetry: true, showResult: false });
    expect(v.message).toContain("Reprenez-le");
  });
  it("terminée : jamais présentée comme interrompue", () => {
    expect(describeStrategyStatus(dto("DONE", { result: DEMO_STRATEGY }), true).label).toBe("Terminée");
  });
  it("la lecture s'arrête dès que la stratégie est reprenable", async () => {
    const read = vi.fn(async () => state(dto("RUNNING"), true));
    const out = await pollStrategy("s1", null, { read, sleep: () => Promise.resolve(), isCurrent: () => true, onUpdate: vi.fn() });
    expect(out.kind).toBe("finished");
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe("décision de lecture", () => {
  it("lit tant que l'état est en cours, s'arrête sinon", () => {
    expect(isInProgress("PENDING")).toBe(true);
    expect(isInProgress("RUNNING")).toBe(true);
    expect(isInProgress("DONE")).toBe(false);
    expect(isInProgress("FAILED")).toBe(false);
    expect(pollDecision("RUNNING", 0)).toBe("poll");
    expect(pollDecision("DONE", 0)).toBe("finished");
    expect(pollDecision("FAILED", 3)).toBe("finished");
  });
  it("plafond de 75 lectures, une toutes les 4 s (5 minutes)", () => {
    expect(MAX_POLL_ATTEMPTS).toBe(75);
    expect(POLL_INTERVAL_MS).toBe(4000);
    expect(pollDecision("RUNNING", 74)).toBe("poll");
    expect(pollDecision("RUNNING", 75)).toBe("timeout");
    expect(pollDecision("PENDING", 5, 5)).toBe("timeout");
  });
});

/** État lu auprès du serveur autour d'une stratégie. */
function state(strategy: ContentStrategyDto, resumable = false): StrategyState {
  return { strategy, progress: null, resumable };
}

describe("pollStrategy", () => {
  const noWait = () => Promise.resolve();

  it("lit jusqu'à la fin, attend 4 s entre deux lectures et notifie chaque état", async () => {
    const reads = [state(dto("RUNNING")), state(dto("DONE", { result: DEMO_STRATEGY }))];
    const read = vi.fn(async () => reads.shift()!);
    const sleep = vi.fn(noWait);
    const onUpdate = vi.fn();
    const out = await pollStrategy("s1", state(dto("RUNNING")), { read, sleep, isCurrent: () => true, onUpdate });
    expect(out.kind).toBe("finished");
    expect(read).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(4000);
    expect(onUpdate).toHaveBeenCalledTimes(2);
  });

  it("reprise : un état déjà terminé ne déclenche aucune lecture", async () => {
    const read = vi.fn();
    const out = await pollStrategy("s1", state(dto("DONE")), { read, sleep: noWait, isCurrent: () => true, onUpdate: vi.fn() });
    expect(out.kind).toBe("finished");
    expect(read).not.toHaveBeenCalled();
  });

  it("sans état connu : première lecture immédiate, sans attente", async () => {
    const sleep = vi.fn(noWait);
    const out = await pollStrategy("s1", null, { read: async () => state(dto("DONE")), sleep, isCurrent: () => true, onUpdate: vi.fn() });
    expect(out.kind).toBe("finished");
    expect(sleep).not.toHaveBeenCalled();
  });

  it("plafond atteint : délai dépassé, aucune lecture au-delà", async () => {
    const read = vi.fn(async () => state(dto("RUNNING")));
    const out = await pollStrategy("s1", state(dto("RUNNING")), { read, sleep: noWait, isCurrent: () => true, onUpdate: vi.fn(), maxAttempts: 3 });
    expect(out.kind).toBe("timeout");
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("annulation pendant l'attente : plus aucune lecture", async () => {
    let current = true;
    const read = vi.fn(async () => state(dto("RUNNING")));
    const sleep = vi.fn(async () => {
      current = false;
    });
    const out = await pollStrategy("s1", state(dto("RUNNING")), { read, sleep, isCurrent: () => current, onUpdate: vi.fn() });
    expect(out.kind).toBe("cancelled");
    expect(read).not.toHaveBeenCalled();
  });

  it("réponse tardive après annulation : ignorée", async () => {
    let current = true;
    const onUpdate = vi.fn();
    const read = vi.fn(async () => {
      current = false;
      return state(dto("DONE"));
    });
    const out = await pollStrategy("s1", state(dto("RUNNING")), { read, sleep: noWait, isCurrent: () => current, onUpdate });
    expect(out.kind).toBe("cancelled");
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("erreur de lecture : renvoyée, sans nouvelle tentative", async () => {
    const boom = new Error("réseau");
    const read = vi.fn(async () => {
      throw boom;
    });
    const out = await pollStrategy("s1", state(dto("RUNNING")), { read, sleep: noWait, isCurrent: () => true, onUpdate: vi.fn() });
    expect(out).toEqual({ kind: "error", error: boom });
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe("carte des sujets", () => {
  it("somme des volumes connus ; nulle si aucun n'est connu", () => {
    expect(sumKnownVolumes([{ volume: 100 }, { volume: null }, { volume: 50 }])).toBe(150);
    expect(sumKnownVolumes([{ volume: null }])).toBeNull();
    expect(sumKnownVolumes([])).toBeNull();
    expect(sumKnownVolumes([{ volume: 0 }])).toBe(0);
  });
  it("difficulté moyenne arrondie ; nulle si aucune n'est connue", () => {
    expect(averageKnownDifficulty([{ difficulty: 10 }, { difficulty: 21 }, { difficulty: null }])).toBe(16);
    expect(averageKnownDifficulty([{ difficulty: null }])).toBeNull();
  });
  it("libellés", () => {
    expect(subpageCountLabel(0)).toBe("Aucune sous-page");
    expect(subpageCountLabel(1)).toBe("1 sous-page");
    expect(subpageCountLabel(4)).toBe("4 sous-pages");
    expect(similarityLabel(3)).toBe("3 adresses communes sur 10");
    expect(similarityLabel(1)).toBe("1 adresse commune sur 10");
  });
  it("adresses communes : http(s) seulement, sans doublon", () => {
    const urls = safeSharedUrls(["https://a.example/x/", "javascript:alert(1)", "data:text/html,x", "/relatif", "https://a.example/x/", "http://b.example"]);
    expect(urls.map((u) => u.href)).toEqual(["https://a.example/x/", "http://b.example/"]);
    expect(urls[0]!.label).toBe("a.example/x");
  });
  it("sujets triés par volume cumulé décroissant", () => {
    const cards = sortedTopicCards(DEMO_STRATEGY);
    expect(cards).toHaveLength(DEMO_STRATEGY.topics.length);
    const volumes = cards.map((c) => c.totalVolume);
    expect(volumes).toEqual([...volumes].sort((a, b) => (b ?? -1) - (a ?? -1)));
    for (const c of cards) {
      expect(c.pillar.keyword).toBeTruthy();
      expect(c.subpageCount).toBe(c.subpages.length);
    }
  });
  it("sujet sans volume connu : en dernier, volume « inconnu » et non 0", () => {
    const topic = (id: string, volume: number | null): StrategyTopic => {
      const k = { keyword: id, volume, difficulty: null };
      return { id, label: id, keywords: [k], pillar: { ...k, sharedUrls: [] }, subpages: [] };
    };
    const cards = sortedTopicCards({ topics: [topic("inconnu", null), topic("petit", 10), topic("grand", 500)] });
    expect(cards.map((c) => c.id)).toEqual(["grand", "petit", "inconnu"]);
    expect(cards[2]!.totalVolume).toBeNull();
    expect(cards[2]!.averageDifficulty).toBeNull();
  });
  it("le pilier absent de la liste des mots-clés est compté une fois", () => {
    const pillar = { keyword: "p", volume: 100, difficulty: 20, sharedUrls: [] };
    const card = topicCardData({ id: "t", label: "T", keywords: [{ keyword: "q", volume: 50, difficulty: 40 }], pillar, subpages: [] });
    expect(card.totalVolume).toBe(150);
    expect(card.keywordCount).toBe(2);
    expect(card.averageDifficulty).toBe(30);
  });
  it("sous-pages triées par volume décroissant", () => {
    const k = (keyword: string, volume: number | null) => ({ keyword, volume, difficulty: null });
    const card = topicCardData({
      id: "t",
      label: "T",
      keywords: [k("p", 1), k("a", 5), k("b", null), k("c", 9)],
      pillar: { ...k("p", 1), sharedUrls: [] },
      subpages: [k("a", 5), k("b", null), k("c", 9)],
    });
    expect(card.subpages.map((s) => s.keyword)).toEqual(["c", "a", "b"]);
  });
  it("mots-clés à part triés ; synthèse (format 2) et ancienne synthèse (format 1)", () => {
    expect(sortedUnassigned(DEMO_STRATEGY)[0]!.volume).toBe(5400);
    expect(resultSummary(DEMO_STRATEGY)).toBe("4 sujets avec page pilier chacun, 3 mots-clés à part, 2 écartés (hors sujet)");
    expect(resultSummary({ topics: [], unassigned: [], version: 2, discarded: [] })).toBe("Aucun sujet, aucun mot-clé à part, aucun écarté");
    const legacy = { ...DEMO_STRATEGY, version: undefined, discarded: undefined };
    expect(resultSummary(legacy)).toBe("4 sujets, 3 mots-clés non rattachés");
    expect(resultSummary({ topics: [], unassigned: [] })).toBe("Aucun sujet, aucun mot-clé non rattaché");
  });
  it("lien interne seulement", () => {
    expect(isInternalHref("/seo/s/positions")).toBe(true);
    expect(isInternalHref("//evil.example")).toBe(false);
    expect(isInternalHref("https://evil.example")).toBe(false);
    expect(isInternalHref(null)).toBe(false);
  });
});

describe("stratégie format 2 : rôles des pages, pages de soutien, écartés, ancien format", () => {
  const k = (keyword: string, volume: number | null) => ({ keyword, volume, difficulty: null });
  const topic = (pillar: string, others: string[], supports: string[] = []): StrategyTopic => ({
    id: pillar,
    label: pillar,
    keywords: [k(pillar, 100), ...others.map((o) => k(o, 10))],
    pillar: { ...k(pillar, 100), sharedUrls: [] },
    subpages: others.map((o) => k(o, 10)),
    supports: supports.map((o) => k(o, 5)),
  });

  it("« page pilier » seulement à partir de 3 mots-clés ; 2 : page principale ; 1 : page unique", () => {
    expect(topicCardData(topic("a", ["b", "c"]))).toMatchObject({ role: "pillar", roleLabel: "Page pilier", writeLabel: "Rédiger la page pilier" });
    expect(topicCardData(topic("a", ["b"]))).toMatchObject({ role: "main", roleLabel: "Page principale", writeLabel: "Rédiger la page" });
    expect(topicCardData(topic("a", []))).toMatchObject({ role: "single", roleLabel: "Page unique", writeLabel: "Rédiger la page" });
    // Seuil enregistré avec le résultat.
    expect(topicCardData(topic("a", ["b", "c"]), 4).role).toBe("main");
  });

  it("les pages de soutien ne comptent pas pour la page pilier, mais dans le volume du sujet", () => {
    const card = topicCardData(topic("a", ["b"], ["x", "y"]));
    expect(card.role).toBe("main");
    expect(card.supports.map((s) => s.keyword)).toEqual(["x", "y"]);
    expect(card.supportCountLabel).toBe("2 pages de soutien");
    expect(card.totalVolume).toBe(100 + 10 + 5 + 5);
    expect(supportCountLabel(1)).toBe("1 page de soutien");
    expect(supportCountLabel(0)).toBe("Aucune page de soutien");
  });

  it("sujets à page pilier d'abord, puis à page principale, puis à page unique", () => {
    const cards = sortedTopicCards({ topics: [topic("seul", []), topic("pilier", ["b", "c"]), topic("duo", ["d"])] });
    expect(cards.map((c) => c.id)).toEqual(["pilier", "duo", "seul"]);
  });

  it("ancienne stratégie (23 sujets d'un seul mot-clé) : lisible, aucune « page pilier », avertissement", () => {
    const legacy: ContentStrategyResult = { seeds: ["logiciel gestion scolaire"], topics: Array.from({ length: 23 }, (_, i) => topic(`mot ${i}`, [])), unassigned: [], similarity: 3, generatedAt: "2026-12-05T09:00:00.000Z" };
    expect(isLegacyStrategyResult(legacy)).toBe(true);
    const cards = sortedTopicCards(legacy);
    expect(cards).toHaveLength(23);
    expect(cards.every((c) => c.role === "single")).toBe(true);
    expect(sortedDiscarded(legacy)).toEqual([]);
    expect(groupingRuleText(legacy)).toBe("Mots-clés regroupés quand leurs 10 premiers résultats partagent au moins : 3 adresses communes sur 10.");
    expect(LEGACY_STRATEGY_NOTICE).toMatch(/ancienne méthode/);
  });

  it("écartés triés par volume, raison conservée ; règle du format 2", () => {
    const rows = sortedDiscarded({ discarded: [{ ...k("a", 5), reason: "r1" }, { ...k("b", 50), reason: "r2" }, { ...k("c", null), reason: "" }] });
    expect(rows.map((r) => [r.keyword, r.reason])).toEqual([["b", "r2"], ["a", "r1"], ["c", "Hors sujet."]]);
    expect(isLegacyStrategyResult(DEMO_STRATEGY)).toBe(false);
    expect(groupingRuleText(DEMO_STRATEGY)).toMatch(/partagent l’essentiel de leurs mots.*Une page pilier à partir de 3 mots-clés/);
  });
});
