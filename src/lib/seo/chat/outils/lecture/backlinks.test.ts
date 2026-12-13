import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lireBacklinks } from "./backlinks";
import { creerBaseTest, donneesDe, echecDe, jourIlYa, lancerComplet, type BaseTest } from "./test-utils";

const SECRET = "sk-or-v1-abcdefghijklmnopqrstuvwxyz0123456789";

interface Liste<T> {
  total: number;
  affiches: number;
  tronque: boolean;
  elements: T[];
}
interface Sortie {
  instantane: { id: string; date: string; liensTotal: number; domainesReferents: number; partDofollowPct: number | null; autorite: number | null } | null;
  evolution: { liens: number; domainesReferents: number; precedentLe: string } | null;
  vusPourLaPremiereFoisSur30Jours: { liens: number; domainesReferents: number };
  courbe: unknown[];
  ancresLesPlusFrequentes: { ancre: string | null; liens: number }[];
  domainesPrincipaux: Liste<{ domaine: string; autorite: number | null }>;
  nouveauxDepuisLePrecedent: Liste<{ domaine?: string; source?: string }> | null;
  perdusDepuisLePrecedent: Liste<{ domaine?: string; source?: string }> | null;
  liensLesMieuxClasses: Liste<{ source: string; ancre: string | null }>;
  total: number;
  domaines: number;
  desaveux: Liste<{ type: string; valeur: string }>;
}

