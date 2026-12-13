import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lireIdeesSeo, lireTachesSeo } from "./plan-actions";
import { creerBaseTest, donneesDe, echecDe, ilYaJours, jourIlYa, lancerComplet, type BaseTest } from "./test-utils";

interface Liste<T> {
  total: number;
  affiches: number;
  tronque: boolean;
  elements: T[];
}
interface SortieTaches {
  comptes: { parStatut: Record<string, number>; ouvertesParPriorite: Record<string, number>; enRetard: number; terminees30Jours: number };
  taches: Liste<{ titre: string; enRetard: boolean; joursDeRetard: number | null; echeance: string | null; siteId: string }>;
}
interface SortieIdees {
  comptes: { parStatut: Record<string, number>; nouvellesParSource: Record<string, number> };
  idees: Liste<{ titre: string; scoreOpportunite: number | null; siteId: string }>;
}

const tEntrees = { siteId: null, statut: null, priorite: null, type: null, echeance: null, limite: null };
const iEntrees = { siteId: null, statut: null, source: null, priorite: null, type: null, limite: null };

let base: BaseTest;
let alpha: string;
let beta: string;
let vide: string;

beforeAll(async () => {
  base = await creerBaseTest("plan-actions");
  const p = base.prisma;
  alpha = (await p.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test" } })).id;
  beta = (await p.site.create({ data: { name: "Beta", domain: "beta.test", scopeValue: "beta.test" } })).id;
  vide = (await p.site.create({ data: { name: "Vide", domain: "vide.test", scopeValue: "vide.test" } })).id;
  const demain = new Date(Date.parse(`${jourIlYa(0)}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  await p.seoTask.createMany({
    data: [
      { siteId: alpha, title: "En retard", dueDate: jourIlYa(5), priority: "URGENT" },
      { siteId: alpha, title: "Pour demain", dueDate: demain, status: "DOING", priority: "HIGH" },
      { siteId: alpha, title: "Sans échéance" },
      { siteId: alpha, title: "Faite en retard", dueDate: jourIlYa(9), status: "DONE", completedAt: ilYaJours(2) },
      { siteId: beta, title: "Tâche de Beta", dueDate: jourIlYa(1) },
    ],
  });
  await p.seoIdea.createMany({
    data: [
      { siteId: alpha, type: "content", source: "gsc", dedupKey: "SECRET-DEDUP-1", title: "Idée forte", priority: "high", opportunityScore: 80 },
      { siteId: alpha, type: "technical", source: "audit", dedupKey: "d2", title: "Idée sans score", status: "TASKED" },
      { siteId: alpha, type: "links", source: "audit", dedupKey: "d3", title: "Idée faible", opportunityScore: 10 },
      { siteId: beta, type: "ux", source: "ga4", dedupKey: "d4", title: "Idée de Beta" },
    ],
  });
}, 120_000);

afterAll(async () => {
  await base.fermer();
});

describe("lire_taches_seo", () => {
  it("compte et liste les tâches en retard", async () => {
    const d = await donneesDe<SortieTaches>(lireTachesSeo, { ...tEntrees, siteId: alpha, echeance: "en_retard" }, base.contexte());
    expect(d.taches.elements.map((t) => t.titre)).toEqual(["En retard"]);
    expect(d.taches.elements[0].joursDeRetard).toBe(5);
    expect(d.comptes.enRetard).toBe(1);
    expect(d.comptes.terminees30Jours).toBe(1);
    expect(d.comptes.parStatut).toEqual({ TODO: 2, DOING: 1, DONE: 1 });
  });

  it("filtre par échéance, statut et priorité", async () => {
    const sem = await donneesDe<SortieTaches>(lireTachesSeo, { ...tEntrees, siteId: alpha, echeance: "cette_semaine" }, base.contexte());
    expect(sem.taches.elements.map((t) => t.titre)).toEqual(["Pour demain"]);
    const sans = await donneesDe<SortieTaches>(lireTachesSeo, { ...tEntrees, siteId: alpha, echeance: "sans_echeance" }, base.contexte());
    expect(sans.taches.total).toBe(1);
    const fait = await donneesDe<SortieTaches>(lireTachesSeo, { ...tEntrees, siteId: alpha, statut: "DONE" }, base.contexte());
    expect(fait.taches.elements[0].enRetard).toBe(false);
    const urgent = await donneesDe<SortieTaches>(lireTachesSeo, { ...tEntrees, siteId: alpha, priorite: "URGENT" }, base.contexte());
    expect(urgent.taches.total).toBe(1);
  });

  it("renvoie id et siteId (pour modifier_tache / supprimer_tache) et filtre par type", async () => {
    const d = await donneesDe<SortieTaches>(lireTachesSeo, { ...tEntrees, siteId: alpha, echeance: "en_retard" }, base.contexte());
    const [t] = d.taches.elements as unknown as { id: string; siteId: string; type: string }[];
    const ligne = await base.prisma.seoTask.findFirstOrThrow({ where: { siteId: alpha, title: "En retard" } });
    expect(t.id).toBe(ligne.id);
    expect(t.siteId).toBe(alpha);
    expect(t.type).toBe(ligne.type);
    const aucun = await donneesDe<SortieTaches>(lireTachesSeo, { ...tEntrees, siteId: alpha, type: "links" }, base.contexte());
    expect(aucun.taches.total).toBe(0);
  });

  it("borne la liste, trie par échéance et couvre tous les sites sans portée", async () => {
    const d = await donneesDe<SortieTaches>(lireTachesSeo, { ...tEntrees, limite: 2 }, base.contexte());
    expect(d.taches).toMatchObject({ total: 5, affiches: 2, tronque: true });
    expect(d.taches.elements[0].echeance).toBe(jourIlYa(9));
  });

  it("répond vide, refuse un site inconnu et respecte le site de la conversation", async () => {
    const v = await donneesDe<SortieTaches>(lireTachesSeo, { ...tEntrees, siteId: vide }, base.contexte());
    expect(v.taches.total).toBe(0);
    expect((await echecDe(lireTachesSeo, { ...tEntrees, siteId: "nope" }, base.contexte())).code).toBe("INTROUVABLE");
    const b = await donneesDe<SortieTaches>(lireTachesSeo, tEntrees, base.contexte({ siteId: beta }));
    expect(b.taches.elements.map((t) => t.titre)).toEqual(["Tâche de Beta"]);
  });

  it("reste compact avec beaucoup de tâches", async () => {
    await base.prisma.seoTask.createMany({ data: Array.from({ length: 60 }, (_, i) => ({ siteId: vide, title: "T".repeat(600) + i, description: "d".repeat(900), dueDate: jourIlYa(3) })) });
    const l = await lancerComplet(lireTachesSeo, { ...tEntrees, siteId: vide, limite: 20 }, base.contexte());
    expect(l.texteModele.length).toBeLessThan(12_000);
  });
});

describe("lire_idees_seo", () => {
  it("trie par score d'opportunité et ne montre pas la clé de dédoublonnage", async () => {
    const d = await donneesDe<SortieIdees>(lireIdeesSeo, { ...iEntrees, siteId: alpha }, base.contexte());
    expect(d.idees.elements.map((i) => i.titre)).toEqual(["Idée forte", "Idée faible", "Idée sans score"]);
    expect(d.comptes.parStatut).toEqual({ NEW: 2, TASKED: 1 });
    expect(JSON.stringify(d)).not.toContain("SECRET-DEDUP-1");
    const l = await lancerComplet(lireIdeesSeo, { ...iEntrees, siteId: alpha }, base.contexte());
    expect(l.texteModele).not.toContain("SECRET-DEDUP-1");
  });

  it("renvoie id et siteId (pour creer_tache_depuis_idee / ecarter_idee_seo)", async () => {
    const d = await donneesDe<SortieIdees>(lireIdeesSeo, { ...iEntrees, siteId: alpha, statut: "NEW", priorite: "high" }, base.contexte());
    const [i] = d.idees.elements as unknown as { id: string; siteId: string; titre: string }[];
    const ligne = await base.prisma.seoIdea.findFirstOrThrow({ where: { siteId: alpha, title: "Idée forte" } });
    expect(i).toMatchObject({ id: ligne.id, siteId: alpha, titre: "Idée forte" });
  });

  it("filtre, borne, vide et portée", async () => {
    const f = await donneesDe<SortieIdees>(lireIdeesSeo, { ...iEntrees, siteId: alpha, source: "audit", statut: "NEW" }, base.contexte());
    expect(f.idees.elements.map((i) => i.titre)).toEqual(["Idée faible"]);
    const b = await donneesDe<SortieIdees>(lireIdeesSeo, { ...iEntrees, limite: 1 }, base.contexte());
    expect(b.idees).toMatchObject({ total: 4, affiches: 1, tronque: true });
    const v = await donneesDe<SortieIdees>(lireIdeesSeo, { ...iEntrees, siteId: vide }, base.contexte());
    expect(v.idees.total).toBe(0);
    const portee = await donneesDe<SortieIdees>(lireIdeesSeo, iEntrees, base.contexte({ siteId: beta }));
    expect(portee.idees.elements.map((i) => i.titre)).toEqual(["Idée de Beta"]);
    expect((await echecDe(lireIdeesSeo, { ...iEntrees, siteId: "nope" }, base.contexte())).code).toBe("INTROUVABLE");
  });

  it("reste compact avec beaucoup d'idées", async () => {
    await base.prisma.seoIdea.createMany({ data: Array.from({ length: 60 }, (_, i) => ({ siteId: vide, type: "content", source: "gsc", dedupKey: `v${i}`, title: "I".repeat(600) + i })) });
    const l = await lancerComplet(lireIdeesSeo, { ...iEntrees, siteId: vide, limite: 20 }, base.contexte());
    expect(l.texteModele.length).toBeLessThan(12_000);
  });
});
