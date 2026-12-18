import { describe, expect, it } from "vitest";
import { adresseSurNouveauDomaine, changerDomaineSite, pagesClesSurNouveauDomaine, type ChangementDomaineDb } from "@/lib/seo/changement-domaine";

const ANCIEN = "cliniquepro-web.allianceconsultants.net";
const NOUVEAU = "cliniquepro.cloud";

interface Etat {
  sites: { id: string; name: string; domain: string; scope: string; scopeValue: string; gscProperty: string | null; umamiWebsiteId: string | null; archivedAt: Date | null }[];
  sources: { id: string; siteId: string; domain: string; enabled: boolean }[];
  motsCles: { id: string; siteId: string; seoSiteId: string | null; siteDomain: string; page: string | null }[];
  politiques: { siteId: string; keyPages: string | null }[];
  autopilotes: { siteId: string; siteDomain: string }[];
  surveillees: { id: string; siteId: string; url: string }[];
  transactions: number;
}

function etatClinique(): Etat {
  return {
    sites: [
      { id: "site-clinique", name: "CliniquePro", domain: ANCIEN, scope: "DOMAIN", scopeValue: ANCIEN, gscProperty: `https://${ANCIEN}/`, umamiWebsiteId: "umami-clinique", archivedAt: null },
      { id: "site-immo", name: "ImmoTopia", domain: "immotopia.cloud", scope: "DOMAIN", scopeValue: "immotopia.cloud", gscProperty: null, umamiWebsiteId: null, archivedAt: null },
    ],
    sources: [{ id: "site-form-clinique-v1", siteId: "site-clinique", domain: ANCIEN, enabled: true }],
    motsCles: [
      { id: "k1", siteId: "umami-clinique", seoSiteId: "site-clinique", siteDomain: ANCIEN, page: `https://${ANCIEN}/tarifs` },
      { id: "k2", siteId: "umami-clinique", seoSiteId: "site-clinique", siteDomain: ANCIEN, page: "/fonctionnalites" },
      { id: "k3", siteId: "umami-clinique", seoSiteId: null, siteDomain: ANCIEN, page: null },
      { id: "k-immo", siteId: "site-immo", seoSiteId: "site-immo", siteDomain: "immotopia.cloud", page: "https://immotopia.cloud/tarifs" },
    ],
    politiques: [{ siteId: "site-clinique", keyPages: JSON.stringify(["/", `https://www.${ANCIEN}/tarifs`, "/contact"]) }],
    autopilotes: [{ siteId: "umami-clinique", siteDomain: ANCIEN }],
    surveillees: [
      { id: "w1", siteId: "site-clinique", url: `https://${ANCIEN}/` },
      { id: "w2", siteId: "site-clinique", url: `https://${ANCIEN}/tarifs` },
      { id: "w3", siteId: "site-clinique", url: `https://${NOUVEAU}/tarifs` },
      { id: "w-immo", siteId: "site-immo", url: "https://immotopia.cloud/" },
    ],
    transactions: 0,
  };
}

type Where = Record<string, unknown>;

/** Base en mémoire : seules les requêtes émises par changerDomaineSite sont reconnues. */
function fausseBase(etat: Etat): ChangementDomaineDb {
  const db = {
    site: {
      findUnique: async ({ where }: { where: { id: string } }) => etat.sites.find((s) => s.id === where.id) ?? null,
      findFirst: async ({ where }: { where: { domain: string; id: { not: string } } }) => etat.sites.find((s) => s.domain === where.domain && s.id !== where.id.not && s.archivedAt === null) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Where }) => Object.assign(etat.sites.find((s) => s.id === where.id)!, data),
    },
    siteFormSource: {
      findUnique: async ({ where }: { where: { siteId: string } }) => etat.sources.find((s) => s.siteId === where.siteId) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Where }) => Object.assign(etat.sources.find((s) => s.id === where.id)!, data),
    },
    seoKeyword: {
      findMany: async ({ where }: { where: { OR: [{ seoSiteId: string }, { siteId: { in: string[] } }] } }) =>
        etat.motsCles.filter((m) => m.seoSiteId === where.OR[0].seoSiteId || where.OR[1].siteId.in.includes(m.siteId)),
      updateMany: async ({ where, data }: { where: { id: { in: string[] } }; data: Where }) => {
        for (const m of etat.motsCles) if (where.id.in.includes(m.id)) Object.assign(m, data);
      },
      update: async ({ where, data }: { where: { id: string }; data: Where }) => Object.assign(etat.motsCles.find((m) => m.id === where.id)!, data),
    },
    autopilotSitePolicy: {
      findUnique: async ({ where }: { where: { siteId: string } }) => etat.politiques.find((p) => p.siteId === where.siteId) ?? null,
      update: async ({ where, data }: { where: { siteId: string }; data: Where }) => Object.assign(etat.politiques.find((p) => p.siteId === where.siteId)!, data),
    },
    seoAutopilot: {
      findUnique: async ({ where }: { where: { siteId: string } }) => etat.autopilotes.find((a) => a.siteId === where.siteId) ?? null,
      update: async ({ where, data }: { where: { siteId: string }; data: Where }) => Object.assign(etat.autopilotes.find((a) => a.siteId === where.siteId)!, data),
    },
    seoPageWatch: {
      findMany: async ({ where }: { where: { siteId: string } }) => etat.surveillees.filter((p) => p.siteId === where.siteId),
      deleteMany: async ({ where }: { where: { id: { in: string[] } } }) => {
        etat.surveillees = etat.surveillees.filter((p) => !where.id.in.includes(p.id));
      },
      update: async ({ where, data }: { where: { id: string }; data: Where }) => Object.assign(etat.surveillees.find((p) => p.id === where.id)!, data),
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      etat.transactions++;
      return fn(db);
    },
  };
  return db as unknown as ChangementDomaineDb;
}

