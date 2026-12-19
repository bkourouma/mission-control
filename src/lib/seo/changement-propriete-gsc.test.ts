import { describe, expect, it } from "vitest";
import { changerProprieteSearchConsole, hoteDeProprieteGsc, type ChangementProprieteDb, type ChangementProprieteDeps } from "./changement-propriete-gsc";

/** Faux minimal : un site, son journal de collectes, et le compte des lignes encore sous l'ancien préfixe. */
interface Etat {
  site: { id: string; name: string; domain: string; gscProperty: string | null; gscFormerProperty: string | null; gscCatchupFrom: string | null; archivedAt: Date | null } | null;
  runs: { source: string; attempts: number; status: string; startedAt: Date; heartbeatAt: Date | null }[];
  lisibles: string[] | null;
  lignesAnciennes: number;
  /** Lignes de l'agrégat par page encore sous l'ancien préfixe. */
  agregatsAnciens: number;
  /** Fait échouer le recalcul des agrégats (processus tué, base verrouillée). */
  agregatsEnPanne?: boolean;
  reecritures: [string, string][];
  agregats: number;
  /** Simule un changement fait par l'écran entre la lecture et l'écriture. */
  changeAvantEcriture?: string;
}

const ANCIENNE = "https://ancien.exemple/";
const NOUVELLE = "https://nouveau.exemple/";
const MAINTENANT = new Date("2026-12-19T10:00:00Z");

function etat(over: Partial<Etat> = {}): Etat {
  return {
    site: { id: "s1", name: "Site", domain: "nouveau.exemple", gscProperty: ANCIENNE, gscFormerProperty: null, gscCatchupFrom: null, archivedAt: null },
    runs: [],
    lisibles: [ANCIENNE, NOUVELLE],
    lignesAnciennes: 1200,
    agregatsAnciens: 80,
    reecritures: [],
    agregats: 0,
    ...over,
  };
}

function deps(e: Etat): ChangementProprieteDeps {
  const db = {
    site: {
      findUnique: async () => (e.site ? { ...e.site } : null),
      updateMany: async ({ where, data }: { where: { gscProperty: string | null }; data: { gscProperty?: string; gscFormerProperty?: string; gscCatchupFrom?: string } }) => {
        if (e.changeAvantEcriture && e.site) e.site.gscProperty = e.changeAvantEcriture;
        if (!e.site || e.site.gscProperty !== where.gscProperty) return { count: 0 };
        Object.assign(e.site, data);
        return { count: 1 };
      },
    },
    seoSyncRun: {
      count: async ({ where }: { where: { attempts: number } }) => e.runs.filter((r) => r.source === "GSC" && r.attempts === where.attempts).length,
      findMany: async () => e.runs.filter((r) => r.source === "GSC" && r.attempts > 0 && ["RUNNING", "RETRYING"].includes(r.status)),
    },
  } as unknown as ChangementProprieteDb;
  return {
    db,
    proprietesLisibles: async () => e.lisibles,
    compterPages: async () => e.lignesAnciennes,
    compterPagesAgregees: async () => e.agregatsAnciens,
    reecrirePages: async (_siteId, ancien, nouveau) => {
      e.reecritures.push([ancien, nouveau]);
      const n = e.lignesAnciennes;
      e.lignesAnciennes = 0;
      return n;
    },
    reconstruireAgregats: async () => {
      if (e.agregatsEnPanne) throw new Error("base verrouillée");
      e.agregats++;
      e.agregatsAnciens = 0;
    },
    maintenant: () => MAINTENANT,
  };
}

const lancer = (e: Etat, over: { ancienne?: string; nouvelle?: string; depuis?: string; seche?: boolean } = {}) =>
  changerProprieteSearchConsole({ deps: deps(e), siteId: "s1", ancienne: over.ancienne ?? ANCIENNE, nouvelle: over.nouvelle ?? NOUVELLE, depuis: over.depuis, seche: over.seche ?? false });

describe("hôte d'une propriété Search Console", () => {
  it("lit les deux formes et retire le « www. »", () => {
    expect(hoteDeProprieteGsc("https://www.Exemple.com/")).toBe("exemple.com");
    expect(hoteDeProprieteGsc("sc-domain:exemple.com")).toBe("exemple.com");
    expect(hoteDeProprieteGsc("exemple.com")).toBeNull();
    expect(hoteDeProprieteGsc("sc-domain:")).toBeNull();
  });
});

