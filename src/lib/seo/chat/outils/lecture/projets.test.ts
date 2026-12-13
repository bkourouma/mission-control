import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appeler, creerBaseTest, donneesDe, echecDe, ilYaJours, lancerComplet, type BaseTest } from "./test-utils";
import { verifierIntegrite } from "../registre";
import { lireProjets } from "./projets";

const FAUX_SECRET = "ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

interface Liste<T> {
  total: number;
  affiches: number;
  tronque: boolean;
  elements: T[];
}
interface DonneesProjets {
  site: { id: string } | null;
  projetsParStatut: Record<string, number>;
  projets: Liste<{ id: string; nom: string; avancementPct: number; cartesParColonne: Record<string, number>; nombreDepots: number }>;
}
interface DonneesDepots {
  ciParEtat: Record<string, number>;
  depots: Liste<{ depot: string; projetId: string; ci: string | null; site: { id: string } | null; dernierCommit: { sha: string; message: string | null } | null }>;
}
interface DonneesCartes {
  cartesParColonne: Record<string, number>;
  cartes: Liste<{ id: string; projetId: string; rang: number; titre: string; colonne: string; enRetard: boolean; projetNom: string }>;
}

const entrees = (surcharge: Record<string, unknown> = {}) => ({ vue: "projets", statut: null, projetId: null, siteId: null, limite: null, ...surcharge });