describe("lire_backlinks (base réelle)", () => {
  let base: BaseTest;
  let siteA: string;
  let siteB: string;
  let siteVide: string;

  async function instantane(siteId: string, date: string, total: number, domaines: number, breakdown = "{}") {
    return base.prisma.seoBacklinkSnapshot.create({ data: { siteId, date, totalBacklinks: total, referringDomains: domaines, dofollow: Math.round(total * 0.8), nofollow: total - Math.round(total * 0.8), domainRank: 450, breakdown } });
  }

  beforeAll(async () => {
    base = await creerBaseTest("backlinks");
    const p = base.prisma;
    siteA = (await p.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test" } })).id;
    siteB = (await p.site.create({ data: { name: "Beta", domain: "beta.test", scopeValue: "beta.test" } })).id;
    siteVide = (await p.site.create({ data: { name: "Vide", domain: "vide.test", scopeValue: "vide.test" } })).id;

    const ancien = await instantane(siteA, jourIlYa(35), 100, 2);
    await p.seoReferringDomain.createMany({ data: [{ snapshotId: ancien.id, domain: "vieux.test", rank: 300, backlinks: 5 }, { snapshotId: ancien.id, domain: "commun.test", rank: 500, backlinks: 20 }] });
    await p.seoBacklink.createMany({ data: [{ snapshotId: ancien.id, sourceUrl: "https://vieux.test/p", targetUrl: "https://alpha.test/", sourceRank: 300 }, { snapshotId: ancien.id, sourceUrl: "https://commun.test/p", targetUrl: "https://alpha.test/", sourceRank: 500 }] });

    const breakdown = JSON.stringify({ v: 1, anchors: [{ category: "brand", backlinks: 6, percent: 60 }], topAnchors: [{ anchor: "alpha", category: "brand", backlinks: 6, referringDomains: 2 }], countries: [], tlds: [], linkTypes: [], history: [], truncated: { backlinks: false, referringDomains: false }, spamScore: null, brokenBacklinks: 2, referringPages: null });
    const recent = await instantane(siteA, jourIlYa(2), 130, 3, breakdown);
    await p.seoReferringDomain.createMany({ data: [{ snapshotId: recent.id, domain: "commun.test", rank: 500, backlinks: 25, firstSeen: jourIlYa(300) }, { snapshotId: recent.id, domain: "nouveau.test", rank: 600, backlinks: 3, firstSeen: jourIlYa(5) }, { snapshotId: recent.id, domain: "www.autre.test", rank: null, backlinks: 1, firstSeen: jourIlYa(100), country: "FR" }] });
    await p.seoBacklink.createMany({
      data: [
        { snapshotId: recent.id, sourceUrl: "https://commun.test/p", targetUrl: "https://alpha.test/", sourceRank: 500, anchor: `Ancre ${SECRET}`, firstSeen: jourIlYa(300) },
        { snapshotId: recent.id, sourceUrl: "https://nouveau.test/article", targetUrl: "https://alpha.test/tarifs", sourceRank: 600, anchor: "tarifs", firstSeen: jourIlYa(5), dofollow: false },
      ],
    });
    await p.seoDisavow.create({ data: { siteId: siteA, type: "domain", value: "spam.test", note: "pourriel" } });
    await p.seoDisavow.create({ data: { siteId: siteA, type: "url", value: "https://spam.test/x" } });
    const b = await instantane(siteB, jourIlYa(1), 7, 1);
    await p.seoReferringDomain.create({ data: { snapshotId: b.id, domain: "b-only.test", rank: 100, backlinks: 7 } });
  }, 120_000);
  afterAll(async () => {
    await base?.fermer();
  });

  const entrees = (surcharge: Record<string, unknown> = {}) => ({ siteId: siteA, vue: null, limite: null, ...surcharge });

  it("résume le dernier instantané, l'évolution, les nouveautés et les ancres", async () => {
    const d = await donneesDe<Sortie>(lireBacklinks, entrees(), base.contexte());
    expect(d.instantane).toMatchObject({ liensTotal: 130, domainesReferents: 3, partDofollowPct: 80, autorite: 45 });
    expect(d.evolution).toMatchObject({ liens: 30, domainesReferents: 1 });
    expect(d.vusPourLaPremiereFoisSur30Jours).toMatchObject({ liens: 1, domainesReferents: 1 });
    expect(d.courbe).toHaveLength(2);
    expect(d.ancresLesPlusFrequentes[0]).toMatchObject({ ancre: "alpha", liens: 6 });
  });

  it("liste les domaines avec nouveaux et perdus", async () => {
    const d = await donneesDe<Sortie>(lireBacklinks, entrees({ vue: "domaines" }), base.contexte());
    expect(d.domainesPrincipaux.elements[0]?.domaine).toBe("nouveau.test");
    expect(d.nouveauxDepuisLePrecedent?.elements.map((x) => x.domaine)).toEqual(["nouveau.test", "www.autre.test"]);
    expect(d.perdusDepuisLePrecedent?.elements.map((x) => x.domaine)).toEqual(["vieux.test"]);
  });

  it("liste les liens nouveaux et perdus et borne la liste", async () => {
    const d = await donneesDe<Sortie>(lireBacklinks, entrees({ vue: "liens", limite: 1 }), base.contexte());
    expect(d.liensLesMieuxClasses).toMatchObject({ total: 2, affiches: 1, tronque: true });
    expect(d.nouveauxDepuisLePrecedent?.total).toBe(1);
    expect(d.perdusDepuisLePrecedent?.total).toBe(1);
    expect(d.perdusDepuisLePrecedent?.elements[0]?.source).toBe("vieux.test/p");
  });

  it("liste les désaveux", async () => {
    const d = await donneesDe<Sortie>(lireBacklinks, entrees({ vue: "desaveux" }), base.contexte());
    expect(d).toMatchObject({ total: 2, domaines: 1 });
    expect(d.desaveux.elements).toHaveLength(2);
  });

  it("répond vide sans instantané, INTROUVABLE pour un site inconnu, et respecte la conversation", async () => {
    expect((await donneesDe<Sortie>(lireBacklinks, entrees({ siteId: siteVide }), base.contexte())).instantane).toBeNull();
    expect((await donneesDe<Sortie>(lireBacklinks, entrees({ siteId: siteVide, vue: "desaveux" }), base.contexte())).total).toBe(0);
    expect((await echecDe(lireBacklinks, entrees({ siteId: "inconnu" }), base.contexte())).code).toBe("INTROUVABLE");
    const b = await donneesDe<Sortie>(lireBacklinks, entrees({ siteId: null }), base.contexte({ siteId: siteB }));
    expect(b.instantane?.liensTotal).toBe(7);
    expect(b.evolution).toBeNull();
    expect((await lancerComplet(lireBacklinks, entrees(), base.contexte({ siteId: siteB }))).ok).toBe(false);
  });

  it("ne laisse échapper aucun secret et reste compact avec beaucoup de liens", async () => {
    const gros = (await base.prisma.site.create({ data: { name: "Gros", domain: "gros.test", scopeValue: "gros.test" } })).id;
    const s1 = await instantane(gros, jourIlYa(30), 500, 300);
    const s2 = await instantane(gros, jourIlYa(1), 600, 300);
    for (const [s, prefixe] of [[s1, "a"], [s2, "b"]] as const) {
      await base.prisma.seoReferringDomain.createMany({ data: Array.from({ length: 150 }, (_, i) => ({ snapshotId: s.id, domain: `${prefixe}${i}-${"d".repeat(60)}.test`, rank: i, backlinks: i })) });
      await base.prisma.seoBacklink.createMany({ data: Array.from({ length: 150 }, (_, i) => ({ snapshotId: s.id, sourceUrl: `https://${prefixe}${i}.test/${"s".repeat(300)}`, targetUrl: `https://gros.test/${"t".repeat(300)}`, anchor: "a".repeat(400), sourceRank: i })) });
    }
    for (const vue of ["resume", "domaines", "liens", "desaveux"]) {
      const r = await lancerComplet(lireBacklinks, entrees({ siteId: gros, vue, limite: 20 }), base.contexte());
      expect(r.ok).toBe(true);
      expect(r.texteModele.length).toBeLessThan(12_000);
      expect(r.texteModele).not.toContain("tronqué");
    }
    const complet = await lancerComplet(lireBacklinks, entrees({ vue: "liens" }), base.contexte());
    expect(complet.texteModele).not.toContain(SECRET);
  }, 60_000);
});