describe("simulation", () => {
  it("annonce le changement de propriété et la réécriture des pages, sans rien écrire", async () => {
    const e = etat();
    const bilan = await lancer(e, { seche: true });
    expect(bilan.refus).toEqual([]);
    expect(bilan.ecrit).toBe(false);
    expect(bilan.operations.map((o) => [o.cible, o.lignes])).toEqual([
      ["Site", 1],
      ["Lignes Search Console", 1200],
      ["Agrégats Search Console", 1],
    ]);
    expect(e.site).toMatchObject({ gscProperty: ANCIENNE, gscFormerProperty: null });
    expect(e.reecritures).toEqual([]);
    expect(e.agregats).toBe(0);
  });
});

describe("écriture", () => {
  it("pose la nouvelle propriété, garde l'ancienne en complément, ramène les pages et recalcule les agrégats", async () => {
    const e = etat();
    const bilan = await lancer(e);
    expect(bilan.refus).toEqual([]);
    expect(bilan.ecrit).toBe(true);
    expect(e.site).toMatchObject({ gscProperty: NOUVELLE, gscFormerProperty: ANCIENNE });
    expect(e.reecritures).toEqual([["https://ancien.exemple/", "https://nouveau.exemple/"]]);
    expect(e.agregats).toBe(1);
    expect(bilan.operations.find((o) => o.cible === "Lignes Search Console")?.lignes).toBe(1200);
  });

  it("accepte une nouvelle propriété de domaine : les pages vont sous le domaine du site", async () => {
    const e = etat({ lisibles: [ANCIENNE, "sc-domain:nouveau.exemple"] });
    const bilan = await lancer(e, { nouvelle: "sc-domain:nouveau.exemple" });
    expect(bilan.refus).toEqual([]);
    expect(e.site).toMatchObject({ gscProperty: "sc-domain:nouveau.exemple", gscFormerProperty: ANCIENNE });
    expect(e.reecritures).toEqual([["https://ancien.exemple/", "https://nouveau.exemple/"]]);
  });

  it("ne touche à aucune ligne quand le site n'a pas d'historique, mais change la propriété", async () => {
    const e = etat({ lignesAnciennes: 0, agregatsAnciens: 0 });
    const bilan = await lancer(e);
    expect(bilan.ecrit).toBe(true);
    expect(e.site?.gscProperty).toBe(NOUVELLE);
    expect(e.reecritures).toEqual([]);
    expect(e.agregats).toBe(0);
  });

  it("relancée, ne refait rien", async () => {
    const e = etat();
    await lancer(e);
    const bilan = await lancer(e);
    expect(bilan.refus).toEqual([]);
    expect(bilan.ecrit).toBe(false);
    expect(bilan.operations).toEqual([]);
    expect(e.reecritures).toHaveLength(1);
    expect(e.agregats).toBe(1);
  });

  it("termine une réécriture restée en chemin sans retoucher le site", async () => {
    const e = etat({ lignesAnciennes: 300, agregatsAnciens: 20 });
    e.site!.gscProperty = NOUVELLE;
    e.site!.gscFormerProperty = ANCIENNE;
    const bilan = await lancer(e);
    expect(bilan.refus).toEqual([]);
    expect(bilan.ecrit).toBe(true);
    expect(bilan.operations.map((o) => o.cible)).toEqual(["Lignes Search Console", "Agrégats Search Console"]);
    expect(e.reecritures).toHaveLength(1);
  });

  it("arrêté après la réécriture des pages et avant le recalcul des agrégats : relancé, il refait les agrégats", async () => {
    const e = etat({ agregatsEnPanne: true });
    await expect(lancer(e)).rejects.toThrow("base verrouillée");
    // Les pages sont réécrites, les agrégats portent encore l'ancienne adresse.
    expect(e).toMatchObject({ lignesAnciennes: 0, agregatsAnciens: 80, agregats: 0 });

    e.agregatsEnPanne = false;
    const simulation = await lancer(e, { seche: true });
    expect(simulation.operations.map((o) => [o.cible, o.lignes])).toEqual([["Agrégats Search Console", 80]]);
    expect(e.agregats).toBe(0);

    const bilan = await lancer(e);
    expect(bilan).toMatchObject({ refus: [], ecrit: true });
    expect(e).toMatchObject({ agregats: 1, agregatsAnciens: 0 });
    expect(e.reecritures).toHaveLength(1); // les pages ne sont pas réécrites une seconde fois
    expect(await lancer(e)).toMatchObject({ refus: [], ecrit: false, operations: [] });
  });

  it("prévient, pour une nouvelle propriété de domaine, qu'un site servi sous « www. » aurait deux adresses par page", async () => {
    const e = etat({ lisibles: [ANCIENNE, "sc-domain:nouveau.exemple"] });
    expect((await lancer(e, { nouvelle: "sc-domain:nouveau.exemple", seche: true })).avertissements.join(" ")).toContain("https://www.nouveau.exemple/");
    expect((await lancer(etat(), { seche: true })).avertissements.join(" ")).not.toContain("www.");
  });

  it("signale sans refuser une ancienne propriété que le compte de service ne lit plus", async () => {
    const e = etat({ lisibles: [NOUVELLE] });
    const bilan = await lancer(e);
    expect(bilan.refus).toEqual([]);
    expect(bilan.ecrit).toBe(true);
    expect(bilan.avertissements.join(" ")).toContain("ne peut plus lire l'ancienne propriété");
  });
});

