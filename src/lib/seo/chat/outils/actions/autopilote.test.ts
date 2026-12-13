import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { evaluerConfirmation, lancerOutil, type ContexteOutil, type OutilChat } from "../contrat";
import { contexteTest, monterBaseTemporaire, type BaseTemporaire } from "./test-support";

/** Réglages de l'autopilote par le chat : vraie base SQLite temporaire, aucun réseau. */

let base: BaseTemporaire;
let verifierIntegrite: typeof import("../registre").verifierIntegrite;
let mod: typeof import("./autopilote");
let outilChat: OutilChat;

beforeAll(async () => {
  base = await monterBaseTemporaire("chat-autopilote");
  ({ verifierIntegrite } = await import("../registre"));
  mod = await import("./autopilote");
  outilChat = mod.reglerAutopilote as OutilChat;
}, 300_000);

afterAll(async () => {
  await base?.nettoyer();
});

const prisma = () => base.db.prisma;

beforeEach(async () => {
  await prisma().autopilotEvent.deleteMany();
  await prisma().autopilotSitePolicy.deleteMany();
  await prisma().autopilotPolicy.deleteMany();
  await prisma().site.deleteMany();
});

let n = 0;
async function mkSite(archive = false) {
  n += 1;
  return prisma().site.create({ data: { name: `Site ${n}`, domain: `s${n}.exemple.com`, scopeValue: `s${n}.exemple.com`, archivedAt: archive ? new Date() : null } });
}

const ctx = (siteId: string | null = null): ContexteOutil => contexteTest(prisma(), { siteId });

/** Entrées complètes : tout à null sauf ce qui est donné. */
function entrees(over: Record<string, unknown>) {
  const nul = Object.fromEntries(Object.keys((mod.reglerAutopilote.schema as unknown as { shape: Record<string, unknown> }).shape).map((k) => [k, null]));
  return { ...nul, ...over };
}

async function regler(over: Record<string, unknown>, contexte = ctx()) {
  const r = await lancerOutil(outilChat, entrees(over), contexte);
  const m = /\{[\s\S]*\}/.exec(r.texteModele);
  return { r, donnees: r.ok && m ? (JSON.parse(m[0]) as Record<string, any>) : null }; // eslint-disable-line @typescript-eslint/no-explicit-any
}

const evenements = (type?: string) => prisma().autopilotEvent.findMany({ where: type ? { type } : {} });