describe("lire_projets (base réelle)", () => {
  let base: BaseTest;
  let siteA: string;
  let siteB: string;
  let projetA: string;
  let projetB: string;
  let projetSansDepot: string;

  beforeAll(async () => {
    base = await creerBaseTest("projets");
    const p = base.prisma;
    const a = await p.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test", umamiWebsiteId: "umami-alpha" } });
    const b = await p.site.create({ data: { name: "Beta", domain: "beta.test", scopeValue: "beta.test" } });
    siteA = a.id;
    siteB = b.id;
    const pa = await p.project.create({ data: { name: "Projet Alpha", description: "Le site alpha", status: "ACTIVE", progress: 40 } });
    const pb = await p.project.create({ data: { name: "Projet Beta", status: "PAUSED", progress: 10 } });
    const ps = await p.project.create({ data: { name: "Projet interne", status: "DONE", progress: 100 } });
    projetA = pa.id;
    projetB = pb.id;
    projetSansDepot = ps.id;
    // Le dépôt d'Alpha désigne le site par son identifiant Umami (clé historique), celui de Beta par son id.
    await p.projectRepo.create({
      data: {
        projectId: pa.id,
        fullName: "org/alpha",
        siteId: "umami-alpha",
        defaultBranch: "master",
        lastCommitSha: "abcdef1234567890",
        lastCommitMessage: `fix: titre du commit ${FAUX_SECRET}\n\ncorps long`,
        lastCommitAuthor: "Dev",
        lastCommitAt: ilYaJours(1),
        commits7d: 5,
        openPrs: 2,
        ciStatus: "FAILURE",
        ciUrl: "https://ci.test/run/1",
        syncedAt: ilYaJours(0),
        installCommand: "npm ci --secret-flag",
      },
    });
    await p.projectRepo.create({ data: { projectId: pb.id, fullName: "org/beta", siteId: b.id, ciStatus: "SUCCESS" } });
    await p.milestone.create({ data: { projectId: pa.id, title: "Livrer la page", status: "DOING", dueDate: ilYaJours(3), priority: "HIGH" } });
    await p.milestone.create({ data: { projectId: pa.id, title: "Rédiger", status: "TODO", dueDate: new Date("2027-01-01T00:00:00.000Z") } });
    await p.milestone.create({ data: { projectId: pa.id, title: "Terminée en retard", status: "DONE", dueDate: ilYaJours(10) } });
    await p.milestone.create({ data: { projectId: pa.id, title: "Bloquée", status: "BLOCKED", blocker: "attend le client" } });
    await p.milestone.create({ data: { projectId: pb.id, title: "Carte de Beta", status: "TODO" } });
  }, 120_000);
  afterAll(async () => {
    await base?.fermer();
  });

  it("le contrat de l'outil est valide (schéma strict, genre lecture)", () => {
    expect(verifierIntegrite([lireProjets])).toEqual([]);
  });

  it("vue projets : avancement, cartes par colonne, dépôts", async () => {
    const d = await donneesDe<DonneesProjets>(lireProjets, entrees(), base.contexte());
    expect(d.projets.total).toBe(3);
    expect(d.projetsParStatut).toMatchObject({ ACTIVE: 1, PAUSED: 1, DONE: 1 });
    const alpha = d.projets.elements.find((x) => x.id === projetA);
    expect(alpha).toMatchObject({ nom: "Projet Alpha", avancementPct: 40, nombreDepots: 1 });
    expect(alpha?.cartesParColonne).toEqual({ TODO: 1, DOING: 1, BLOCKED: 1, DONE: 1 });
  });

  it("filtre par statut, par projet et refuse un statut d'une autre vue", async () => {
    const d = await donneesDe<DonneesProjets>(lireProjets, entrees({ statut: "PAUSED" }), base.contexte());
    expect(d.projets.elements.map((x) => x.id)).toEqual([projetB]);
    const un = await donneesDe<DonneesProjets>(lireProjets, entrees({ projetId: projetSansDepot }), base.contexte());
    expect(un.projets.total).toBe(1);
    expect((await echecDe(lireProjets, entrees({ vue: "projets", statut: "FAILURE" }), base.contexte())).code).toBe("ENTREES_INVALIDES");
  });

  it("filtre par site : accepte l'id du site ET son identifiant Umami", async () => {
    const parId = await donneesDe<DonneesProjets>(lireProjets, entrees({ siteId: siteA }), base.contexte());
    expect(parId.projets.elements.map((x) => x.id)).toEqual([projetA]);
    const depots = await donneesDe<DonneesDepots>(lireProjets, entrees({ vue: "depots", siteId: siteA }), base.contexte());
    expect(depots.depots.elements.map((x) => x.depot)).toEqual(["org/alpha"]);
    expect(depots.depots.elements[0].site?.id).toBe(siteA);
  });

  it("vue depots : renvoie projetId et depot, les identifiants qu'attend creer_demande_claude", async () => {
    const d = await donneesDe<DonneesDepots>(lireProjets, entrees({ vue: "depots" }), base.contexte());
    const alpha = d.depots.elements.find((x) => x.depot === "org/alpha");
    expect(alpha?.projetId).toBe(projetA);
  });

  it("site inconnu : INTROUVABLE", async () => {
    expect((await echecDe(lireProjets, entrees({ siteId: "nope" }), base.contexte())).code).toBe("INTROUVABLE");
  });

  it("vue depots : CI, dernier commit court, aucun secret ni commande", async () => {
    const r = await appeler(lireProjets, entrees({ vue: "depots" }), base.contexte());
    expect(r.ok).toBe(true);
    const d = r.ok ? (r.donnees as DonneesDepots) : null;
    expect(d?.depots.total).toBe(2);
    expect(d?.ciParEtat).toMatchObject({ FAILURE: 1, SUCCESS: 1 });
    const alpha = d?.depots.elements.find((x) => x.depot === "org/alpha");
    expect(alpha?.dernierCommit?.sha).toBe("abcdef1");
    expect(alpha?.dernierCommit?.message).toContain("fix: titre du commit");
    expect(alpha?.dernierCommit?.message).not.toContain("corps long");
    const json = JSON.stringify(r);
    expect(json).not.toContain("secret-flag");
    const complet = await lancerComplet(lireProjets, entrees({ vue: "depots" }), base.contexte());
    expect(complet.texteModele).not.toContain(FAUX_SECRET);
    const filtre = await donneesDe<DonneesDepots>(lireProjets, entrees({ vue: "depots", statut: "SUCCESS" }), base.contexte());
    expect(filtre.depots.elements.map((x) => x.depot)).toEqual(["org/beta"]);
  });

  it("vue cartes : colonnes, retard, projet, total par colonne", async () => {
    const d = await donneesDe<DonneesCartes>(lireProjets, entrees({ vue: "cartes", projetId: projetA }), base.contexte());
    expect(d.cartes.total).toBe(4);
    expect(d.cartesParColonne).toEqual({ TODO: 1, DOING: 1, BLOCKED: 1, DONE: 1 });
    const retard = d.cartes.elements.filter((c) => c.enRetard).map((c) => c.titre);
    expect(retard).toEqual(["Livrer la page"]);
    expect(JSON.stringify(d)).not.toContain("emailId");
    const bloque = await donneesDe<DonneesCartes>(lireProjets, entrees({ vue: "cartes", statut: "BLOCKED" }), base.contexte());
    expect(bloque.cartes.elements).toHaveLength(1);
  });

  it("vide : un projet sans carte ni dépôt, et un filtre sans résultat", async () => {
    const d = await donneesDe<DonneesCartes>(lireProjets, entrees({ vue: "cartes", projetId: projetSansDepot }), base.contexte());
    expect(d.cartes).toMatchObject({ total: 0, affiches: 0, tronque: false });
    const aucun = await donneesDe<DonneesProjets>(lireProjets, entrees({ projetId: "inconnu" }), base.contexte());
    expect(aucun.projets.total).toBe(0);
  });

  it("limite : liste tronquée avec le vrai total", async () => {
    const d = await donneesDe<DonneesProjets>(lireProjets, entrees({ limite: 2 }), base.contexte());
    expect(d.projets).toMatchObject({ total: 3, affiches: 2, tronque: true });
  });

  it("une conversation rattachée au site A ne voit pas les données du site B", async () => {
    const ctx = base.contexte({ siteId: siteA });
    const projets = await donneesDe<DonneesProjets>(lireProjets, entrees(), ctx);
    expect(projets.projets.elements.map((x) => x.id)).toEqual([projetA]);
    const depots = await donneesDe<DonneesDepots>(lireProjets, entrees({ vue: "depots" }), ctx);
    expect(depots.depots.elements.map((x) => x.depot)).toEqual(["org/alpha"]);
    const cartes = await donneesDe<DonneesCartes>(lireProjets, entrees({ vue: "cartes" }), ctx);
    expect(cartes.cartes.elements.every((c) => c.projetNom === "Projet Alpha")).toBe(true);
    expect(cartes.cartes.total).toBe(4);
    expect(siteB).not.toBe(siteA);
  });

  it("volumineux : le texte final reste sous 12 000 caractères", async () => {
    const p = base.prisma;
    const gros = await p.project.create({ data: { name: "Gros projet", status: "ACTIVE" } });
    await p.milestone.createMany({ data: Array.from({ length: 60 }, (_, i) => ({ projectId: gros.id, title: `Carte numéro ${i} ${"x".repeat(300)}`, blocker: "y".repeat(400), status: "BLOCKED" as const })) });
    const complet = await lancerComplet(lireProjets, entrees({ vue: "cartes", projetId: gros.id, limite: 25 }), base.contexte());
    expect(complet.texteModele.length).toBeLessThan(12_000);
    expect(complet.texteModele).not.toContain("résultat tronqué");
    const gv = await lancerComplet(lireProjets, entrees({ vue: "projets", limite: 25 }), base.contexte());
    expect(gv.texteModele.length).toBeLessThan(12_000);
  });

describe("lire_projets : non-fuite entre sites", () => {
  it("un projet qui porte aussi un dépôt d’un autre site est écarté de la conversation du site, avec ses cartes", async () => {
    const p = base.prisma;
    const mixte = await p.project.create({ data: { name: "Projet mixte", status: "ACTIVE" } });
    await p.projectRepo.create({ data: { projectId: mixte.id, fullName: "org/mixte-alpha", siteId: siteA } });
    const gamma = await p.site.create({ data: { name: "Gamma", domain: "gamma.test", scopeValue: "gamma.test" } });
    await p.projectRepo.create({ data: { projectId: mixte.id, fullName: "org/mixte-gamma", siteId: gamma.id } });
    await p.milestone.create({ data: { projectId: mixte.id, title: "Carte sur gamma.test", status: "TODO" } });
    const ctx = base.contexte({ siteId: siteA });
    for (const vue of ["projets", "cartes"]) {
      const r = await lancerComplet(lireProjets, entrees({ vue }), ctx);
      expect(r.ok).toBe(true);
      expect(r.texteModele).not.toContain("Projet mixte");
      expect(r.texteModele).not.toContain("gamma.test");
    }
    const general = await lancerComplet(lireProjets, entrees({ vue: "cartes" }), base.contexte({ siteId: null }));
    expect(general.texteModele).toContain("gamma.test");
  });

  it("les dépôts du site ne donnent pas le nom du projet en conversation de site", async () => {
    const d = await donneesDe<{ depots: Liste<{ projetNom: string | null; depot: string }> }>(lireProjets, entrees({ vue: "depots" }), base.contexte({ siteId: siteA }));
    expect(d.depots.elements.length).toBeGreaterThan(0);
    expect(d.depots.elements.every((x) => x.projetNom === null)).toBe(true);
  });
});
});
