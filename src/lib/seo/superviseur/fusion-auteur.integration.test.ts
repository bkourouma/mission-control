import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GithubIndisponible } from "./github";
import type { LectureFusion } from "./pr-lecture";

/** « Qui a fusionné et quand » contre une VRAIE base SQLite temporaire ; GitHub toujours injecté (aucun réseau). */

let dir: string;
let db: typeof import("@/lib/db");
let fa: typeof import("./fusion-auteur");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-fusionauteur-"));
  const url = "file:" + join(dir, "fa.db").split("\\").join("/");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  fa = await import("./fusion-auteur");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.autopilotEvent.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.projectRepo.deleteMany();
  await db.prisma.project.deleteMany();
  await db.prisma.site.deleteMany();
});

const MERGED_AT = new Date("2026-12-10T08:15:00.000Z");
const SHA = "c".repeat(40);
let n = 0;

async function mkSite(repo: string | null = "acme/exemple") {
  n += 1;
  const site = await db.prisma.site.create({ data: { name: `s${n}`, domain: `s${n}.example.com`, scopeValue: `s${n}.example.com` } });
  if (repo) {
    const project = await db.prisma.project.create({ data: { name: `P${n}` } });
    await db.prisma.projectRepo.create({ data: { projectId: project.id, fullName: repo, siteId: site.id } });
  }
  return site;
}

async function mkRec(siteId: string, over: Record<string, unknown> = {}) {
  n += 1;
  const r = await db.prisma.seoRecommendation.create({
    data: { siteId, source: "AUDIT", fingerprint: `f${n}`, title: "Ajouter une page", kind: "CODE", status: "MERGED", prState: "MERGED", prNumber: 7, ...over } as never,
  });
  return r.id;
}

const fusion = (over: Partial<LectureFusion> = {}): LectureFusion => ({ depot: "acme/exemple", numero: 7, etat: "MERGED", mergedAt: MERGED_AT, mergedBy: "octocat", mergeCommitSha: SHA, ...over });
const etat = (id: string) => db.prisma.autopilotRecState.findUnique({ where: { recommendationId: id } });

describe("lireAuteurFusion", () => {
  it("null : recommandation inconnue, non CODE, sans PR, ou PR non fusionnée", async () => {
    const site = await mkSite();
    expect(await fa.lireAuteurFusion("inexistante")).toBeNull();
    expect(await fa.lireAuteurFusion(await mkRec(site.id, { kind: "EXTERNAL_MANUAL" }))).toBeNull();
    expect(await fa.lireAuteurFusion(await mkRec(site.id, { prNumber: null }))).toBeNull();
    expect(await fa.lireAuteurFusion(await mkRec(site.id, { status: "PR_OPEN", prState: "OPEN" }))).toBeNull();
  });

  it("AUTOPILOTE : intention confirmée, événement MERGED d'acteur AUTOPILOT", async () => {
    const site = await mkSite();
    const id = await mkRec(site.id, { status: "DEPLOYING" });
    await db.prisma.autopilotRecState.create({ data: { recommendationId: id, mergedBy: "AUTOPILOT", mergedAt: MERGED_AT, mergeCommitSha: SHA } });
    await db.prisma.autopilotEvent.create({ data: { recommendationId: id, type: "MERGED", actor: "AUTOPILOT", message: "Fusionnée" } });
    const r = await fa.lireAuteurFusion(id);
    expect(r).toMatchObject({ origine: "AUTOPILOTE", login: null, le: MERGED_AT, commit: SHA });
    expect(r?.libelle).toBe(fa.LIBELLES_ORIGINE.AUTOPILOTE);
  });

  it("CHAT : même état, mais événement MERGED d'acteur USER (le dernier événement fait foi)", async () => {
    const site = await mkSite();
    const id = await mkRec(site.id);
    await db.prisma.autopilotRecState.create({ data: { recommendationId: id, mergedBy: "AUTOPILOT", mergedAt: MERGED_AT, mergeCommitSha: SHA } });
    await db.prisma.autopilotEvent.create({ data: { recommendationId: id, type: "MERGED", actor: "AUTOPILOT", message: "ancien", createdAt: new Date("2026-12-09T00:00:00Z") } });
    await db.prisma.autopilotEvent.create({ data: { recommendationId: id, type: "MERGED", actor: "USER", message: "chat", createdAt: new Date("2026-12-10T00:00:00Z") } });
    expect(await fa.lireAuteurFusion(id)).toMatchObject({ origine: "CHAT", libelle: fa.LIBELLES_ORIGINE.CHAT });
  });

  it("autopilote : sans événement, origine AUTOPILOTE ; intention non confirmée (ni commit, ni statut fusionné) : null", async () => {
    const site = await mkSite();
    const a = await mkRec(site.id);
    await db.prisma.autopilotRecState.create({ data: { recommendationId: a, mergedBy: "AUTOPILOT", mergedAt: MERGED_AT } });
    expect((await fa.lireAuteurFusion(a))?.origine).toBe("AUTOPILOTE");
    // PR encore ouverte selon le suivi, mais mergedAt posé : « fusionnée selon le suivi » vrai, pas confirmée.
    const b = await mkRec(site.id, { status: "READY_TO_MERGE", prState: "OPEN" });
    await db.prisma.autopilotRecState.create({ data: { recommendationId: b, mergedBy: "AUTOPILOT", mergedAt: MERGED_AT } });
    expect(await fa.lireAuteurFusion(b)).toBeNull();
    // Le commit de fusion confirme.
    await db.prisma.autopilotRecState.update({ where: { recommendationId: b }, data: { mergeCommitSha: SHA } });
    expect((await fa.lireAuteurFusion(b))?.origine).toBe("AUTOPILOTE");
  });

  it("GITHUB : mergedBy USER avec login ; libellé avec le login ; sans login, libellé simple", async () => {
    const site = await mkSite();
    const a = await mkRec(site.id, { status: "DONE" });
    await db.prisma.autopilotRecState.create({ data: { recommendationId: a, mergedBy: "USER", mergedAt: MERGED_AT, mergeCommitSha: SHA, mergedByLogin: "octocat" } });
    expect(await fa.lireAuteurFusion(a)).toMatchObject({ origine: "GITHUB", login: "octocat", le: MERGED_AT, commit: SHA, libelle: "À la main, sur GitHub, par octocat" });
    const b = await mkRec(site.id, { status: "DONE" });
    await db.prisma.autopilotRecState.create({ data: { recommendationId: b, mergedBy: "USER", mergedAt: MERGED_AT } });
    expect(await fa.lireAuteurFusion(b)).toMatchObject({ origine: "GITHUB", login: null, libelle: fa.LIBELLES_ORIGINE.GITHUB });
  });

  it("INCONNUE : fusionnée mais pas encore synchronisée (avec ou sans état), commit éventuel conservé", async () => {
    const site = await mkSite();
    const a = await mkRec(site.id);
    expect(await fa.lireAuteurFusion(a)).toEqual({ origine: "INCONNUE", libelle: fa.LIBELLES_ORIGINE.INCONNUE, login: null, le: null, commit: null });
    await db.prisma.autopilotRecState.create({ data: { recommendationId: a, mergeCommitSha: SHA } });
    expect(await fa.lireAuteurFusion(a)).toMatchObject({ origine: "INCONNUE", commit: SHA });
  });

  it("fusionnée selon le statut seul (prState vide) : prise en compte", async () => {
    const site = await mkSite();
    const id = await mkRec(site.id, { status: "DEPLOYING", prState: null });
    expect((await fa.lireAuteurFusion(id))?.origine).toBe("INCONNUE");
  });
});