describe("relecture depuis le jour de mise en ligne du nouveau domaine", () => {
  it("est demandée en même temps que le changement de propriété", async () => {
    const e = etat();
    const bilan = await lancer(e, { depuis: "2026-12-18" });
    expect(bilan.refus).toEqual([]);
    expect(bilan.operations.map((o) => o.cible)).toEqual(["Site", "Relecture", "Lignes Search Console", "Agrégats Search Console"]);
    expect(e.site).toMatchObject({ gscProperty: NOUVELLE, gscFormerProperty: ANCIENNE, gscCatchupFrom: "2026-12-18" });
    expect(bilan.avertissements.join(" ")).not.toContain("Sans --depuis");
  });

  it("sans elle, le script prévient que seuls les quatre derniers jours sont relus", async () => {
    const e = etat();
    const bilan = await lancer(e);
    expect(bilan.avertissements.join(" ")).toContain("Sans --depuis");
    expect(e.site?.gscCatchupFrom).toBeNull();
  });

  it("peut être demandée après coup, sans retoucher la propriété ni les pages", async () => {
    const e = etat();
    await lancer(e);
    const bilan = await lancer(e, { depuis: "2026-12-18" });
    expect(bilan.refus).toEqual([]);
    expect(bilan.ecrit).toBe(true);
    expect(bilan.operations.map((o) => o.cible)).toEqual(["Relecture"]);
    expect(e.site).toMatchObject({ gscProperty: NOUVELLE, gscFormerProperty: ANCIENNE, gscCatchupFrom: "2026-12-18" });
    expect(e.reecritures).toHaveLength(1);
  });

  it("déjà en attente pour ce jour : rien à refaire", async () => {
    const e = etat();
    await lancer(e, { depuis: "2026-12-18" });
    const bilan = await lancer(e, { depuis: "2026-12-18" });
    expect(bilan).toMatchObject({ refus: [], ecrit: false, operations: [] });
  });

  it("simulée, n'écrit rien", async () => {
    const e = etat();
    const bilan = await lancer(e, { depuis: "2026-12-18", seche: true });
    expect(bilan.operations.map((o) => o.cible)).toContain("Relecture");
    expect(e.site).toMatchObject({ gscProperty: ANCIENNE, gscCatchupFrom: null });
  });

  it("prévient quand le jour demandé remonte à plus de trente jours", async () => {
    const bilan = await lancer(etat(), { depuis: "2026-10-01" });
    expect(bilan.refus).toEqual([]);
    expect(bilan.avertissements.join(" ")).toContain("plus de trente jours");
  });

  it("refuse une date illisible ou future, sans rien écrire", async () => {
    for (const [depuis, extrait] of [
      ["18/12/2026", "AAAA-MM-JJ"],
      ["2026-13-40", "AAAA-MM-JJ"],
      ["2027-01-01", "dans le futur"],
    ] as const) {
      const e = etat();
      const bilan = await lancer(e, { depuis });
      expect(bilan.refus.join(" ")).toContain(extrait);
      expect(e.site).toMatchObject({ gscProperty: ANCIENNE, gscFormerProperty: null, gscCatchupFrom: null });
      expect(e.reecritures).toEqual([]);
    }
  });
});

