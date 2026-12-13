import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { lancerOutil, evaluerConfirmation, type OutilChat } from "../contrat";
import { contexteTest, monterBaseTemporaire, type BaseTemporaire } from "./test-support";

/** `applyRecommendation` réel par défaut (base temporaire) ; les tests CODE et d'erreur le remplacent ponctuellement. */
vi.mock("@/lib/seo/superviseur/executeurs/appliquer", async (importOriginal) => {
  const reel = await importOriginal<typeof import("@/lib/seo/superviseur/executeurs/appliquer")>();
  return { ...reel, applyRecommendation: vi.fn(reel.applyRecommendation) };
});

let base: BaseTemporaire;
let outil: typeof import("./appliquer").appliquerRecommandation;
let service: typeof import("@/lib/seo/superviseur/executeurs/appliquer");
let politique: typeof import("@/lib/seo/autopilote/politique");
let types: typeof import("@/lib/seo/superviseur/executeurs/types");
let registre: typeof import("../registre");

beforeAll(async () => {
  base = await monterBaseTemporaire("chat-appliquer");
  outil = (await import("./appliquer")).appliquerRecommandation;
  service = await import("@/lib/seo/superviseur/executeurs/appliquer");
  politique = await import("@/lib/seo/autopilote/politique");
  types = await import("@/lib/seo/superviseur/executeurs/types");
  registre = await import("../registre");
}, 300_000);

afterAll(async () => {
  await base?.nettoyer();
});

beforeEach(async () => {
  const p = base.db.prisma;
  await p.seoActionRun.deleteMany();
  await p.seoRecommendation.deleteMany();
  await p.autopilotSitePolicy.deleteMany();
  await p.autopilotPolicy.deleteMany();
  await p.projectRepo.deleteMany();
  await p.project.deleteMany();
  await p.site.deleteMany();
  vi.mocked(service.applyRecommendation).mockClear();
});

const outilChat = () => outil as unknown as OutilChat;

async function creerSite(options: { archive?: boolean; depot?: string | null } = {}) {
  const p = base.db.prisma;
  const site = await p.site.create({
    data: { name: "Site Exemple", domain: "exemple.com", scopeValue: "exemple.com", ...(options.archive ? { archivedAt: new Date() } : {}) },
  });
  const depot = options.depot === undefined ? null : options.depot;
  if (depot) {
    const projet = await p.project.create({ data: { name: "Projet" } });
    await p.projectRepo.create({ data: { projectId: projet.id, fullName: depot, siteId: site.id } });
  }
  return site;
}

async function creerReco(siteId: string, kind: string, options: { status?: string; title?: string; source?: string } = {}) {
  return base.db.prisma.seoRecommendation.create({
    data: {
      siteId,
      source: options.source ?? "AUDIT",
      fingerprint: `fp-${Math.random()}`,
      title: options.title ?? "Ajouter une balise titre",
      kind,
      status: options.status ?? "PROPOSED",
    },
  });
}

const statut = async (id: string) => (await base.db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id } })).status;
const nbExecutions = () => base.db.prisma.seoActionRun.count();
const nbRunsClaude = () => base.db.prisma.claudeRun.count();

const evaluer = (recommandationId: string, siteId: string | null = null) =>
  evaluerConfirmation(outilChat(), { recommandationId }, contexteTest(base.db.prisma, { siteId }));

describe("appliquer_recommandation : contrat", () => {
  it("passe le contrôle d'intégrité du registre", () => {
    expect(registre.verifierIntegrite([outilChat()])).toEqual([]);
    expect(outil.genre).toBe("ECRITURE");
    expect(outil.confirmation.mode).toBe("SELON_ENTREES");
  });
});

