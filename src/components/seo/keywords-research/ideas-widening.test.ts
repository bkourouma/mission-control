import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { THIN_IDEAS_THRESHOLD, isThinIdeasCount, marketName, referenceMarketFor } from "@/lib/seo/keywords-research/reference-market";
import type { KeywordIdea } from "@/lib/seo/keywords-research/types";
vi.mock("./ideas-actions", () => ({ IdeasActionBar: () => null }));
import type { IdeasFetched, KeywordsApi } from "./api-types";
import { IdeasScreen } from "./ideas-screen";
import { wideningOffer, widenIdeas, widenedVolumesLabel } from "./ideas-screen-logic";
import { ThinMarketNotice, WidenedIdeasPanel } from "./thin-market-notice";

/**
 * Constat de production (2026-12-05) : « logiciel gestion scolaire » en Côte d'Ivoire, une seule idée. L'écran doit
 * l'expliquer, proposer d'élargir à la France avec le devis sur le bouton, et ne rien appeler sans ce clic.
 */

const norm = (s: string) => s.replace(/[\u00A0\u202F]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el)).replace(/&#x27;/g, "'");

const CI = 2384;
const FR = 2250;

function idea(keyword: string, volume: number | null = 100): KeywordIdea {
  return { keyword, volume, difficulty: 30, difficultyLevel: null, intent: null, cpc: null, competition: null, wordCount: keyword.split(" ").length, serpFeatures: [] };
}

function fetched(over: Partial<IdeasFetched> = {}): IdeasFetched {
  return {
    mode: "related",
    seed: "logiciel gestion scolaire",
    locationCode: CI,
    languageCode: "fr",
    ideas: [idea("logiciel gestion scolaire", 90)],
    total: 1,
    estimatedCostUsd: 0.096,
    actualCostUsd: 0.0121,
    fromCache: false,
    collectedAt: "2026-12-05T09:00:00.000Z",
    limit: 700,
    ...over,
  };
}

/** API espionne : toute méthode appelée est enregistrée ; aucune ne fait d'appel réseau. */
function spyApi(): KeywordsApi & { calls: string[] } {
  const calls: string[] = [];
  const handler: ProxyHandler<object> = {
    get(_target, prop) {
      if (prop === "demo") return false;
      if (prop === "calls") return calls;
      if (prop === "then") return undefined;
      return (...args: unknown[]) => {
        calls.push(String(prop));
        if (prop === "groupIdeas") return [];
        if (prop === "fetchIdeas") {
          const q = args[0] as { query: string; locationCode: number; languageCode: string; mode: IdeasFetched["mode"]; limit?: number };
          return Promise.resolve(fetched({ seed: q.query, locationCode: q.locationCode, mode: q.mode, ideas: Array.from({ length: 12 }, (_, i) => idea(`idée ${i}`, 1000 - i)), total: 12 }));
        }
        return Promise.resolve(null);
      };
    },
  };
  return new Proxy({}, handler) as KeywordsApi & { calls: string[] };
}

describe("marché de référence", () => {
  it("français → France ; anglais → États-Unis ; langue sans référence → aucun", () => {
    expect(referenceMarketFor("fr", CI)).toMatchObject({ locationCode: FR, name: "France", toName: "à la France", ofName: "de la France" });
    expect(referenceMarketFor("FR", 2686)?.locationCode).toBe(FR);
    expect(referenceMarketFor("en", 2826)).toMatchObject({ name: "États-Unis", toName: "aux États-Unis", inName: "aux États-Unis" });
    expect(referenceMarketFor("ar", 2504)).toBeNull();
  });

  it("aucun élargissement quand le pays visé est déjà le marché de référence", () => {
    expect(referenceMarketFor("fr", FR)).toBeNull();
  });

  it("noms des pays avec article", () => {
    expect(marketName(CI)).toMatchObject({ withArticle: "la Côte d'Ivoire", ofName: "de la Côte d'Ivoire", inName: "en Côte d'Ivoire" });
    expect(marketName(2686)).toMatchObject({ withArticle: "le Sénégal", ofName: "du Sénégal", inName: "au Sénégal" });
    expect(marketName(2012)).toMatchObject({ withArticle: "l'Algérie", toName: "à l'Algérie" });
    expect(marketName(999999)).toBeNull();
  });

  it("seuil : moins de 10 idées", () => {
    expect(THIN_IDEAS_THRESHOLD).toBe(10);
    expect(isThinIdeasCount(0)).toBe(true);
    expect(isThinIdeasCount(9)).toBe(true);
    expect(isThinIdeasCount(10)).toBe(false);
  });
});

describe("wideningOffer : moins de 10 idées → message et proposition avec devis", () => {
  it("1 idée en Côte d'Ivoire : message, élargissement à la France, devis sur le bouton, même recherche ailleurs", () => {
    const offer = wideningOffer(fetched());
    expect(offer).not.toBeNull();
    expect(offer!.title).toBe("Peu de données de recherche pour la Côte d'Ivoire : 1 idée seulement dans ce mode.");
    expect(norm(offer!.buttonLabel)).toBe("Élargir à la France (≈ 0,0960 $ au plus)");
    expect(offer!.estimateUsd).toBe(0.096);
    expect(offer!.detail).toContain("leurs volumes seront ceux de la France, pas ceux de la Côte d'Ivoire");
    expect(offer!.detail).toContain("rien n’est lancé sans votre clic");
    expect(offer!.query).toEqual({ query: "logiciel gestion scolaire", locationCode: FR, languageCode: "fr", mode: "related", limit: 700 });
  });

  it("0 idée et 9 idées : proposition ; 10 idées : rien", () => {
    expect(wideningOffer(fetched({ ideas: [] }))?.title).toContain("aucune idée dans ce mode");
    expect(wideningOffer(fetched({ ideas: Array.from({ length: 9 }, (_, i) => idea(`i${i}`)) }))?.title).toContain("9 idées seulement");
    expect(wideningOffer(fetched({ ideas: Array.from({ length: 10 }, (_, i) => idea(`i${i}`)) }))).toBeNull();
  });

  it("déjà en France, ou langue sans marché de référence : aucune proposition", () => {
    expect(wideningOffer(fetched({ locationCode: FR }))).toBeNull();
    expect(wideningOffer(fetched({ languageCode: "ar", locationCode: 2504 }))).toBeNull();
  });

  it("calculer la proposition n'appelle rien", () => {
    const api = spyApi();
    wideningOffer(fetched());
    html(createElement(ThinMarketNotice, { offer: wideningOffer(fetched())!, onWiden: () => api.fetchIdeas(wideningOffer(fetched())!.query), siteId: "s" }));
    expect(api.calls).toEqual([]);
  });
});

describe("aucun second appel sans action explicite", () => {
  it("l'écran Idées, même ouvert avec un mot de départ, n'appelle rien au rendu", () => {
    const api = spyApi();
    html(createElement(IdeasScreen, { context: { siteId: "s", locationCode: CI, languageCode: "fr" }, api, initialSeed: "logiciel gestion scolaire" }));
    expect(api.calls.filter((c) => c === "fetchIdeas" || c === "quoteIdeas")).toEqual([]);
  });

  it("le clic lance UNE recherche, sur le marché de référence, même mode, même limite", async () => {
    const api = spyApi();
    const offer = wideningOffer(fetched())!;
    expect(api.calls).toEqual([]);
    const widened = await widenIdeas(api, offer);
    expect(api.calls).toEqual(["fetchIdeas"]);
    expect(widened.locationCode).toBe(FR);
    expect(widened.mode).toBe("related");
  });

  it("le bouton porte le devis et appelle onWiden (et seulement lui) ; désactivé pendant la recherche", () => {
    const offer = wideningOffer(fetched())!;
    const onWiden = vi.fn();
    const h = html(createElement(ThinMarketNotice, { offer, onWiden, siteId: "s" }));
    expect(h).toContain("Peu de données de recherche pour la Côte d'Ivoire");
    expect(h).toContain("Élargir à la France (≈ 0,0960 $ au plus)");
    expect(onWiden).not.toHaveBeenCalled();
    const busy = html(createElement(ThinMarketNotice, { offer, onWiden, busy: true, siteId: "s" }));
    expect(busy).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Élargir à la France/s);
    expect(busy).toContain("Recherche élargie en cours");
  });
});

describe("idées élargies étiquetées par marché", () => {
  const widened = fetched({ locationCode: FR, ideas: [idea("logiciel de gestion scolaire", 1900), idea("logiciel école gratuit", 480)], total: 2, fromCache: true });

  it("chaque idée porte l'étiquette « France », volumes annoncés comme ceux de la France", () => {
    const h = html(createElement(WidenedIdeasPanel, { result: widened, marketLabel: "France" }));
    expect(h).toContain("Idées élargies · marché de référence : France");
    expect(h).toContain("Volumes mensuels mesurés en France, pas dans le pays du site");
    expect((h.match(/<span class="sr-only">Marché : <\/span>France/g) ?? []).length).toBe(2);
    expect(h).toContain("Idées de mots-clés du marché France (volumes : France)");
    expect(h).toContain("1 900");
    expect(widenedVolumesLabel(widened)).toBe("Volumes mensuels mesurés en France");
  });

  it("table en lecture seule : ni case à cocher, ni barre de sélection", () => {
    const h = html(createElement(WidenedIdeasPanel, { result: widened, marketLabel: "France" }));
    expect(h).not.toContain("Sélectionner");
    expect(h).not.toContain("Tout sélectionner");
  });
});
