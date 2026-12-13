import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lireRobotsEtReferentsIa, lireVisibiliteIa } from "./visibilite-ia";
import { appeler, creerBaseTest, donneesDe, echecDe, ilYaJours, jourIlYa, lancerComplet, type BaseTest } from "./test-utils";

const SECRET = "sk-or-v1-abcdefghijklmnopqrstuvwxyz0123456789";

interface Liste<T> {
  total: number;
  affiches: number;
  tronque: boolean;
  elements: T[];
}
interface SortieVisibilite {
  releve: { id: string; etat: string; complet: boolean } | null;
  tauxCitationGlobal: { reponsesExploitables: number; reponsesAvecCitation: number; tauxCitationPct: number | null };
  tendance: { tauxPrecedentPct: number | null; deltaPoints: number | null; sens: string | null } | null;
  parMoteur: { modele: string; libelle: string; tauxCitationPct: number | null }[];
  partDeVoix: { domaine: string; estLeSite: boolean; reponsesOuPresent: number }[];
  questions: Liste<{ question: string; active: boolean; tauxCitationPct: number | null }>;
  questionsActives: number;
  historique: { tauxCitationPct: number | null }[];
  planification: { frequence: string; plafondCoutUsd: number | null } | null;
  extraitsDeReponses?: { extrait: string | null }[];
  sentimentSurLaMarque?: { positif: number };
  note: string | null;
}
interface SortieRobots {
  periode: { du: string; au: string; jours: number };
  robots: {
    passagesTotal: number;
    passagesRobotsIa: number;
    liste: Liste<{ robot: string; famille: string | null; passages: number; joursActifs: number; passagesEnErreurHttp: number }>;
    pagesLesPlusLuesParLesRobotsIa: { chemin: string; passages: number }[];
    passagesParJour: { jour: string; passages: number }[];
  };
  visitesDepuisLesAssistantsIa: { total: number; totalPeriodePrecedente: number; variationPct: number | null; parAssistant: { assistant: string; visites: number }[]; parJour: { jour: string; visites: number }[] };
}