describe("libelleAuteur", () => {
  it("le login n'apparaît que pour GITHUB", () => {
    expect(fa.libelleAuteur("GITHUB", "octocat")).toContain("octocat");
    expect(fa.libelleAuteur("AUTOPILOTE", "octocat")).not.toContain("octocat");
  });
});

describe("synchroniserFusionGithub", () => {
  it("écrit mergedBy=USER, date, commit et login pour une fusion faite à la main ; rejouer = DEJA_A_JOUR sans nouvelle lecture", async () => {
    const site = await mkSite();
    const id = await mkRec(site.id);
    const lireFusion = vi.fn(async () => fusion());
    expect(await fa.synchroniserFusionGithub(id, { lireFusion })).toBe("ECRITE");
    expect(lireFusion).toHaveBeenCalledWith("acme/exemple", 7);
    expect(await etat(id)).toMatchObject({ mergedBy: "USER", mergedAt: MERGED_AT, mergeCommitSha: SHA, mergedByLogin: "octocat" });
    expect(await fa.synchroniserFusionGithub(id, { lireFusion })).toBe("DEJA_A_JOUR");
    expect(lireFusion).toHaveBeenCalledTimes(1);
    expect(await fa.lireAuteurFusion(id)).toMatchObject({ origine: "GITHUB", login: "octocat" });
  });

  it("conserve les autres champs d'un état existant (approbation, verdict)", async () => {
    const site = await mkSite();
    const id = await mkRec(site.id);
    await db.prisma.autopilotRecState.create({ data: { recommendationId: id, approvedBy: "USER", verifyState: "DONE", verifyVerdict: "OK" } });
    expect(await fa.synchroniserFusionGithub(id, { lireFusion: async () => fusion({ mergedBy: null }) })).toBe("ECRITE");
    expect(await etat(id)).toMatchObject({ approvedBy: "USER", verifyVerdict: "OK", mergedBy: "USER", mergedByLogin: null });
  });

  it("login absent (compte supprimé) : écrit sans login et ne relit plus", async () => {
    const site = await mkSite();
    const id = await mkRec(site.id);
    const lireFusion = vi.fn(async () => fusion({ mergedBy: null }));
    await fa.synchroniserFusionGithub(id, { lireFusion });
    expect(await fa.synchroniserFusionGithub(id, { lireFusion })).toBe("DEJA_A_JOUR");
    expect(lireFusion).toHaveBeenCalledTimes(1);
  });

  it("ne touche jamais une fusion de l'autopilote (ni du chat) et ne lit même pas GitHub", async () => {
    const site = await mkSite();
    const id = await mkRec(site.id);
    await db.prisma.autopilotRecState.create({ data: { recommendationId: id, mergedBy: "AUTOPILOT", mergedAt: MERGED_AT, mergeCommitSha: SHA } });
    const lireFusion = vi.fn(async () => fusion({ mergedBy: "intrus" }));
    expect(await fa.synchroniserFusionGithub(id, { lireFusion })).toBe("AUTOPILOTE");
    expect(lireFusion).not.toHaveBeenCalled();
    expect(await etat(id)).toMatchObject({ mergedBy: "AUTOPILOT", mergedByLogin: null, mergeCommitSha: SHA });
  });

  it("course : une intention de l'autopilote posée pendant la lecture l'emporte", async () => {
    const site = await mkSite();
    const id = await mkRec(site.id);
    const lireFusion = async () => {
      await db.prisma.autopilotRecState.create({ data: { recommendationId: id, mergedBy: "AUTOPILOT", mergedAt: MERGED_AT } });
      return fusion();
    };
    expect(await fa.synchroniserFusionGithub(id, { lireFusion })).toBe("AUTOPILOTE");
    expect(await etat(id)).toMatchObject({ mergedBy: "AUTOPILOT", mergedByLogin: null });
  });

  it("NON_FUSIONNEE : PR ouverte, fermée, introuvable (null) ou fusionnée sans date ; rien n'est écrit", async () => {
    const site = await mkSite();
    const id = await mkRec(site.id);
    for (const l of [fusion({ etat: "OPEN", mergedAt: null }), fusion({ etat: "CLOSED", mergedAt: null }), null, fusion({ mergedAt: null })]) {
      expect(await fa.synchroniserFusionGithub(id, { lireFusion: async () => l })).toBe("NON_FUSIONNEE");
    }
    expect(await etat(id)).toBeNull();
  });

  it("SANS_PR_OU_DEPOT : recommandation inconnue, non CODE, sans PR, site sans dépôt relié", async () => {
    const lireFusion = vi.fn(async () => fusion());
    const site = await mkSite();
    const sansDepot = await mkSite(null);
    expect(await fa.synchroniserFusionGithub("inexistante", { lireFusion })).toBe("SANS_PR_OU_DEPOT");
    expect(await fa.synchroniserFusionGithub(await mkRec(site.id, { kind: "EXTERNAL_MANUAL" }), { lireFusion })).toBe("SANS_PR_OU_DEPOT");
    expect(await fa.synchroniserFusionGithub(await mkRec(site.id, { prNumber: null }), { lireFusion })).toBe("SANS_PR_OU_DEPOT");
    expect(await fa.synchroniserFusionGithub(await mkRec(sansDepot.id), { lireFusion })).toBe("SANS_PR_OU_DEPOT");
    expect(lireFusion).not.toHaveBeenCalled();
  });

  it("GitHub injoignable : GITHUB_INDISPONIBLE, jamais d'exception, rien d'écrit", async () => {
    const site = await mkSite();
    const id = await mkRec(site.id);
    const lireFusion = async (): Promise<LectureFusion | null> => {
      throw new GithubIndisponible("réseau coupé");
    };
    expect(await fa.synchroniserFusionGithub(id, { lireFusion })).toBe("GITHUB_INDISPONIBLE");
    expect(await etat(id)).toBeNull();
  });

  it("une erreur inattendue du lecteur n'est pas avalée", async () => {
    const site = await mkSite();
    const id = await mkRec(site.id);
    await expect(fa.synchroniserFusionGithub(id, { lireFusion: async () => { throw new Error("bogue"); } })).rejects.toThrow("bogue");
  });

  it("lecteur null : aucune lecture, GITHUB_INDISPONIBLE ; sans jeton par défaut aussi", async () => {
    const site = await mkSite();
    const id = await mkRec(site.id);
    expect(await fa.synchroniserFusionGithub(id, { lireFusion: null })).toBe("GITHUB_INDISPONIBLE");
    expect(await etat(id)).toBeNull();
    const avant = process.env.GITHUB_TOKEN;
    delete process.env.GITHUB_TOKEN;
    try {
      expect(fa.lecteurFusionParDefaut()).toBeNull();
      expect(await fa.synchroniserFusionGithub(id)).toBe("GITHUB_INDISPONIBLE");
    } finally {
      if (avant !== undefined) process.env.GITHUB_TOKEN = avant;
    }
  });

  it("accepte un client Prisma injecté", async () => {
    const site = await mkSite();
    const id = await mkRec(site.id);
    expect(await fa.synchroniserFusionGithub(id, { prisma: db.prisma, lireFusion: async () => fusion() })).toBe("ECRITE");
  });
});