const lancer = (etat: Etat, surcharge: Partial<Parameters<typeof changerDomaineSite>[0]> = {}) =>
  changerDomaineSite({ db: fausseBase(etat), siteId: "site-clinique", ancien: ANCIEN, nouveau: NOUVEAU, seche: false, ...surcharge });

describe("adresseSurNouveauDomaine", () => {
  it("réécrit une adresse de l'ancien domaine, avec ou sans www, protocole ou chemin", () => {
    expect(adresseSurNouveauDomaine(`https://${ANCIEN}/tarifs?x=1#h`, ANCIEN, NOUVEAU)).toBe(`https://${NOUVEAU}/tarifs?x=1#h`);
    expect(adresseSurNouveauDomaine(`http://www.${ANCIEN}/`, ANCIEN, NOUVEAU)).toBe(`https://${NOUVEAU}/`);
    expect(adresseSurNouveauDomaine(`${ANCIEN}/tarifs`, ANCIEN, NOUVEAU)).toBe(`${NOUVEAU}/tarifs`);
    expect(adresseSurNouveauDomaine(ANCIEN, ANCIEN, NOUVEAU)).toBe(NOUVEAU);
    expect(adresseSurNouveauDomaine(`https://${ANCIEN}`, ANCIEN, NOUVEAU)).toBe(`https://${NOUVEAU}`);
  });

  it("ne touche ni un chemin, ni un autre hôte, ni un texte illisible", () => {
    expect(adresseSurNouveauDomaine("/tarifs", ANCIEN, NOUVEAU)).toBeNull();
    expect(adresseSurNouveauDomaine("", ANCIEN, NOUVEAU)).toBeNull();
    expect(adresseSurNouveauDomaine("https://allianceconsultants.net/tarifs", ANCIEN, NOUVEAU)).toBeNull();
    expect(adresseSurNouveauDomaine(`https://autre.${ANCIEN}/tarifs`, ANCIEN, NOUVEAU)).toBeNull();
    expect(adresseSurNouveauDomaine(`https://${NOUVEAU}/tarifs`, ANCIEN, NOUVEAU)).toBeNull();
    expect(adresseSurNouveauDomaine("pas une adresse du tout", ANCIEN, NOUVEAU)).toBeNull();
  });
});

describe("pagesClesSurNouveauDomaine", () => {
  it("réécrit seulement les adresses de l'ancien domaine et garde les chemins", () => {
    const res = pagesClesSurNouveauDomaine(JSON.stringify(["/", `https://${ANCIEN}/tarifs`, "/contact"]), ANCIEN, NOUVEAU);
    expect(res).toEqual({ json: JSON.stringify(["/", `https://${NOUVEAU}/tarifs`, "/contact"]), reecrites: 1 });
  });

  it("rend null quand rien ne change ou que la valeur est illisible", () => {
    expect(pagesClesSurNouveauDomaine(null, ANCIEN, NOUVEAU)).toBeNull();
    expect(pagesClesSurNouveauDomaine(JSON.stringify(["/", "/tarifs"]), ANCIEN, NOUVEAU)).toBeNull();
    expect(pagesClesSurNouveauDomaine("{pas du json", ANCIEN, NOUVEAU)).toBeNull();
    expect(pagesClesSurNouveauDomaine(JSON.stringify({ a: 1 }), ANCIEN, NOUVEAU)).toBeNull();
  });
});

