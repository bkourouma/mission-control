import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lireDepenses, lirePlafonds } from "./depenses";
import { appeler, creerBaseTest, donneesDe, echecDe, ilYaJours, lancerComplet, type BaseTest } from "./test-utils";

describe("outils dépenses et plafonds (base réelle)", () => {
  let base: BaseTest;
  let alphaId = "";
  let betaId = "";
  let vide = "";

  const ia = (jours: number, usage: string, costUsd: number, siteId: string | null, model = "anthropic/claude-sonnet-5.5") => {
    const createdAt = ilYaJours(jours);
    return base.prisma.seoAiSpend.create({ data: { month: createdAt.toISOString().slice(0, 7), createdAt, usage, model, costUsd, inputTokens: 1000, outputTokens: 200, siteId } });
  };
  const dfs = (jours: number, service: string, costUsd: number) => {
    const createdAt = ilYaJours(jours);
    return base.prisma.dataForSeoSpend.create({ data: { month: createdAt.toISOString().slice(0, 7), createdAt, service, costUsd } });
  };

  beforeAll(async () => {
    base = await creerBaseTest("depenses");
    const p = base.prisma;
    alphaId = (await p.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test", umamiWebsiteId: "umami-alpha" } })).id;
    betaId = (await p.site.create({ data: { name: "Beta", domain: "beta.test", scopeValue: "beta.test" } })).id;
    vide = (await p.site.create({ data: { name: "Vide", domain: "vide.test", scopeValue: "vide.test" } })).id;

    await ia(1, "chat", 0.5, alphaId);
    await ia(2, "chat", 0.25, betaId);
    await ia(3, "brief", 1, alphaId, "openai/gpt-x");
    await ia(20, "article", 2, null);
    await ia(200, "article", 10, null); // hors période de 30 jours
    await dfs(1, "serp", 0.1);
    await dfs(5, "keyword_overview", 0.2);
    await dfs(200, "serp", 5);

    await p.claudeRun.create({ data: { title: "A", siteId: "umami-alpha", authMode: "API", costUsd: 3, kind: "SUPERVISEUR", startedAt: ilYaJours(2) } });
    await p.claudeRun.create({ data: { title: "B", siteId: alphaId, authMode: null, costUsd: 1, kind: "SEO_AUDIT", startedAt: ilYaJours(3) } });
    await p.claudeRun.create({ data: { title: "C", siteId: betaId, authMode: "SUBSCRIPTION", costUsd: 8, kind: "ISSUE", startedAt: ilYaJours(4) } });
    await p.claudeRun.create({ data: { title: "D", authMode: "API", costUsd: null, kind: "ISSUE" } });
    await p.claudeRun.create({ data: { title: "E", siteId: alphaId, authMode: "API", costUsd: 50, kind: "ISSUE", startedAt: ilYaJours(300) } });
  }, 120_000);
  afterAll(async () => {
    await base?.fermer();
  });

  describe("lire_depenses", () => {
    it("additionne IA, DataForSEO et Claude sur 30 jours (défaut)", async () => {
      const d = await donneesDe(lireDepenses, { siteId: null, jours: null }, base.contexte());
      expect(d).toMatchObject({
        periode: { jours: 30, au: "2026-12-12" },
        totalFactureUsd: 8.05, // IA 3,75 + DFS 0,3 + Claude API 4
        totalValoriseUsd: 16.05,
        ia: { totalUsd: 3.75, appels: 4, chatUsd: 0.75, parUsageUsd: { chat: 0.75, brief: 1, article: 2 } },
        dataForSeo: { disponible: true, totalUsd: 0.3, requetes: 2 },
        claude: { modeApiFactureUsd: 4, modeAbonnementValoriseUsd: 8, tronque: false, parGenreUsd: { SUPERVISEUR: 3, SEO_AUDIT: 1, ISSUE: 8 } },
      });
      expect((d.ia as { parModele: Array<{ modele: string }> }).parModele).toHaveLength(2);
      const jours = d.parJour as Array<{ jour: string; iaUsd: number }>;
      expect(jours.find((j) => j.jour === "2026-12-11")?.iaUsd).toBe(0.5);
      expect(d).not.toHaveProperty("parMois");
    });

    it("donne une série par mois sur une longue période", async () => {
      const d = await donneesDe(lireDepenses, { siteId: null, jours: 366 }, base.contexte());
      expect(d).toHaveProperty("parMois");
      expect(d).not.toHaveProperty("parJour");
      expect((d.ia as { totalUsd: number }).totalUsd).toBe(13.75);
      expect((d.claude as { modeApiFactureUsd: number }).modeApiFactureUsd).toBe(54);
    });

    it("limite à un site : IA et Claude du site, DataForSEO non ventilé", async () => {
      const d = await donneesDe(lireDepenses, { siteId: alphaId, jours: 30 }, base.contexte());
      expect(d).toMatchObject({
        portee: { siteId: alphaId, nom: "Alpha" },
        totalFactureUsd: 5.5, // IA 1,5 + Claude 4
        ia: { totalUsd: 1.5, parSite: [] },
        dataForSeo: { disponible: false },
        claude: { modeApiFactureUsd: 4, modeAbonnementValoriseUsd: 0 },
      });
    });

    it("respecte le site de la conversation", async () => {
      const d = await donneesDe(lireDepenses, { siteId: null, jours: 30 }, base.contexte({ siteId: betaId }));
      expect(d).toMatchObject({ portee: { siteId: betaId }, ia: { totalUsd: 0.25 }, dataForSeo: { disponible: false }, claude: { modeAbonnementValoriseUsd: 8, modeApiFactureUsd: 0 } });
    });

    it("répond à zéro quand il n'y a aucune dépense, refuse un site inconnu", async () => {
      const d = await donneesDe(lireDepenses, { siteId: vide, jours: 7 }, base.contexte());
      expect(d).toMatchObject({ totalFactureUsd: 0, ia: { totalUsd: 0, appels: 0, parModele: [] }, claude: { runsComptes: 0 } });
      expect((await echecDe(lireDepenses, { siteId: "nope", jours: null }, base.contexte())).code).toBe("INTROUVABLE");
    });

    it("rejette un schéma incomplet, une période hors bornes, et reste compact", async () => {
      await expect(appeler(lireDepenses, { siteId: null }, base.contexte())).rejects.toThrow();
      await expect(appeler(lireDepenses, { siteId: null, jours: 400 }, base.contexte())).rejects.toThrow();
      const r = await lancerComplet(lireDepenses, { siteId: null, jours: 62 }, base.contexte());
      expect(r.ok).toBe(true);
      expect(r.texteModele.length).toBeLessThan(12_000);
    });

    it("reste sous la limite avec de nombreux services, modèles et sites", async () => {
      for (let i = 0; i < 20; i++) {
        await dfs(1, `service_tres_long_numero_${i}_${"x".repeat(30)}`, 0.01);
        const site = await base.prisma.site.create({ data: { name: `S${i}`, domain: `s${i}.test`, scopeValue: `s${i}.test` } });
        await ia(1, `usage-${i}`, 0.01, site.id, `fournisseur/modele-${i}-${"m".repeat(30)}`);
      }
      const r = await lancerComplet(lireDepenses, { siteId: null, jours: 62 }, base.contexte());
      expect(r.ok).toBe(true);
      expect(r.texteModele.length).toBeLessThan(12_000);
    });
  });

  describe("lire_plafonds", () => {
    it("renvoie les valeurs par défaut quand rien n'est réglé", async () => {
      const d = await donneesDe(lirePlafonds, { siteId: null }, base.contexte());
      expect(d).toMatchObject({
        mois: "2026-12",
        iaMensuel: { plafondUsd: 30, source: "valeur par defaut du code" },
        chat: { plafondUsd: 10, source: "valeur par defaut du code" },
        dataForSeo: { plafondUsd: 50, plafondParDefautDuCodeUsd: 50, source: "valeur par defaut du code" },
        autopilote: { source: "valeurs par defaut du code", budgetClaudeModeApi: { plafondUsd: 150 }, budgetClaudeModeAbonnement: { plafondUsd: 300 }, limitesParSite: { prOuvertes: 5 } },
      });
      expect(d).not.toHaveProperty("siteVise");
    });

    // Les données du mois courant (décembre 2026) comprennent les lignes ajoutées par le test de volume ci-dessus.
    it("calcule consommé / plafond / reste avec des réglages enregistrés", async () => {
      await base.prisma.seoAiSettings.create({ data: { id: 1, monthlyCapUsd: 5, chatMonthlyCapUsd: 0.8 } });
      await base.prisma.autopilotPolicy.create({ data: { id: "default", monthlyBudgetUsd: 4, subscriptionMonthlyBudgetUsd: 20, authMode: "API", siteMonthlyBudgetUsd: 9 } });
      const d = await donneesDe(lirePlafonds, { siteId: null }, base.contexte());
      expect(d).toMatchObject({
        iaMensuel: { consommeUsd: 1.95, plafondUsd: 5, resteUsd: 3.05, niveau: "ok", source: "reglage enregistre" },
        chat: { consommeUsd: 0.75, plafondUsd: 0.8, resteUsd: 0.05, niveau: "alerte", source: "reglage enregistre" },
        dataForSeo: { consommeUsd: 0.5, plafondUsd: 50, resteSurPlafondUsd: 49.5 },
        autopilote: {
          source: "politique enregistree",
          modeAuthentification: "API",
          budgetClaudeModeApi: { consommeUsd: 4, plafondUsd: 4, resteUsd: 0, niveau: "atteint", runs: 2 },
          budgetClaudeModeAbonnement: { consommeUsd: 8, plafondUsd: 20, resteUsd: 12, niveau: "ok" },
          budgetParSiteUsd: 9,
        },
      });
    });

    it("lit le plafond DataForSEO réel du serveur (variable d'environnement), comme l'écran", async () => {
      const avant = process.env.DATAFORSEO_MONTHLY_CAP_USD;
      try {
        process.env.DATAFORSEO_MONTHLY_CAP_USD = "80";
        const d = await donneesDe(lirePlafonds, { siteId: null }, base.contexte());
        expect(d).toMatchObject({ dataForSeo: { plafondUsd: 80, resteSurPlafondUsd: 79.5, plafondParDefautDuCodeUsd: 50, source: "reglage du serveur" } });
        // Réglé explicitement à 50 : c'est bien le réglage du serveur, pas le défaut du code.
        process.env.DATAFORSEO_MONTHLY_CAP_USD = "50";
        const d50 = await donneesDe(lirePlafonds, { siteId: null }, base.contexte());
        expect(d50).toMatchObject({ dataForSeo: { plafondUsd: 50, source: "reglage du serveur" } });
        // Valeur invalide : repli sur le défaut du code.
        process.env.DATAFORSEO_MONTHLY_CAP_USD = "abc";
        const dInvalide = await donneesDe(lirePlafonds, { siteId: null }, base.contexte());
        expect(dInvalide).toMatchObject({ dataForSeo: { plafondUsd: 50, source: "valeur par defaut du code" } });
        delete process.env.DATAFORSEO_MONTHLY_CAP_USD;
        const d2 = await donneesDe(lirePlafonds, { siteId: null }, base.contexte());
        expect(d2).toMatchObject({ dataForSeo: { plafondUsd: 50, source: "valeur par defaut du code" } });
      } finally {
        if (avant === undefined) delete process.env.DATAFORSEO_MONTHLY_CAP_USD;
        else process.env.DATAFORSEO_MONTHLY_CAP_USD = avant;
      }
    });

    it("ajoute la partie site : budget, superviseur et PR ouvertes", async () => {
      await base.prisma.autopilotSitePolicy.create({ data: { siteId: alphaId, monthlyBudgetUsd: 6, maxOpenPrs: 2 } });
      await base.prisma.seoRecommendation.create({ data: { siteId: alphaId, source: "AUDIT", fingerprint: "f1", title: "Reco", kind: "CODE", status: "PR_OPEN" } });
      const d = await donneesDe(lirePlafonds, { siteId: alphaId }, base.contexte());
      expect(d).toMatchObject({
        siteVise: {
          site: { id: alphaId, nom: "Alpha" },
          budgetIaDuSite: { consommeUsd: 4, plafondUsd: 6, resteUsd: 2, source: "reglage du site" },
          superviseurCode: { budget: { plafondUsd: 15, source: "valeur par defaut du superviseur" }, prOuvertes: { occupees: 1, maximum: 5, reste: 4 } },
          autopilote: { prOuvertesMax: 2 },
        },
      });
    });

    it("utilise le site de la conversation, refuse un site inconnu", async () => {
      const d = await donneesDe(lirePlafonds, { siteId: null }, base.contexte({ siteId: betaId }));
      expect(d).toMatchObject({ siteVise: { site: { id: betaId }, budgetIaDuSite: { consommeUsd: 8 } } });
      expect((await echecDe(lirePlafonds, { siteId: "nope" }, base.contexte())).code).toBe("INTROUVABLE");
      await expect(appeler(lirePlafonds, {}, base.contexte())).rejects.toThrow();
    });

    it("reste sous la limite de taille", async () => {
      const r = await lancerComplet(lirePlafonds, { siteId: alphaId }, base.contexte());
      expect(r.ok).toBe(true);
      expect(r.texteModele.length).toBeLessThan(12_000);
    });
  });

  describe("non-fuite entre sites (plafonds)", () => {
    it("en conversation de site, les totaux consommés tous sites sont masqués ; plafonds et niveaux restent", async () => {
      const d = await donneesDe<Record<string, Record<string, unknown>>>(lirePlafonds, { siteId: null }, base.contexte({ siteId: alphaId }));
      expect(d.iaMensuel).toMatchObject({ consommeUsd: null, resteUsd: null, plafondUsd: 5 });
      expect(d.iaMensuel.niveau).toBeDefined();
      expect(d.chat).toMatchObject({ consommeUsd: null, resteUsd: null, appels: null });
      expect(d.dataForSeo).toMatchObject({ consommeUsd: null, requetes: null, resteSurPlafondUsd: null });
      expect(d.autopilote.budgetClaudeModeApi).toMatchObject({ consommeUsd: null, resteUsd: null, runs: null });
      const general = await donneesDe<Record<string, Record<string, unknown>>>(lirePlafonds, { siteId: null }, base.contexte({ siteId: null }));
      expect(general.iaMensuel.consommeUsd).toBe(1.95);
    });

    it("lire_depenses en conversation de site ne liste aucun autre site ni total DataForSEO", async () => {
      const r = await lancerComplet(lireDepenses, { siteId: null, jours: 30 }, base.contexte({ siteId: alphaId }));
      expect(r.ok).toBe(true);
      expect(r.texteModele).not.toContain(betaId);
      const d = await donneesDe<{ ia: { parSite: unknown[] }; dataForSeo: { disponible: boolean } }>(lireDepenses, { siteId: null, jours: 30 }, base.contexte({ siteId: alphaId }));
      expect(d.ia.parSite).toEqual([]);
      expect(d.dataForSeo.disponible).toBe(false);
    });
  });
});