describe("refus : rien n'est écrit", () => {
  const refuse = async (e: Etat, over: Parameters<typeof lancer>[1], extrait: string) => {
    const avant = JSON.stringify(e.site);
    const bilan = await lancer(e, over);
    expect(bilan.refus.join(" ")).toContain(extrait);
    expect(bilan.ecrit).toBe(false);
    expect(JSON.stringify(e.site)).toBe(avant);
    expect(e.reecritures).toEqual([]);
    expect(e.agregats).toBe(0);
  };

  it("site inconnu ou archivé", async () => {
    await refuse(etat({ site: null }), {}, "Aucun site");
    const e = etat();
    e.site!.archivedAt = new Date("2026-01-01");
    await refuse(e, {}, "archivé");
  });

  it("propriété actuelle différente de celle annoncée", async () => {
    const e = etat();
    e.site!.gscProperty = "https://autre.exemple/";
    await refuse(e, {}, "vérifiez --de");
  });

  it("nouvelle propriété qui n'est pas celle du domaine du site : le domaine se change d'abord", async () => {
    const e = etat();
    e.site!.domain = "ancien.exemple";
    await refuse(e, {}, "changer-domaine-site.ts");
    await refuse(etat(), { nouvelle: "nouveau.exemple" }, "n'est pas une propriété Search Console");
    await refuse(etat(), { nouvelle: "sc-domain:autre.exemple" }, "n'est pas celle du domaine du site");
  });

  it("ancienne propriété de domaine : ses pages ne peuvent pas être ramenées", async () => {
    const e = etat();
    e.site!.gscProperty = "sc-domain:ancien.exemple";
    await refuse(e, { ancienne: "sc-domain:ancien.exemple" }, "préfixe d'URL");
  });

  it("même hôte des deux côtés : ce n'est pas un changement de domaine", async () => {
    const e = etat();
    e.site!.gscProperty = "https://www.nouveau.exemple/";
    await refuse(e, { ancienne: "https://www.nouveau.exemple/" }, "même hôte");
  });

  it("le compte de service ne lit pas la nouvelle propriété, ou Search Console n'est pas configuré", async () => {
    await refuse(etat({ lisibles: [ANCIENNE] }), {}, "ne peut pas lire");
    await refuse(etat({ lisibles: null }), {}, "GSC_CREDENTIALS");
  });

  it("données en cours d'effacement, ou collecte en cours", async () => {
    const marqueur = { source: "GSC", attempts: 0, status: "RUNNING", startedAt: MAINTENANT, heartbeatAt: MAINTENANT };
    await refuse(etat({ runs: [marqueur] }), {}, "en cours d'effacement");
    const vivante = { source: "GSC", attempts: 1, status: "RUNNING", startedAt: new Date(MAINTENANT.getTime() - 60_000), heartbeatAt: null };
    await refuse(etat({ runs: [vivante] }), {}, "collecte Search Console de ce site est en cours");
  });

  it("une collecte abandonnée depuis plus de trente minutes ne bloque pas", async () => {
    const morte = { source: "GSC", attempts: 1, status: "RUNNING", startedAt: new Date(MAINTENANT.getTime() - 3 * 3_600_000), heartbeatAt: null };
    const bilan = await lancer(etat({ runs: [morte] }));
    expect(bilan.refus).toEqual([]);
    expect(bilan.ecrit).toBe(true);
  });

  it("propriété changée par l'écran entre la lecture et l'écriture", async () => {
    const e = etat({ changeAvantEcriture: "https://autre.exemple/" });
    const bilan = await lancer(e);
    expect(bilan.refus.join(" ")).toContain("a changé pendant l'opération");
    expect(bilan.ecrit).toBe(false);
    expect(bilan.operations).toEqual([]);
    expect(e.site?.gscFormerProperty).toBeNull();
    expect(e.reecritures).toEqual([]);
  });

  it("une seule ancienne propriété est prise en charge", async () => {
    const e = etat();
    e.site!.gscFormerProperty = "https://encore-plus-ancien.exemple/";
    await refuse(e, {}, "une seule est prise en charge");
  });
});