describe("changerDomaineSite", () => {
  it("simulation : décrit tout ce qui changerait et n'écrit rien", async () => {
    const etat = etatClinique();
    const avant = JSON.stringify(etat);
    const bilan = await lancer(etat, { seche: true });
    expect(bilan.refus).toEqual([]);
    expect(bilan.ecrit).toBe(false);
    expect(bilan.operations.map((o) => [o.cible, o.lignes])).toEqual([
      ["Site", 1],
      ["Source de formulaires", 1],
      ["Mots-clés", 3],
      ["Mots-clés, page cible", 1],
      ["Pages clés de l'autopilote", 1],
      ["Ancien pilote automatique", 1],
      ["Pages surveillées", 1],
      ["Pages surveillées en double", 1],
    ]);
    expect(JSON.stringify(etat)).toBe(avant);
  });

  it("exécution : le site et sa source de formulaires changent ensemble, dans une seule transaction", async () => {
    const etat = etatClinique();
    const bilan = await lancer(etat);
    expect(bilan.ecrit).toBe(true);
    expect(etat.transactions).toBe(1);
    const site = etat.sites.find((s) => s.id === "site-clinique")!;
    expect(site).toMatchObject({ domain: NOUVEAU, scope: "DOMAIN", scopeValue: NOUVEAU });
    // La réception des formulaires exige l'égalité des deux domaines (src/lib/crm/site-forms.ts).
    expect(etat.sources[0]!.domain).toBe(site.domain);
    // La propriété Search Console n'est jamais touchée : la changer efface l'historique importé.
    expect(site.gscProperty).toBe(`https://${ANCIEN}/`);
  });

  it("exécution : mots-clés, pages clés, ancien pilote et pages surveillées suivent ; les autres sites ne bougent pas", async () => {
    const etat = etatClinique();
    await lancer(etat);
    expect(etat.motsCles.filter((m) => m.id !== "k-immo").map((m) => m.siteDomain)).toEqual([NOUVEAU, NOUVEAU, NOUVEAU]);
    expect(etat.motsCles.find((m) => m.id === "k1")!.page).toBe(`https://${NOUVEAU}/tarifs`);
    expect(etat.motsCles.find((m) => m.id === "k2")!.page).toBe("/fonctionnalites");
    expect(JSON.parse(etat.politiques[0]!.keyPages!)).toEqual(["/", `https://${NOUVEAU}/tarifs`, "/contact"]);
    expect(etat.autopilotes[0]!.siteDomain).toBe(NOUVEAU);
    // w1 est réécrite ; w2 ferait doublon avec w3 (même page déjà surveillée sous le nouveau domaine) : elle est retirée.
    expect(etat.surveillees.map((p) => [p.id, p.url])).toEqual([
      ["w1", `https://${NOUVEAU}/`],
      ["w3", `https://${NOUVEAU}/tarifs`],
      ["w-immo", "https://immotopia.cloud/"],
    ]);
    expect(etat.motsCles.find((m) => m.id === "k-immo")).toMatchObject({ siteDomain: "immotopia.cloud", page: "https://immotopia.cloud/tarifs" });
    expect(etat.sites.find((s) => s.id === "site-immo")!.domain).toBe("immotopia.cloud");
  });

  it("relancé après coup, ne refait rien", async () => {
    const etat = etatClinique();
    await lancer(etat);
    const apres = JSON.stringify({ ...etat, transactions: 0 });
    const bilan = await lancer(etat);
    expect(bilan.refus).toEqual([]);
    expect(bilan.operations).toEqual([]);
    expect(bilan.ecrit).toBe(false);
    expect(etat.transactions).toBe(1);
    expect(JSON.stringify({ ...etat, transactions: 0 })).toBe(apres);
  });

  it("rattrape une source de formulaires restée à l'ancien domaine quand le site a déjà été changé à la main", async () => {
    const etat = etatClinique();
    Object.assign(etat.sites[0]!, { domain: NOUVEAU, scopeValue: NOUVEAU });
    const bilan = await lancer(etat);
    expect(bilan.refus).toEqual([]);
    expect(bilan.operations.map((o) => o.cible)).toContain("Source de formulaires");
    expect(bilan.operations.map((o) => o.cible)).not.toContain("Site");
    expect(etat.sources[0]!.domain).toBe(NOUVEAU);
  });

  it("refuse, sans rien écrire, un site qui ne porte pas le domaine attendu", async () => {
    const etat = etatClinique();
    const avant = JSON.stringify(etat);
    const bilan = await lancer(etat, { siteId: "site-immo" });
    expect(bilan.refus.join(" ")).toContain("porte le domaine immotopia.cloud");
    expect(bilan.ecrit).toBe(false);
    expect(JSON.stringify(etat)).toBe(avant);
  });

  it("refuse un nouveau domaine que le profil de blog du site ne connaît pas (le blog automatique s'arrêterait)", async () => {
    const etat = etatClinique();
    const bilan = await lancer(etat, { nouveau: "cliniquepro.example" });
    expect(bilan.refus.join(" ")).toContain("profil de blog « CliniquePro » ne connaît pas cliniquepro.example");
    expect(etat.sites[0]!.domain).toBe(ANCIEN);
    expect(etat.transactions).toBe(0);
  });

  it("refuse un domaine déjà porté par un autre site actif, un site archivé, un site inconnu et une portée d'adresse", async () => {
    const pris = etatClinique();
    pris.sites[1]!.domain = NOUVEAU;
    expect((await lancer(pris)).refus.join(" ")).toContain("Un autre site actif porte déjà cliniquepro.cloud");

    const archive = etatClinique();
    archive.sites[0]!.archivedAt = new Date("2026-12-01T00:00:00Z");
    expect((await lancer(archive)).refus.join(" ")).toContain("est archivé");

    expect((await lancer(etatClinique(), { siteId: "inconnu" })).refus.join(" ")).toContain("Aucun site n'a l'identifiant");

    const adresse = etatClinique();
    Object.assign(adresse.sites[0]!, { scope: "URL", scopeValue: `https://${ANCIEN}/offre` });
    const bilan = await lancer(adresse);
    expect(bilan.refus.join(" ")).toContain("sous-dossier ou une adresse précise");
    expect(adresse.sites[0]!.domain).toBe(ANCIEN);
  });

  it("refuse des domaines invalides ou identiques", async () => {
    expect((await lancer(etatClinique(), { nouveau: "pas un domaine" })).refus.join(" ")).toContain("invalide");
    expect((await lancer(etatClinique(), { nouveau: ANCIEN })).refus.join(" ")).toContain("identiques");
  });

  it("refuse une source de formulaires qui porte un troisième domaine", async () => {
    const etat = etatClinique();
    etat.sources[0]!.domain = "autre.exemple.com";
    const bilan = await lancer(etat);
    expect(bilan.refus.join(" ")).toContain("troisième domaine");
    expect(etat.sites[0]!.domain).toBe(ANCIEN);
  });

  it("prévient pour la propriété Search Console restée à l'ancienne adresse, et se tait quand elle est déjà au nouveau domaine", async () => {
    expect((await lancer(etatClinique(), { seche: true })).avertissements.join(" ")).toContain("Search Console");
    const aJour = etatClinique();
    aJour.sites[0]!.gscProperty = `sc-domain:${NOUVEAU}`;
    expect((await lancer(aJour, { seche: true })).avertissements.join(" ")).not.toContain("Search Console");
  });

  it("portée sous-domaine : gardée par défaut avec un avertissement, convertie sur demande", async () => {
    const garde = etatClinique();
    garde.sites[0]!.scope = "SUBDOMAIN";
    const bilan = await lancer(garde);
    expect(bilan.avertissements.join(" ")).toContain("--portee=DOMAIN");
    expect(garde.sites[0]).toMatchObject({ domain: NOUVEAU, scope: "SUBDOMAIN", scopeValue: NOUVEAU });

    const convertie = etatClinique();
    convertie.sites[0]!.scope = "SUBDOMAIN";
    const bilan2 = await lancer(convertie, { portee: "DOMAIN" });
    expect(bilan2.avertissements.join(" ")).not.toContain("--portee=DOMAIN");
    expect(convertie.sites[0]).toMatchObject({ domain: NOUVEAU, scope: "DOMAIN", scopeValue: NOUVEAU });
  });

  it("n'écrit rien si le site a changé entre la lecture et l'écriture", async () => {
    const etat = etatClinique();
    const db = fausseBase(etat);
    const transactionOrigine = db.$transaction.bind(db) as unknown as (fn: (tx: unknown) => Promise<unknown>) => Promise<unknown>;
    (db as unknown as { $transaction: unknown }).$transaction = async (fn: (tx: unknown) => Promise<unknown>) => {
      etat.sites[0]!.domain = "entre-temps.exemple.com";
      return transactionOrigine(fn);
    };
    await expect(changerDomaineSite({ db, siteId: "site-clinique", ancien: ANCIEN, nouveau: NOUVEAU, seche: false })).rejects.toThrow("Le site a changé pendant l'opération");
    expect(etat.sources[0]!.domain).toBe(ANCIEN);
  });
});
