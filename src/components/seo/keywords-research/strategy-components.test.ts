import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ContentStrategyResult } from "@/lib/seo/keywords-research/types";
import { createDemoKeywordsApi, DEMO_STRATEGY } from "./keywords-demo";
import { SeedsForm } from "./seeds-form";
import { HandoffResult, StrategyScreen } from "./strategy-screen";
import { TopicMap } from "./topic-map";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

const api = createDemoKeywordsApi({ latencyMs: 0 });
const context = { siteId: "site-1", locationCode: 2250, languageCode: "fr" };

describe("StrategyScreen", () => {
  it("chargement initial : titre, bandeau de démonstration, formulaire et état de chargement", () => {
    const h = html(createElement(StrategyScreen, { context, api }));
    expect(api.demo).toBe(true);
    expect(h).toContain("Stratégie de contenu");
    expect(h).toContain("Données de démonstration");
    expect(h).toContain("Mots-clés de départ");
    expect(h).toContain("Chargement de la dernière stratégie");
    expect(h).toContain('aria-busy="true"');
    expect(h).not.toContain("Carte des sujets");
  });
});

describe("SeedsForm", () => {
  const base = { defaultLocationCode: 2250, defaultLanguageCode: "fr", onSubmit: () => undefined };

  it("par défaut : champ étiqueté, compteur 0 / 5, aide, pays et langue", () => {
    const h = html(createElement(SeedsForm, base));
    expect(h).toContain("Mots-clés de départ");
    expect(h).toContain("0 / 5");
    expect(h).toContain("10 premiers résultats");
    expect(h).toContain("page pilier");
    expect(h).toContain("France");
    expect(h).toContain("Français");
    expect(h).toContain("Construire la stratégie");
    expect(h).not.toContain('role="alert"');
    expect(h).toMatch(/<label[^>]*for="([^"]+)-seeds"/);
  });

  it("graines proposées : compteur à jour", () => {
    const h = html(createElement(SeedsForm, { ...base, defaultSeeds: "audit seo\nagence seo\nseo local" }));
    expect(h).toContain("3 / 5");
  });

  it("au-delà de 5 : compteur d'alerte avec texte", () => {
    const h = html(createElement(SeedsForm, { ...base, defaultSeeds: "a\nb\nc\nd\ne\nf" }));
    expect(h).toContain("6 / 5");
    expect(h).toContain("trop nombreux");
  });

  it("avec erreur : message sous le champ, champ marqué invalide et relié au message", () => {
    const h = html(createElement(SeedsForm, { ...base, initialError: "Saisissez 1 à 5 mots-clés de départ, un par ligne." }));
    expect(h).toContain('role="alert"');
    expect(h).toContain("Saisissez 1 à 5 mots-clés de départ");
    expect(h).toContain('aria-invalid="true"');
    expect(h).toMatch(/aria-describedby="[^"]*-error/);
  });

  it("occupé : bouton désactivé", () => {
    const h = html(createElement(SeedsForm, { ...base, busy: true }));
    expect(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Construire/s.test(h)).toBe(true);
  });
});