describe("outils de visibilité IA (base réelle)", () => {
  let base: BaseTest;
  let siteA: string;
  let siteB: string;
  let siteVide: string;

  beforeAll(async () => {
    base = await creerBaseTest("visibilite-ia");
    const p = base.prisma;
    siteA = (await p.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test" } })).id;
    siteB = (await p.site.create({ data: { name: "Beta", domain: "beta.test", scopeValue: "beta.test" } })).id;
    siteVide = (await p.site.create({ data: { name: "Vide", domain: "vide.test", scopeValue: "vide.test" } })).id;
    await p.siteCompetitor.create({ data: { siteId: siteA, domain: "rival.test" } });

    const q1 = await p.seoAiPrompt.create({ data: { siteId: siteA, text: "Quelle est la meilleure assurance auto ?" } });
    const q2 = await p.seoAiPrompt.create({ data: { siteId: siteA, text: "Assurance moto pas chère" } });
    await p.seoAiPrompt.create({ data: { siteId: siteA, text: "Question désactivée", active: false } });
    await p.seoAiPrompt.create({ data: { siteId: siteB, text: "Question de B" } });

    const modeles = JSON.stringify(["openai/gpt-4o", "perplexity/sonar"]);
    // Relevé précédent complet : 1 réponse citée sur 4 (25 %).
    const avant = await p.seoAiVisibilityRun.create({ data: { siteId: siteA, state: "DONE", startedAt: ilYaJours(14), models: modeles, promptCount: 2, costUsd: 0.2 } });
    for (const [prompt, model, cited] of [[q1, "openai/gpt-4o", true], [q1, "perplexity/sonar", false], [q2, "openai/gpt-4o", false], [q2, "perplexity/sonar", false]] as const) {
      await p.seoAiVisibilityResult.create({ data: { runId: avant.id, promptId: prompt.id, promptText: prompt.text, model, cited } });
    }
    // Relevé récent complet : 3 sur 4 (75 %).
    const recent = await p.seoAiVisibilityRun.create({ data: { siteId: siteA, state: "DONE", startedAt: ilYaJours(1), models: modeles, promptCount: 2, costUsd: 0.31 } });
    const lignes: [typeof q1, string, boolean, boolean, string | null][] = [
      [q1, "openai/gpt-4o", true, false, "positive"],
      [q1, "perplexity/sonar", true, true, null],
      [q2, "openai/gpt-4o", false, true, null],
      [q2, "perplexity/sonar", false, false, null],
    ];
    for (const [prompt, model, cited, mentioned, sentiment] of lignes) {
      await p.seoAiVisibilityResult.create({
        data: { runId: recent.id, promptId: prompt.id, promptText: prompt.text, model, cited, mentioned, sentiment, excerpt: `Réponse ${SECRET} ${"x".repeat(500)}`, sources: `[{"url":"${SECRET}"}]`, competitors: JSON.stringify([{ domain: "rival.test", kind: "source" }]) },
      });
    }
    await p.seoAiVisibilitySchedule.create({ data: { siteId: siteA, frequency: "weekly", day: 2, maxCostUsd: 1.5, nextRunAt: new Date("2026-12-14T08:00:00Z") } });

    // Robots et assistants.
    const bot = (siteId: string, day: string, nom: string, path: string, status: number, hits: number) => p.seoBotVisitDay.create({ data: { siteId, day, bot: nom, path, status, hits } });
    await bot(siteA, jourIlYa(1), "GPTBot", "/tarifs", 200, 10);
    await bot(siteA, jourIlYa(1), "GPTBot", "/cassee", 404, 2);
    await bot(siteA, jourIlYa(3), "ClaudeBot", "/tarifs", 200, 4);
    await bot(siteA, jourIlYa(2), "Googlebot", "/", 200, 50);
    await bot(siteA, jourIlYa(60), "GPTBot", "/vieux", 200, 99);
    await bot(siteB, jourIlYa(1), "Bingbot", "/", 200, 7);
    await p.seoCollectionRobotDay.create({ data: { siteId: siteA, day: jourIlYa(1), path: "/", bot: "GPTBot", status: 200, count: 5, lastAt: ilYaJours(1) } });
    const ref = (siteId: string, day: string, source: string, visits: number) => p.seoAiReferralDay.create({ data: { siteId, day, source, visits } });
    await ref(siteA, jourIlYa(1), "chatgpt", 12);
    await ref(siteA, jourIlYa(4), "perplexity", 3);
    await ref(siteA, jourIlYa(35), "chatgpt", 5);
    await ref(siteB, jourIlYa(1), "claude", 1);
  }, 120_000);
  afterAll(async () => {
    await base?.fermer();
  });

  describe("lire_visibilite_ia", () => {
    const entrees = (surcharge: Record<string, unknown> = {}) => ({ siteId: siteA, limite: null, avecExtraits: null, ...surcharge });

    it("calcule taux de citation, tendance, moteurs, part de voix, questions et planification", async () => {
      const d = await donneesDe<SortieVisibilite>(lireVisibiliteIa, entrees(), base.contexte());
      expect(d.releve).toMatchObject({ etat: "DONE", complet: true });
      expect(d.tauxCitationGlobal).toEqual({ reponsesExploitables: 4, reponsesAvecCitation: 3, tauxCitationPct: 75 });
      expect(d.tendance).toMatchObject({ tauxPrecedentPct: 25, deltaPoints: 50, sens: "hausse" });
      expect(d.parMoteur.map((m) => [m.modele, m.tauxCitationPct])).toEqual([["openai/gpt-4o", 100], ["perplexity/sonar", 50]]);
      expect(d.parMoteur[0]?.libelle).not.toBe("");
      expect(d.partDeVoix.find((v) => v.estLeSite)?.reponsesOuPresent).toBe(3);
      expect(d.partDeVoix.find((v) => v.domaine === "rival.test")?.reponsesOuPresent).toBe(4);
      expect(d.questions.total).toBe(3);
      expect(d.questionsActives).toBe(2);
      expect(d.questions.elements.find((q) => q.question.startsWith("Quelle"))?.tauxCitationPct).toBe(100);
      expect(d.historique.map((h) => h.tauxCitationPct)).toEqual([25, 75]);
      expect(d.planification).toMatchObject({ frequence: "weekly", plafondCoutUsd: 1.5 });
      expect(d.sentimentSurLaMarque?.positif).toBe(1);
    });

    it("n'ajoute des extraits (200 caractères au plus) que sur demande", async () => {
      expect((await donneesDe<SortieVisibilite>(lireVisibiliteIa, entrees(), base.contexte())).extraitsDeReponses).toBeUndefined();
      const d = await donneesDe<SortieVisibilite>(lireVisibiliteIa, entrees({ avecExtraits: true }), base.contexte());
      expect(d.extraitsDeReponses?.length).toBeGreaterThan(0);
      expect(d.extraitsDeReponses?.every((x) => (x.extrait?.length ?? 0) <= 200)).toBe(true);
    });

    it("borne les questions", async () => {
      const d = await donneesDe<SortieVisibilite>(lireVisibiliteIa, entrees({ limite: 1 }), base.contexte());
      expect(d.questions).toMatchObject({ total: 3, affiches: 1, tronque: true });
    });

    it("répond vide sans relevé, INTROUVABLE pour un site inconnu, et respecte la conversation", async () => {
      const vide = await donneesDe<SortieVisibilite>(lireVisibiliteIa, entrees({ siteId: siteVide }), base.contexte());
      expect(vide.releve).toBeNull();
      expect(vide.questions.total).toBe(0);
      expect((await echecDe(lireVisibiliteIa, entrees({ siteId: "inconnu" }), base.contexte())).code).toBe("INTROUVABLE");
      const b = await donneesDe<SortieVisibilite>(lireVisibiliteIa, entrees({ siteId: null }), base.contexte({ siteId: siteB }));
      expect(b.questions.total).toBe(1);
      expect(b.releve).toBeNull();
      expect((await lancerComplet(lireVisibiliteIa, entrees(), base.contexte({ siteId: siteB }))).ok).toBe(false);
    });

    it("ne laisse échapper aucun secret et reste compact avec beaucoup de questions et d'extraits", async () => {
      const gros = (await base.prisma.site.create({ data: { name: "Gros", domain: "gros.test", scopeValue: "gros.test" } })).id;
      const run = await base.prisma.seoAiVisibilityRun.create({ data: { siteId: gros, state: "DONE", startedAt: ilYaJours(1), models: JSON.stringify(["openai/gpt-4o"]), promptCount: 30 } });
      for (let i = 0; i < 40; i++) {
        const q = await base.prisma.seoAiPrompt.create({ data: { siteId: gros, text: `Question ${i} ${"q".repeat(400)}` } });
        await base.prisma.seoAiVisibilityResult.create({ data: { runId: run.id, promptId: q.id, promptText: q.text, model: "openai/gpt-4o", cited: i % 2 === 0, excerpt: "e".repeat(1000) } });
      }
      const r = await lancerComplet(lireVisibiliteIa, entrees({ siteId: gros, limite: 20, avecExtraits: true }), base.contexte());
      expect(r.ok).toBe(true);
      expect(r.texteModele.length).toBeLessThan(12_000);
      expect(r.texteModele).not.toContain("tronqué");
      const complet = await lancerComplet(lireVisibiliteIa, entrees({ avecExtraits: true }), base.contexte());
      expect(complet.texteModele).not.toContain(SECRET);
    }, 60_000);
  });

  describe("lire_robots_et_referents_ia", () => {
    const entrees = (surcharge: Record<string, unknown> = {}) => ({ siteId: siteA, jours: null, limite: null, ...surcharge });

    it("agrège les robots par famille et les visites par assistant sur la période par défaut", async () => {
      const d = await donneesDe<SortieRobots>(lireRobotsEtReferentsIa, entrees(), base.contexte());
      expect(d.periode).toMatchObject({ jours: 28 });
      expect(d.robots).toMatchObject({ passagesTotal: 66, passagesRobotsIa: 16 });
      const gpt = d.robots.liste.elements.find((x) => x.robot === "GPTBot");
      expect(gpt).toMatchObject({ famille: "IA", passages: 12, joursActifs: 1, passagesEnErreurHttp: 2 });
      expect(d.robots.liste.elements[0]?.robot).toBe("Googlebot");
      expect(d.robots.pagesLesPlusLuesParLesRobotsIa[0]).toMatchObject({ chemin: "/tarifs", passages: 14 });
      expect(d.robots.passagesParJour.length).toBe(3);
      expect(d.visitesDepuisLesAssistantsIa).toMatchObject({ total: 15, totalPeriodePrecedente: 5, variationPct: 200 });
      expect(d.visitesDepuisLesAssistantsIa.parAssistant[0]).toMatchObject({ assistant: "chatgpt", visites: 12 });
    });

    it("applique la période et la limite", async () => {
      const long = await donneesDe<SortieRobots>(lireRobotsEtReferentsIa, entrees({ jours: 90, limite: 1 }), base.contexte());
      expect(long.robots.passagesTotal).toBe(165);
      expect(long.robots.liste).toMatchObject({ total: 3, affiches: 1, tronque: true });
      const court = await donneesDe<SortieRobots>(lireRobotsEtReferentsIa, entrees({ jours: 2 }), base.contexte());
      expect(court.robots.passagesTotal).toBe(12);
    });

    it("répond vide sans donnée, INTROUVABLE pour un site inconnu, et respecte la conversation", async () => {
      const vide = await donneesDe<SortieRobots>(lireRobotsEtReferentsIa, entrees({ siteId: siteVide }), base.contexte());
      expect(vide.robots.passagesTotal).toBe(0);
      expect(vide.visitesDepuisLesAssistantsIa.total).toBe(0);
      expect((await echecDe(lireRobotsEtReferentsIa, entrees({ siteId: "inconnu" }), base.contexte())).code).toBe("INTROUVABLE");
      const b = await donneesDe<SortieRobots>(lireRobotsEtReferentsIa, entrees({ siteId: null }), base.contexte({ siteId: siteB }));
      expect(b.robots.passagesTotal).toBe(7);
      expect(b.visitesDepuisLesAssistantsIa.parAssistant[0]?.assistant).toBe("claude");
    });

    it("rejette un jour hors bornes au schéma et reste compact dans le pire cas", async () => {
      await expect(appeler(lireRobotsEtReferentsIa, entrees({ jours: 400 }), base.contexte())).rejects.toThrow();
      const gros = (await base.prisma.site.create({ data: { name: "Gros", domain: "gros.test", scopeValue: "gros.test" } })).id;
      const robots = ["GPTBot", "ClaudeBot", "PerplexityBot", "OAI-SearchBot", "Bingbot", "Googlebot", "ChatGPT-User"];
      for (let j = 0; j < 100; j++) {
        for (const r of robots) await base.prisma.seoBotVisitDay.create({ data: { siteId: gros, day: jourIlYa(j), bot: r, path: `/page-${j}-${"p".repeat(200)}`, status: j % 3 === 0 ? 404 : 200, hits: 3 } });
        await base.prisma.seoAiReferralDay.create({ data: { siteId: gros, day: jourIlYa(j), source: "chatgpt", visits: 2 } });
      }
      const r = await lancerComplet(lireRobotsEtReferentsIa, entrees({ siteId: gros, jours: 180, limite: 30 }), base.contexte());
      expect(r.ok).toBe(true);
      expect(r.texteModele.length).toBeLessThan(12_000);
      expect(r.texteModele).not.toContain("tronqué");
    }, 60_000);
  });
});