describe("appliquer_recommandation : confirmation", () => {
  it("CODE : confirmation toujours exigée, résumé issu de la base (titre, site, dépôt), rien d'exécuté", async () => {
    const site = await creerSite({ depot: "alliance/exemple-web" });
    const reco = await creerReco(site.id, "CODE", { title: "Corriger la balise canonique" });
    const ev = await evaluer(reco.id);
    expect(ev).toMatchObject({ confirmer: true, repli: false, refus: null, coutEstimeUsd: null, siteId: site.id });
    expect(ev.resume).toContain("Corriger la balise canonique");
    expect(ev.resume).toContain("Site Exemple");
    expect(ev.resume).toContain("alliance/exemple-web");
    expect(ev.resume).toContain("pull request");
    expect(ev.resume.length).toBeLessThanOrEqual(400);
    expect(await statut(reco.id)).toBe("PROPOSED");
    expect(await nbExecutions()).toBe(0);
    expect(await nbRunsClaude()).toBe(0);
    expect(service.applyRecommendation).not.toHaveBeenCalled();
  });

  it("CODE : avertit quand l'autopilote fusionne seul (valeurs par défaut)", async () => {
    const site = await creerSite({ depot: "alliance/exemple-web" });
    const reco = await creerReco(site.id, "CODE");
    expect((await politique.loadEffectivePolicy(site.id)).mergeActive).toBe(true);
    const ev = await evaluer(reco.id);
    expect(ev.confirmer).toBe(true);
    expect(ev.resume).toContain("sans autre validation");
    expect(ev.resume.length).toBeLessThanOrEqual(400);
  });

  it("CODE : pas d'avertissement quand la fusion automatique du site est coupée", async () => {
    const site = await creerSite({ depot: "alliance/exemple-web" });
    await politique.saveSiteOverride(site.id, { mergeEnabled: false }, "USER");
    expect((await politique.loadEffectivePolicy(site.id)).mergeActive).toBe(false);
    const reco = await creerReco(site.id, "CODE");
    const ev = await evaluer(reco.id);
    expect(ev.confirmer).toBe(true);
    expect(ev.resume).not.toContain("sans autre validation");
    expect(ev.resume).toContain("alliance/exemple-web");
  });

  it("CODE : pas d'avertissement quand la fusion automatique est coupée pour tous les sites", async () => {
    const site = await creerSite({ depot: "alliance/exemple-web" });
    await politique.saveGlobalPolicy({ mergeEnabled: false }, "USER");
    const ev = await evaluer((await creerReco(site.id, "CODE")).id);
    expect(ev.resume).not.toContain("sans autre validation");
  });

  it("WORDPRESS_DRAFT : brouillon jamais publié automatiquement, coût inconnu", async () => {
    const site = await creerSite();
    const reco = await creerReco(site.id, "WORDPRESS_DRAFT", { title: "Article sur le syndic" });
    const ev = await evaluer(reco.id);
    expect(ev).toMatchObject({ confirmer: true, coutEstimeUsd: null, refus: null });
    expect(ev.resume).toContain("brouillon WordPress");
    expect(ev.resume).toContain("Article sur le syndic");
    expect(ev.resume).toContain("jamais publié");
    expect(await statut(reco.id)).toBe("PROPOSED");
  });

  it("EXTERNAL_MANUAL : marche à suivre seulement, coût 0, confirmée quand même", async () => {
    const site = await creerSite();
    const reco = await creerReco(site.id, "EXTERNAL_MANUAL");
    const ev = await evaluer(reco.id);
    expect(ev).toMatchObject({ confirmer: true, coutEstimeUsd: 0, refus: null });
    expect(ev.resume).toContain("marche à suivre");
    expect(ev.resume).toContain("rien n'est modifié");
    expect(await nbExecutions()).toBe(0);
  });

  it("EXTERNAL_AUTO : audit (coût 0) ou positions (payant, coût inconnu)", async () => {
    const site = await creerSite();
    const audit = await evaluer((await creerReco(site.id, "EXTERNAL_AUTO", { title: "Relancer un audit du site" })).id);
    expect(audit).toMatchObject({ confirmer: true, coutEstimeUsd: 0 });
    expect(audit.resume).toContain("audit");
    const positions = await evaluer((await creerReco(site.id, "EXTERNAL_AUTO", { title: "Relever les positions", source: "POSITIONS" })).id);
    expect(positions).toMatchObject({ confirmer: true, coutEstimeUsd: null });
    expect(positions.resume).toContain("DataForSEO");
    const vitesse = await evaluer((await creerReco(site.id, "EXTERNAL_AUTO", { title: "Mesurer la vitesse PageSpeed" })).id);
    expect(vitesse.resume).toContain("vitesse");
    expect(vitesse.coutEstimeUsd).toBe(0);
  });
});