describe("regler_autopilote", () => {
  it("la longueur maximale d'un motif de suspension reste alignée avec le service", async () => {
    const { PAUSE_REASON_MAX_CHARS } = await import("@/lib/seo/autopilote/politique");
    expect(mod.MOTIF_SUSPENSION_MAX).toBe(PAUSE_REASON_MAX_CHARS);
  });

  it("n'affiche jamais une source « jamais approuvée seule » comme approuvée automatiquement", async () => {
    const { NEVER_AUTO_APPROVED_SOURCES } = await import("@/lib/seo/autopilote/types");
    const site = await mkSite();
    const { donnees } = await regler({ siteId: site.id, autoApproveSources: ["AUDIT", "CHAT", "POSITIONS"] });
    const ligne = (donnees!.changements as Array<{ champ: string; apres: string[] }>).find((c) => c.champ === "autoApproveSources");
    expect(ligne).toBeDefined();
    for (const source of NEVER_AUTO_APPROVED_SOURCES) expect(ligne!.apres).not.toContain(source);
    expect(ligne!.apres).toContain("AUDIT");
  });

  it("passe le contrôle d'intégrité et n'exige aucune confirmation (décision du 2026-12-13)", async () => {
    expect(verifierIntegrite([outilChat])).toEqual([]);
    const site = await mkSite();
    const ev = await evaluerConfirmation(outilChat, entrees({ siteId: site.id, maxMergesPerDay: 2 }) as never, ctx());
    expect(ev.confirmer).toBe(false);
    expect(ev.refus).toBeNull();
  });

  it("règle la politique globale : état avant / après, journal « via le chat »", async () => {
    const { r, donnees } = await regler({ maxMergesPerDay: 7, weeklyAnalysis: false });
    expect(r.ok).toBe(true);
    expect(donnees!.portee).toBe("GLOBALE");
    const parChamp = Object.fromEntries((donnees!.changements as Array<{ champ: string; avant: unknown; apres: unknown }>).map((c) => [c.champ, c]));
    expect(parChamp.maxMergesPerDay).toMatchObject({ avant: 3, apres: 7 });
    expect(parChamp.weeklyAnalysis).toMatchObject({ avant: true, apres: false });
    const ligne = await prisma().autopilotPolicy.findFirstOrThrow();
    expect(ligne).toMatchObject({ maxMergesPerDay: 7, weeklyAnalysis: false, updatedBy: "USER" });
    const evts = await evenements("POLICY_CHANGED");
    expect(evts).toHaveLength(1);
    expect(evts[0]).toMatchObject({ actor: "USER", siteId: null });
    expect(evts[0]!.message).toContain("via le chat");
    expect(evts[0]!.detail).toContain('"via":"chat"');
  });

  it("refuse proprement une valeur hors bornes : rien n'est écrit, rien n'est journalisé", async () => {
    const { r } = await regler({ maxMergesPerDay: 999 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("ENTREES_INVALIDES");
      expect(r.message).toContain("Fusions par jour");
    }
    expect(await prisma().autopilotPolicy.count()).toBe(0);
    expect(await evenements()).toHaveLength(0);
  });

  it("refuse l'action à faire soi-même dans les genres approuvés automatiquement", async () => {
    const { r } = await regler({ autoApproveKinds: ["CODE", "EXTERNAL_MANUAL"] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain("jamais être approuvées automatiquement");
    expect(await prisma().autopilotPolicy.count()).toBe(0);
  });

  it("refuse un réglage sans valeur, et la politique globale depuis une discussion rattachée à un site", async () => {
    const vide = await regler({});
    expect(vide.r.ok).toBe(false);
    const site = await mkSite();
    const { r } = await regler({ maxMergesPerDay: 2 }, ctx(site.id));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("NON_AUTORISE");
    expect(await prisma().autopilotPolicy.count()).toBe(0);
  });

  it("règle un site : surcharge, remise en « hérité », et CHAT / POSITIONS restent non approuvables", async () => {
    const site = await mkSite();
    const { donnees } = await regler({
      siteId: site.id,
      mergeEnabled: false,
      maxOpenPrs: 2,
      autoApproveSources: ["AUDIT", "CHAT", "POSITIONS"],
    });
    const champs = (donnees!.changements as Array<{ champ: string }>).map((c) => c.champ).sort();
    expect(champs).toEqual(["autoApproveSources", "maxOpenPrs", "mergeEnabled"]);
    expect(donnees!.etatEffectif.sourcesApprouvees).toEqual(["AUDIT"]);
    expect(donnees!.garde_fous.sourcesJamaisApprouveesSeules).toEqual(expect.arrayContaining(["POSITIONS", "CHAT"]));
    // Même enregistré dans la liste du site, CHAT et POSITIONS sont écartés de la politique effective.
    const effective = await (await import("@/lib/seo/autopilote/politique")).loadEffectivePolicy(site.id);
    expect(effective.autoApproveSources).not.toContain("CHAT");
    expect(effective.autoApproveSources).not.toContain("POSITIONS");
    expect((await evenements("POLICY_CHANGED"))[0]).toMatchObject({ siteId: site.id });

    const retour = await regler({ siteId: site.id, heriter: ["maxOpenPrs", "mergeEnabled"] });
    const apres = Object.fromEntries((retour.donnees!.changements as Array<{ champ: string; avant: unknown; apres: unknown }>).map((c) => [c.champ, c]));
    expect(apres.maxOpenPrs).toMatchObject({ avant: 2, apres: null });
    expect(apres.mergeEnabled).toMatchObject({ avant: false, apres: null });
    expect(await prisma().autopilotSitePolicy.findUniqueOrThrow({ where: { siteId: site.id } })).toMatchObject({ maxOpenPrs: null, mergeEnabled: null });
  });

  it("refuse un réglage global sur un site, et un réglage à la fois modifié et hérité", async () => {
    const site = await mkSite();
    const a = await regler({ siteId: site.id, authMode: "API" });
    expect(a.r.ok).toBe(false);
    if (!a.r.ok) expect(a.r.code).toBe("ENTREES_INVALIDES");
    const b = await regler({ siteId: site.id, maxOpenPrs: 3, heriter: ["maxOpenPrs"] });
    expect(b.r.ok).toBe(false);
    const c = await regler({ heriter: ["maxOpenPrs"] });
    expect(c.r.ok).toBe(false);
    expect(await prisma().autopilotSitePolicy.count()).toBe(0);
  });

  it("rejeu : un second appel identique ne change rien et ne journalise pas deux fois", async () => {
    const site = await mkSite();
    const entree = { siteId: site.id, maxMergesPerDay: 1 };
    await regler(entree);
    const second = await regler(entree);
    expect(second.r.ok).toBe(true);
    expect(second.donnees!.changements).toEqual([]);
    expect(await evenements("POLICY_CHANGED")).toHaveLength(1);
  });

  it("suspend et reprend les fusions d'un site, avec journal, sans doublon au rejeu", async () => {
    const site = await mkSite();
    const a = await regler({ siteId: site.id, suspension: "suspendre", motifSuspension: "Gel avant le lancement" });
    expect(a.donnees!.suspension).toEqual({ avant: false, apres: true });
    expect(await prisma().autopilotSitePolicy.findUniqueOrThrow({ where: { siteId: site.id } })).toMatchObject({ pauseReason: "Gel avant le lancement" });
    await regler({ siteId: site.id, suspension: "suspendre" });
    expect(await evenements("SITE_PAUSED")).toHaveLength(1);
    const b = await regler({ siteId: site.id, suspension: "reprendre" });
    expect(b.donnees!.suspension).toEqual({ avant: true, apres: false });
    expect((await prisma().autopilotSitePolicy.findUniqueOrThrow({ where: { siteId: site.id } })).pausedAt).toBeNull();
    expect(await evenements("SITE_RESUMED")).toHaveLength(1);
    const evts = await evenements("SITE_PAUSED");
    expect(evts[0]!.message).toContain("via le chat");
    const globale = await regler({ suspension: "suspendre" });
    expect(globale.r.ok).toBe(false);
  });

  it("site inconnu, archivé ou hors du périmètre de la conversation", async () => {
    const inconnu = await regler({ siteId: "inconnu", maxMergesPerDay: 2 });
    expect(inconnu.r.ok).toBe(false);
    if (!inconnu.r.ok) expect(inconnu.r.code).toBe("INTROUVABLE");
    const archive = await mkSite(true);
    const a = await regler({ siteId: archive.id, maxMergesPerDay: 2 });
    expect(a.r.ok).toBe(false);
    if (!a.r.ok) expect(a.r.code).toBe("INDISPONIBLE");
    const s1 = await mkSite();
    const s2 = await mkSite();
    const ev = await evaluerConfirmation(outilChat, entrees({ siteId: s2.id, maxMergesPerDay: 2 }) as never, ctx(s1.id));
    expect(ev.refus?.code).toBe("NON_AUTORISE");
    const exec = await regler({ siteId: s2.id, maxMergesPerDay: 2 }, ctx(s1.id));
    expect(exec.r.ok).toBe(false);
    expect(await prisma().autopilotSitePolicy.count()).toBe(0);
  });
});