describe("TopicMap", () => {
  it("stratégie complète : une carte par sujet avec pilier, sous-pages, KD et adresses partagées", () => {
    const h = html(createElement(TopicMap, { result: DEMO_STRATEGY }));
    expect((h.match(/<h3[^>]*>/g) ?? []).length).toBe(DEMO_STRATEGY.topics.length + 1); // + « Mots-clés non rattachés »
    for (const topic of DEMO_STRATEGY.topics) {
      expect(h).toContain(topic.label);
      expect(h).toContain(topic.pillar.keyword);
    }
    expect(h).toContain("Page pilier");
    expect(h).toContain("3 adresses communes sur 10");
    expect(h).toContain("sous-pages");
    expect(h).toContain("<details");
    expect(h).toContain("Difficulté moyenne");
    expect(h).toContain("Volume total");
    expect(h).toContain("agence-lumen.example/audit-seo-gratuit");
    expect(h).toContain('href="https://www.seo-pratique.example/audit-seo"');
    expect(h).toContain('rel="noopener noreferrer nofollow"');
    // grille : 1 colonne sur mobile, 2 à 3 sur grand écran
    expect(h).toContain("lg:grid-cols-2");
    expect(h).toContain("2xl:grid-cols-3");
  });

  it("sujets triés par volume cumulé décroissant", () => {
    const h = html(createElement(TopicMap, { result: DEMO_STRATEGY }));
    const order = DEMO_STRATEGY.topics.map((t) => ({ label: t.label, at: h.indexOf(`>${t.label}</h3>`) }));
    expect(order.every((o) => o.at > 0)).toBe(true);
    const sorted = [...order].sort((a, b) => a.at - b.at).map((o) => o.label);
    // « Référencement naturel » (pilier à fort volume) précède « Mots-clés de longue traîne ».
    expect(sorted.indexOf("Référencement naturel")).toBeLessThan(sorted.indexOf("Mots-clés de longue traîne"));
  });

  it("boutons d'envoi seulement avec un rappel ; désactivés pendant un envoi", () => {
    expect(html(createElement(TopicMap, { result: DEMO_STRATEGY }))).not.toContain("Rédiger la page pilier");
    const withCb = html(createElement(TopicMap, { result: DEMO_STRATEGY, onHandoff: () => undefined }));
    expect(withCb).toContain("Rédiger la page pilier");
    expect(withCb).toContain("Suivre les positions");
    expect((withCb.match(/Rédiger la page pilier/g) ?? []).length).toBe(DEMO_STRATEGY.topics.length);
    const busy = html(createElement(TopicMap, { result: DEMO_STRATEGY, onHandoff: () => undefined, busy: true }));
    expect(busy).toContain('disabled=""');
  });

  it("liens non http(s) refusés", () => {
    const first = DEMO_STRATEGY.topics[0]!;
    const result: ContentStrategyResult = {
      ...DEMO_STRATEGY,
      topics: [{ ...first, pillar: { ...first.pillar, sharedUrls: ["javascript:alert(1)", "https://ok.example/page"] } }],
    };
    const h = html(createElement(TopicMap, { result }));
    expect(h).not.toContain("javascript:");
    expect(h).toContain('href="https://ok.example/page"');
    expect(h).toContain("1 adresse commune");
  });

  it("stratégie sans sujet : message clair, pas de grille", () => {
    const h = html(createElement(TopicMap, { result: { ...DEMO_STRATEGY, topics: [], unassigned: [] } }));
    expect(h).toContain("Aucun sujet n’a pu être formé");
    expect(h).not.toContain("<article");
    expect(h).not.toContain("Mots-clés non rattachés");
  });

  it("mots-clés non rattachés : liste avec volume", () => {
    const h = html(createElement(TopicMap, { result: DEMO_STRATEGY }));
    expect(h).toContain("Mots-clés non rattachés");
    expect(h).toContain("rank math");
    expect(h).toContain("5 400 / mois");
  });

  it("volumes et difficultés inconnus : tiret, jamais 0", () => {
    const k = { keyword: "inconnu", volume: null, difficulty: null };
    const result: ContentStrategyResult = {
      ...DEMO_STRATEGY,
      topics: [{ id: "t", label: "Sujet", keywords: [k], pillar: { ...k, sharedUrls: [] }, subpages: [] }],
      unassigned: [],
    };
    const h = html(createElement(TopicMap, { result }));
    expect(h).toContain("Difficulté inconnue");
    expect(h).toContain("Aucune sous-page");
    expect(h).toContain("Aucune adresse commune");
    expect(h).not.toContain("0 / mois");
  });
});

describe("HandoffResult", () => {
  it("message et lien interne", () => {
    const h = html(createElement(HandoffResult, { message: "Mot-clé ajouté au suivi.", href: "/seo/site-1/positions", siteId: "site-1" }));
    expect(h).toContain("Mot-clé ajouté au suivi.");
    expect(h).toContain('href="/seo/site-1/positions"');
  });
  it("lien externe ignoré, rien sans message", () => {
    expect(html(createElement(HandoffResult, { message: "Ok", href: "https://evil.example", siteId: "s" }))).not.toContain("evil.example");
    expect(html(createElement(HandoffResult, { message: null, href: null, siteId: "s" }))).toBe("");
  });
});