describe("appliquer_recommandation : refus avant confirmation", () => {
  const refus = async (id: string, siteId: string | null = null) => {
    const ev = await evaluer(id, siteId);
    expect(ev.confirmer).toBe(false);
    expect(await nbExecutions()).toBe(0);
    return ev.refus;
  };

  it("recommandation introuvable", async () => {
    expect((await refus("inconnue"))?.code).toBe("INTROUVABLE");
  });

  it("hors périmètre de la conversation : NON_AUTORISE", async () => {
    const site = await creerSite();
    const reco = await creerReco(site.id, "EXTERNAL_MANUAL");
    expect((await refus(reco.id, "un-autre-site"))?.code).toBe("NON_AUTORISE");
    expect(await statut(reco.id)).toBe("PROPOSED");
  });

  it("IN_PROGRESS : DEJA_EN_COURS", async () => {
    const site = await creerSite();
    const reco = await creerReco(site.id, "EXTERNAL_MANUAL", { status: "IN_PROGRESS" });
    expect((await refus(reco.id))?.code).toBe("DEJA_EN_COURS");
  });

  it.each(["DONE", "DISMISSED", "MERGED"])("statut %s : INDISPONIBLE avec le libellé du statut", async (s) => {
    const site = await creerSite();
    const reco = await creerReco(site.id, "EXTERNAL_MANUAL", { status: s });
    const r = await refus(reco.id);
    expect(r?.code).toBe("INDISPONIBLE");
    expect(r?.message).toContain("ne peut pas être appliquée");
  });

  it("CODE sans dépôt relié : INDISPONIBLE, la recommandation n'est pas passée en échec", async () => {
    const site = await creerSite();
    const reco = await creerReco(site.id, "CODE");
    const r = await refus(reco.id);
    expect(r?.code).toBe("INDISPONIBLE");
    expect(r?.message).toContain("dépôt GitHub");
    expect(await statut(reco.id)).toBe("PROPOSED");
  });

  it("site archivé : INDISPONIBLE", async () => {
    const site = await creerSite({ archive: true });
    const reco = await creerReco(site.id, "EXTERNAL_MANUAL");
    expect((await refus(reco.id))?.code).toBe("INDISPONIBLE");
  });
});

