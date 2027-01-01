import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lireAlertesSeo, lireAlertesSysteme } from "./alertes";
import { appeler, creerBaseTest, donneesDe, ilYaJours, lancerComplet, MAINTENANT, type BaseTest } from "./test-utils";

const SECRET_WHATSAPP = "MESSAGE-WHATSAPP-CONFIDENTIEL-+22501510136";
const SECRET_ERREUR = "jeton-fournisseur-sk-test-123456";

describe("outils alertes (base réelle)", () => {
  let base: BaseTest;
  let alphaId = "";
  let betaId = "";

  beforeAll(async () => {
    base = await creerBaseTest("alertes");
    const p = base.prisma;
    alphaId = (await p.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test" } })).id;
    betaId = (await p.site.create({ data: { name: "Beta", domain: "beta.test", scopeValue: "beta.test" } })).id;

    await p.seoAlert.createMany({
      data: [
        { siteId: alphaId, kind: "page_error", dedupKey: "a1", subject: "/", title: "Page en erreur 503", severity: "critical", status: "OPEN", lastSeenAt: ilYaJours(1) },
        { siteId: alphaId, kind: "traffic_drop", dedupKey: "a2", subject: "site", title: "Baisse de trafic", severity: "warning", status: "OPEN", lastSeenAt: ilYaJours(2) },
        { siteId: alphaId, kind: "position_drop", dedupKey: "a3", subject: "mot", title: "Chute", severity: "warning", status: "SEEN", lastSeenAt: ilYaJours(3) },
        { siteId: alphaId, kind: "page_error", dedupKey: "a4", subject: "/vieux", title: "Ancienne", severity: "critical", status: "RESOLVED", lastSeenAt: ilYaJours(100), resolvedAt: ilYaJours(99) },
        { siteId: betaId, kind: "page_error", dedupKey: "b1", subject: "/", title: "Alerte de Beta", severity: "info", status: "OPEN", lastSeenAt: ilYaJours(1) },
      ],
    });
    await p.seoAlertRule.createMany({
      data: [
        { siteId: alphaId, name: "R1", target: "keyword", condition: "drop", threshold: 3, enabled: true },
        { siteId: alphaId, name: "R2", target: "tag", condition: "gain", threshold: 3, enabled: false },
        { siteId: betaId, name: "R3", target: "keyword", condition: "drop", threshold: 3, enabled: true },
      ],
    });
    await p.alertLog.createMany({
      data: [
        { dedupKey: "l1", kind: "email", text: SECRET_WHATSAPP, status: "SENT", createdAt: ilYaJours(1) },
        { dedupKey: "l2", kind: "vps-offline", text: SECRET_WHATSAPP, status: "FAILED", attempts: 3, error: SECRET_ERREUR, createdAt: ilYaJours(2) },
        { dedupKey: "l3", kind: "digest", text: "ancien", status: "SENT", createdAt: ilYaJours(40) },
      ],
    });
    await p.systemHeartbeat.createMany({
      data: [
        { source: "openclaw", status: "ONLINE", cpuPercent: 12.5, receivedAt: new Date(MAINTENANT.getTime() - 60_000) },
        { source: "openclaw", status: "BUSY", receivedAt: ilYaJours(1) },
        { source: "autre", status: "ONLINE", receivedAt: new Date(MAINTENANT.getTime() - 3_600_000), message: "ok" },
      ],
    });
  }, 120_000);
  afterAll(async () => {
    await base?.fermer();
  });

  describe("dernière constatation d'une alerte résolue rafraîchie après coup", () => {
    it("date de la résolution, comme à l'écran, y compris pour le filtre « jours »", async () => {
      const site = (await base.prisma.site.create({ data: { name: "Gamma", domain: "gamma.test", scopeValue: "gamma.test" } })).id;
      await base.prisma.seoAlert.create({ data: { siteId: site, kind: "page_error", dedupKey: "g1", subject: "/", title: "Ancienne panne", severity: "critical", status: "RESOLVED", lastSeenAt: ilYaJours(1), resolvedAt: ilYaJours(60) } });
      const lire = (jours: number | null) => donneesDe(lireAlertesSeo, { siteId: site, statut: "TOUTES", gravite: null, jours, limite: null }, base.contexte());
      expect(await lire(30)).toMatchObject({ total: 0 });
      expect(JSON.stringify(await lire(null))).toContain(`"dernierConstat":"${ilYaJours(60).toISOString().slice(0, 10)}`);
      await base.prisma.seoAlert.deleteMany({ where: { siteId: site } });
    });
  });

  it("premier constat : la date d'origine, la même que la carte, même après un nouveau message", async () => {
    const site = (await base.prisma.site.create({ data: { name: "Delta", domain: "delta.test", scopeValue: "delta.test" } })).id;
    const origine = ilYaJours(20);
    await base.prisma.seoAlert.create({
      data: { siteId: site, kind: "position_drop", dedupKey: "d1", subject: "mot", title: "Chute", severity: "critical", status: "OPEN", firstSeenAt: ilYaJours(2), lastSeenAt: ilYaJours(1), detail: JSON.stringify({ appearedAt: origine.toISOString() }) },
    });
    const d = await donneesDe(lireAlertesSeo, { siteId: site, statut: null, gravite: null, jours: null, limite: null }, base.contexte());
    const { listAlerts } = await import("@/lib/seo/alerts/queries");
    const { parseAlertListQuery } = await import("@/lib/seo/alerts/list-query");
    const carte = (await listAlerts(site, parseAlertListQuery(new URLSearchParams()))).alerts[0]!.firstSeenAt;
    expect(carte).toBe(origine.toISOString());
    expect(new Date((d.alertes as Array<{ premierConstat: string }>)[0]!.premierConstat).toISOString().slice(0, 16)).toBe(carte.slice(0, 16));
    await base.prisma.seoAlert.deleteMany({ where: { siteId: site } });
  });

  describe("lire_alertes_seo", () => {
    const entrees = (surcharge: Record<string, unknown> = {}) => ({ siteId: null, statut: null, gravite: null, jours: null, limite: null, ...surcharge });

    it("liste les alertes ouvertes de tous les sites par défaut", async () => {
      const d = await donneesDe(lireAlertesSeo, entrees(), base.contexte());
      expect(d).toMatchObject({
        total: 3,
        affiches: 3,
        tronque: false,
        parGravite: { critical: 1, warning: 1, info: 1 },
        reglesPersonnaliseesActives: 2,
      });
      const alertes = d.alertes as Array<{ id: string; siteId: string; statut: string }>;
      expect(alertes.every((a) => a.statut === "OPEN")).toBe(true);
      expect(d.sites).toEqual({ [alphaId]: "Alpha", [betaId]: "Beta" });
    });

    it("filtre par site, statut, gravité et période", async () => {
      expect(await donneesDe(lireAlertesSeo, entrees({ siteId: alphaId, statut: "TOUTES" }), base.contexte())).toMatchObject({ total: 4, reglesPersonnaliseesActives: 1 });
      expect(await donneesDe(lireAlertesSeo, entrees({ siteId: alphaId, statut: "TOUTES", jours: 30 }), base.contexte())).toMatchObject({ total: 3 });
      expect(await donneesDe(lireAlertesSeo, entrees({ statut: "RESOLVED" }), base.contexte())).toMatchObject({ total: 1 });
      expect(await donneesDe(lireAlertesSeo, entrees({ gravite: "critical" }), base.contexte())).toMatchObject({ total: 1, parType: { page_error: 1 } });
    });

    it("renvoie règles (avec identifiants) et réglages quand un seul site est visé", async () => {
      const d = await donneesDe(lireAlertesSeo, entrees({ siteId: alphaId }), base.contexte());
      const regles = d.regles as Array<{ id: string; nom: string; cible: string; condition: string; seuil: number; actif: boolean }>;
      expect(regles.map((r) => r.nom)).toEqual(["R1", "R2"]);
      const ligne = await base.prisma.seoAlertRule.findFirstOrThrow({ where: { siteId: alphaId, name: "R1" } });
      expect(regles[0]).toMatchObject({ id: ligne.id, cible: "keyword", condition: "drop", seuil: 3, actif: true });
      expect(d.reglages).toMatchObject({ enabled: true, positionDropPlaces: 5, priorityTag: "prioritaire", cannibalisation: true, cannibalisationPlaces: 10 });
      expect(JSON.stringify(d.reglages)).not.toContain("emailTo");
      const toutes = await donneesDe(lireAlertesSeo, entrees(), base.contexte());
      expect(toutes.regles).toBeUndefined();
      expect(toutes.reglages).toBeUndefined();
    });

    it("renvoie une réponse vide réussie quand rien ne correspond", async () => {
      const d = await donneesDe(lireAlertesSeo, entrees({ statut: "SEEN", gravite: "info" }), base.contexte());
      expect(d).toMatchObject({ total: 0, affiches: 0, tronque: false, alertes: [], parGravite: {} });
    });

    it("borne la liste et garde le vrai total", async () => {
      const d = await donneesDe(lireAlertesSeo, entrees({ statut: "TOUTES", limite: 2 }), base.contexte());
      expect(d).toMatchObject({ total: 5, affiches: 2, tronque: true });
    });

    it("respecte le site de la conversation", async () => {
      const d = await donneesDe(lireAlertesSeo, entrees(), base.contexte({ siteId: betaId }));
      expect(d).toMatchObject({ total: 1, reglesPersonnaliseesActives: 1 });
      expect(JSON.stringify(d)).not.toContain("Page en erreur 503");
    });

    it("rejette un schéma incomplet", async () => {
      await expect(appeler(lireAlertesSeo, { siteId: null }, base.contexte())).rejects.toThrow();
    });

    it("reste sous la limite de taille avec beaucoup d'alertes longues", async () => {
      const lot = Array.from({ length: 80 }, (_, i) => ({
        siteId: alphaId,
        kind: "custom",
        dedupKey: `gros-${i}`,
        subject: "s".repeat(500),
        title: "t".repeat(2000),
        severity: "info",
        status: "SEEN",
      }));
      await base.prisma.seoAlert.createMany({ data: lot });
      const r = await lancerComplet(lireAlertesSeo, entrees({ statut: "SEEN", limite: 25 }), base.contexte());
      expect(r.ok).toBe(true);
      expect(r.texteModele.length).toBeLessThan(12_000);
      await base.prisma.seoAlert.deleteMany({ where: { dedupKey: { startsWith: "gros-" } } });
    });
  });

  describe("lire_alertes_systeme", () => {
    const entrees = (surcharge: Record<string, unknown> = {}) => ({ jours: null, statut: null, limite: null, ...surcharge });

    it("liste les alertes récentes sans jamais renvoyer leur texte ni leur erreur", async () => {
      const r = await lancerComplet(lireAlertesSysteme, entrees(), base.contexte());
      expect(r.ok).toBe(true);
      expect(r.texteModele).not.toContain(SECRET_WHATSAPP);
      expect(r.texteModele).not.toContain(SECRET_ERREUR);
      expect(r.texteModele).not.toContain("22501510136");
      const d = await donneesDe(lireAlertesSysteme, entrees(), base.contexte());
      expect(d).toMatchObject({ total: 2, echecsEnvoi: 1, periode: { jours: 7 } });
      expect(JSON.stringify(d)).not.toContain(SECRET_WHATSAPP);
    });

    it("filtre par statut et par période", async () => {
      expect(await donneesDe(lireAlertesSysteme, entrees({ statut: "FAILED" }), base.contexte())).toMatchObject({ total: 1 });
      expect(await donneesDe(lireAlertesSysteme, entrees({ jours: 90 }), base.contexte())).toMatchObject({ total: 3 });
      expect(await donneesDe(lireAlertesSysteme, entrees({ jours: 90, limite: 1 }), base.contexte())).toMatchObject({ total: 3, affiches: 1, tronque: true });
    });

    it("donne le battement du worker par source, avec l'état et le retard", async () => {
      const d = await donneesDe(lireAlertesSysteme, entrees(), base.contexte());
      const sources = (d.worker as { sources: Array<{ source: string; etat: string; retardSecondes: number; cpuPourcent: number | null }> }).sources;
      const openclaw = sources.find((s) => s.source === "openclaw");
      const autre = sources.find((s) => s.source === "autre");
      expect(openclaw).toMatchObject({ etat: "ONLINE", retardSecondes: 60, cpuPourcent: 12.5 });
      expect(autre).toMatchObject({ etat: "OFFLINE", retardSecondes: 3600 });
    });

    it("le message libre du battement ne sort qu'en conversation générale (il peut citer un autre site)", async () => {
      await base.prisma.systemHeartbeat.create({ data: { source: "tiers", status: "ERROR", message: "échec sur beta.test « Titre de Beta »", receivedAt: new Date(MAINTENANT.getTime() - 30_000) } });
      const general = await lancerComplet(lireAlertesSysteme, entrees(), base.contexte({ siteId: null }));
      expect(general.texteModele).toContain("beta.test");
      const siteA = await lancerComplet(lireAlertesSysteme, entrees(), base.contexte({ siteId: alphaId }));
      expect(siteA.ok).toBe(true);
      expect(siteA.texteModele).not.toContain("beta.test");
      expect(siteA.texteModele).not.toContain("Titre de Beta");
      // La source (nom d'infrastructure ou d'un autre site) est remplacée par un libellé neutre en conversation de site.
      expect(siteA.texteModele).not.toContain("tiers");
      expect(siteA.texteModele).not.toContain("openclaw");
      expect(siteA.texteModele).toContain("serveur de travail 1");
      expect(general.texteModele).toContain("tiers");
    });

    it("répond sans erreur quand il n'y a ni alerte ni battement", async () => {
      await base.prisma.alertLog.deleteMany({});
      await base.prisma.systemHeartbeat.deleteMany({});
      const d = await donneesDe(lireAlertesSysteme, entrees(), base.contexte());
      expect(d).toMatchObject({ total: 0, alertes: [], worker: { aucunBattement: true, sources: [] } });
    });
  });
});