describe("appliquer_recommandation : exécution", () => {
  const lancer = (recommandationId: string, siteId: string | null = null) =>
    lancerOutil(outilChat(), { recommandationId }, contexteTest(base.db.prisma, { siteId, plafondConfirmeUsd: 0 }));

  it("appel direct non confirmé (confirme: false) : refusé, rien écrit, le service n'est pas appelé", async () => {
    const site = await creerSite();
    const reco = await creerReco(site.id, "EXTERNAL_MANUAL");
    for (const options of [{ siteId: site.id, confirme: false }, { siteId: site.id, plafondConfirmeUsd: 0, confirme: false }]) {
      const r = await lancerOutil(outilChat(), { recommandationId: reco.id }, contexteTest(base.db.prisma, options));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.code).toBe("DEVIS_REQUIS");
    }
    expect(service.applyRecommendation).not.toHaveBeenCalled();
    expect(await statut(reco.id)).toBe("PROPOSED");
    expect(await nbExecutions()).toBe(0);
  });

  it("EXTERNAL_MANUAL : passe IN_PROGRESS avec une exécution journalisée, origine HUMAN", async () => {
    const site = await creerSite();
    const reco = await creerReco(site.id, "EXTERNAL_MANUAL");
    const r = await lancer(reco.id, site.id);
    expect(r.ok).toBe(true);
    expect(await statut(reco.id)).toBe("IN_PROGRESS");
    const runs = await base.db.prisma.seoActionRun.findMany({ where: { recommendationId: reco.id } });
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe("SUCCEEDED");
    expect(service.applyRecommendation).toHaveBeenCalledWith(reco.id, expect.objectContaining({ origin: "HUMAN" }));
    if (r.ok) {
      expect(r.texteModele).toContain(reco.id);
      expect(r.texteModele).toContain("IN_PROGRESS");
      expect(r.texteModele).toContain("marche à suivre");
    }
  });

  it("rejouer le même appel après exécution : refus propre, aucune seconde exécution", async () => {
    const site = await creerSite();
    const reco = await creerReco(site.id, "EXTERNAL_MANUAL");
    expect((await lancer(reco.id)).ok).toBe(true);
    const second = await lancer(reco.id);
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.code).toBe("DEJA_EN_COURS");
    expect(await nbExecutions()).toBe(1);
    // L'évaluation d'un rejeu est aussi refusée avant confirmation.
    expect((await evaluer(reco.id)).refus?.code).toBe("DEJA_EN_COURS");
  });

  it("CODE : appelle applyRecommendation avec origin HUMAN, sans rien créer d'autre", async () => {
    const site = await creerSite({ depot: "alliance/exemple-web" });
    const reco = await creerReco(site.id, "CODE");
    const fausse = { ...(await base.db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id: reco.id } })), status: "IN_PROGRESS" };
    const { toRecommendation } = await import("@/lib/seo/superviseur/store");
    vi.mocked(service.applyRecommendation).mockResolvedValueOnce({
      ok: true,
      recommendation: toRecommendation(fausse),
      status: "IN_PROGRESS",
      actionRunId: "run-simule",
      completion: Promise.resolve(),
    });
    const r = await lancer(reco.id, site.id);
    expect(r.ok).toBe(true);
    expect(service.applyRecommendation).toHaveBeenCalledTimes(1);
    expect(service.applyRecommendation).toHaveBeenCalledWith(reco.id, expect.objectContaining({ origin: "HUMAN" }));
    if (r.ok) {
      expect(r.texteModele).toContain("run-simule");
      expect(r.texteModele).toContain("fusionnez-la vous-même");
    }
    expect(await nbRunsClaude()).toBe(0);
    expect(await nbExecutions()).toBe(0);
  });

  it("prérequis manquant (422) : INDISPONIBLE avec le message du service", async () => {
    const site = await creerSite({ depot: "alliance/exemple-web" });
    const reco = await creerReco(site.id, "CODE");
    vi.mocked(service.applyRecommendation).mockRejectedValueOnce(new types.ApplyError(422, "PREREQUIS_MANQUANT", "Reliez d'abord le dépôt GitHub du site."));
    const r = await lancer(reco.id);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("INDISPONIBLE");
      expect(r.message).toContain("dépôt GitHub");
    }
  });

  it("plafond atteint et erreur inattendue", async () => {
    const site = await creerSite();
    const reco = await creerReco(site.id, "EXTERNAL_MANUAL");
    vi.mocked(service.applyRecommendation).mockRejectedValueOnce(new types.ApplyError(422, "PLAFOND_ATTEINT", "Plafond atteint."));
    const r1 = await lancer(reco.id);
    expect(!r1.ok && r1.code).toBe("PLAFOND");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(service.applyRecommendation).mockRejectedValueOnce(new Error("secret technique"));
    const r2 = await lancer(reco.id);
    expect(!r2.ok && r2.code).toBe("ERREUR");
    if (!r2.ok) expect(r2.message).not.toContain("secret technique");
  });

  it("recommandation d'un autre site que la conversation : NON_AUTORISE, service jamais appelé", async () => {
    const site = await creerSite();
    const reco = await creerReco(site.id, "EXTERNAL_MANUAL");
    const r = await lancer(reco.id, "un-autre-site");
    expect(!r.ok && r.code).toBe("NON_AUTORISE");
    expect(service.applyRecommendation).not.toHaveBeenCalled();
    expect(await statut(reco.id)).toBe("PROPOSED");
  });

  it("n'approuve ni ne touche une autre recommandation du même site", async () => {
    const site = await creerSite();
    const visee = await creerReco(site.id, "EXTERNAL_MANUAL");
    const autre = await creerReco(site.id, "EXTERNAL_MANUAL", { title: "Autre" });
    expect((await lancer(visee.id)).ok).toBe(true);
    expect(await statut(autre.id)).toBe("PROPOSED");
    expect(await base.db.prisma.seoActionRun.count({ where: { recommendationId: autre.id } })).toBe(0);
    expect(vi.mocked(service.applyRecommendation).mock.calls.map((c) => c[0])).toEqual([visee.id]);
  });
});
