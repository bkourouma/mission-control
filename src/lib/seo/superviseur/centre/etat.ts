import { READABLE_CHECK } from "@/lib/seo/rank-measure";
import { prisma } from "@/lib/db";
import { isDataForSeoConfigured } from "@/lib/dataforseo/config";
import { sharedGscClient } from "@/lib/gsc";
import { getAiState } from "@/lib/seo/ai/client";
import { PEREMPTION_EXECUTION_MS } from "./journal-executions";
import { CENTRE_ACTIONS_LISTE } from "./registre";
import {
  cleRun,
  etatAgent,
  etatAudit,
  etatOriginalite,
  etatPassage,
  etatRapport,
  etatSync,
  etatVisibiliteIa,
  lireRuns,
  sobre,
  type RunEtat,
  type RunRef,
} from "./suivi-runs";
import { isCentreActionId, type CentreActionEtat, type CentreActionId, type CentreStatut } from "./types";

/**
 * État de chaque action du centre pour chaque site actif (`siteIds` absent = tous les sites non archivés).
 *
 * Sources : le journal `SeoCentreExecution` ET les tables natives des rubriques ; le démarrage le plus récent l'emporte pour
 * statut / message / refId, `dernierSucces` = fin réussie la plus récente de toutes les sources.
 *
 * Performance (contrat : ~30 sites, sonde toutes les 5 s) : jamais de requête par site. Pour chaque table : un `findMany`
 * trié par date décroissante sur une FENÊTRE BORNÉE (`take` = sites x 8) dédoublonnée en mémoire (« dernier run par site »),
 * plus un `groupBy` `_max` pour la dernière réussite (indépendante de la fenêtre). Aucune colonne volumineuse n'est lue.
 * Limite assumée : un site dont le dernier run sort de la fenêtre (très forte activité d'autres sites) apparaît sans run récent
 * dans cette table ; sa dernière réussite reste exacte grâce au `groupBy`.
 * Une ligne du journal encore EN_FILE / EN_COURS qui n'a pas de ligne native est résolue en direct par `lireRuns` (sans écriture).
 */

interface Cand {
  start: Date;
  statut: CentreStatut;
  message?: string;
  refId?: string;
}

const PAR_SITE = 8;
const dateFr = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "UTC" });

function statutDe(e: RunEtat): CentreStatut {
  return e.statut;
}

export async function lireEtatCentre(opts?: { siteIds?: string[]; now?: Date }): Promise<CentreActionEtat[]> {
  const now = opts?.now ?? new Date();
  const sites = await prisma.site.findMany({
    where: { archivedAt: null, ...(opts?.siteIds ? { id: { in: opts.siteIds } } : {}) },
    select: { id: true, gscProperty: true, umamiWebsiteId: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  if (sites.length === 0) return [];
  const ids = sites.map((s) => s.id);
  const n = sites.length;
  const fenetre = n * PAR_SITE;
  const umamiVersSite = new Map<string, string>();
  for (const s of sites) if (s.umamiWebsiteId) umamiVersSite.set(s.umamiWebsiteId, s.id);
  const umamiIds = [...umamiVersSite.keys()];

  const derniere = new Map<string, Cand>();
  const succes = new Map<string, Date>();
  const cle = (siteId: string, a: CentreActionId) => `${siteId}|${a}`;
  const poser = (siteId: string, a: CentreActionId, c: Cand) => {
    const k = cle(siteId, a);
    const cur = derniere.get(k);
    if (!cur || c.start.getTime() > cur.start.getTime()) derniere.set(k, c);
  };
  const reussi = (siteId: string, a: CentreActionId, d: Date | null | undefined) => {
    if (!d) return;
    const k = cle(siteId, a);
    const cur = succes.get(k);
    if (!cur || d.getTime() > cur.getTime()) succes.set(k, d);
  };
  /** Identifiants natifs vus par action : les lignes du journal qui les désignent sont écartées (la table native fait foi). */
  const natifs = new Set<string>();
  /** Un seul dernier run par site à partir d'une fenêtre triée par date décroissante. */
  const premiers = <T extends { siteId: string }>(rows: T[]): T[] => {
    const vus = new Set<string>();
    return rows.filter((r) => (vus.has(r.siteId) ? false : (vus.add(r.siteId), true)));
  };
  const garde = async (nom: string, f: () => Promise<void>) => {
    try {
      await f();
    } catch (e) {
      console.error(`[centre] état « ${nom} » illisible : ${sobre(e instanceof Error ? e.message : String(e), "erreur")}`);
    }
  };

  const natif = (a: CentreActionId, siteId: string, id: string, start: Date, e: RunEtat) => {
    natifs.add(`${a}|${id}`);
    poser(siteId, a, { start, statut: statutDe(e), message: e.message, refId: id });
    if (e.statut === "OK") reussi(siteId, a, e.finishedAt ?? start);
  };

  await Promise.all([
    // Passage du superviseur : global, s'applique à tous les sites.
    garde("passage", async () => {
      const [dernier, ok] = await Promise.all([
        prisma.seoSupervisorPass.findFirst({ orderBy: { startedAt: "desc" }, select: { id: true, startedAt: true, finishedAt: true, sitesChecked: true, newRecommendations: true, errors: true } }),
        prisma.seoSupervisorPass.findFirst({ where: { finishedAt: { not: null } }, orderBy: { finishedAt: "desc" }, select: { finishedAt: true } }),
      ]);
      if (dernier) {
        const e = etatPassage(dernier, now);
        natifs.add(`PASSAGE_SUPERVISEUR|${dernier.id}`);
        for (const id of ids) poser(id, "PASSAGE_SUPERVISEUR", { start: dernier.startedAt, statut: statutDe(e), message: e.message, refId: dernier.id });
      }
      if (ok?.finishedAt) for (const id of ids) reussi(id, "PASSAGE_SUPERVISEUR", ok.finishedAt);
    }),
    garde("audit", async () => {
      const [rows, ok] = await Promise.all([
        prisma.siteAudit.findMany({
          where: { siteId: { in: ids } },
          orderBy: { queuedAt: "desc" },
          take: fenetre,
          select: { id: true, siteId: true, status: true, errorCount: true, healthScore: true, error: true, finishedAt: true, queuedAt: true, startedAt: true },
        }),
        prisma.siteAudit.groupBy({ by: ["siteId"], where: { siteId: { in: ids }, status: "SUCCESS" }, _max: { finishedAt: true } }),
      ]);
      for (const r of premiers(rows)) natif("AUDIT_TECHNIQUE", r.siteId, r.id, r.startedAt ?? r.queuedAt, etatAudit(r));
      for (const g of ok) reussi(g.siteId, "AUDIT_TECHNIQUE", g._max.finishedAt);
    }),
    garde("search-console", async () => {
      const [rows, ok] = await Promise.all([
        prisma.seoSyncRun.findMany({
          where: { siteId: { in: ids } },
          orderBy: { startedAt: "desc" },
          take: fenetre,
          select: { id: true, siteId: true, status: true, rowCount: true, error: true, finishedAt: true, startedAt: true },
        }),
        prisma.seoSyncRun.groupBy({ by: ["siteId"], where: { siteId: { in: ids }, status: "SUCCESS" }, _max: { finishedAt: true } }),
      ]);
      for (const r of premiers(rows)) natif("SEARCH_CONSOLE_SYNC", r.siteId, r.id, r.startedAt, etatSync(r));
      for (const g of ok) reussi(g.siteId, "SEARCH_CONSOLE_SYNC", g._max.finishedAt);
    }),
    garde("originalite", async () => {
      const [rows, ok] = await Promise.all([
        prisma.seoPageOriginalityScan.findMany({
          where: { siteId: { in: ids } },
          orderBy: { startedAt: "desc" },
          take: fenetre,
          select: { id: true, siteId: true, status: true, pagesScored: true, error: true, finishedAt: true, startedAt: true },
        }),
        prisma.seoPageOriginalityScan.groupBy({ by: ["siteId"], where: { siteId: { in: ids }, status: "DONE" }, _max: { finishedAt: true } }),
      ]);
      for (const r of premiers(rows)) natif("ORIGINALITE_PAGES", r.siteId, r.id, r.startedAt, etatOriginalite(r));
      for (const g of ok) reussi(g.siteId, "ORIGINALITE_PAGES", g._max.finishedAt);
    }),
    garde("visibilite-ia", async () => {
      const [rows, ok] = await Promise.all([
        prisma.seoAiVisibilityRun.findMany({
          where: { siteId: { in: ids } },
          orderBy: { startedAt: "desc" },
          take: fenetre,
          select: { id: true, siteId: true, state: true, costUsd: true, error: true, finishedAt: true, startedAt: true },
        }),
        prisma.seoAiVisibilityRun.groupBy({ by: ["siteId"], where: { siteId: { in: ids }, state: "DONE" }, _max: { finishedAt: true } }),
      ]);
      for (const r of premiers(rows)) natif("VISIBILITE_IA", r.siteId, r.id, r.startedAt, etatVisibiliteIa(r));
      for (const g of ok) reussi(g.siteId, "VISIBILITE_IA", g._max.finishedAt);
    }),
    garde("rapports", async () => {
      const [rows, ok] = await Promise.all([
        prisma.seoReportRun.findMany({
          where: { siteId: { in: ids } },
          orderBy: { createdAt: "desc" },
          take: fenetre,
          select: { id: true, siteId: true, status: true, error: true, sentAt: true, createdAt: true },
        }),
        prisma.seoReportRun.groupBy({ by: ["siteId"], where: { siteId: { in: ids }, status: { in: ["READY", "SENT"] } }, _max: { createdAt: true } }),
      ]);
      for (const r of premiers(rows)) natif("RAPPORTS_PRODUIRE", r.siteId, r.id, r.createdAt, etatRapport(r));
      for (const g of ok) reussi(g.siteId, "RAPPORTS_PRODUIRE", g._max.createdAt);
    }),
    garde("agent-seo", async () => {
      if (umamiIds.length === 0) return;
      const [rows, ok] = await Promise.all([
        prisma.claudeRun.findMany({
          where: { kind: "SEO_AUDIT", siteId: { in: umamiIds } },
          orderBy: { createdAt: "desc" },
          take: fenetre,
          select: { id: true, siteId: true, status: true, error: true, costUsd: true, finishedAt: true, createdAt: true },
        }),
        prisma.claudeRun.groupBy({ by: ["siteId"], where: { kind: "SEO_AUDIT", siteId: { in: umamiIds }, status: "SUCCESS" }, _max: { finishedAt: true } }),
      ]);
      const vus = new Set<string>();
      for (const r of rows) {
        const siteId = r.siteId ? umamiVersSite.get(r.siteId) : undefined;
        if (!siteId || vus.has(siteId)) continue;
        vus.add(siteId);
        natif("AGENT_SEO", siteId, r.id, r.createdAt, etatAgent(r));
      }
      for (const g of ok) {
        const siteId = g.siteId ? umamiVersSite.get(g.siteId) : undefined;
        if (siteId) reussi(siteId, "AGENT_SEO", g._max.finishedAt);
      }
    }),
    // Sources « date seule » : seule la dernière réussite est connue.
    garde("positions", async () => {
      const rows = await prisma.seoRankCheck.groupBy({ by: ["siteId"], where: { siteId: { in: ids }, source: "dataforseo", ...READABLE_CHECK }, _max: { checkedAt: true } });
      for (const g of rows) {
        const d = g._max.checkedAt;
        if (!g.siteId || !d) continue;
        poser(g.siteId, "POSITIONS_RELEVE", { start: d, statut: "OK", message: `Dernier relevé de positions le ${dateFr(d)}.` });
        reussi(g.siteId, "POSITIONS_RELEVE", d);
      }
    }),
    garde("backlinks", async () => {
      const rows = await prisma.seoBacklinkSnapshot.groupBy({ by: ["siteId"], where: { siteId: { in: ids } }, _max: { createdAt: true } });
      for (const g of rows) {
        const d = g._max.createdAt;
        if (!d) continue;
        poser(g.siteId, "BACKLINKS_RELEVE", { start: d, statut: "OK", message: `Dernier relevé de backlinks le ${dateFr(d)}.` });
        reussi(g.siteId, "BACKLINKS_RELEVE", d);
      }
    }),
    garde("vitesse", async () => {
      const rows = await prisma.pageSpeedMeasure.groupBy({ by: ["siteId"], where: { siteId: { in: ids } }, _max: { fetchedAt: true } });
      for (const g of rows) {
        const d = g._max.fetchedAt;
        if (!d) continue;
        poser(g.siteId, "VITESSE_PAGESPEED", { start: d, statut: "OK", message: `Dernière mesure de vitesse le ${dateFr(d)}.` });
        reussi(g.siteId, "VITESSE_PAGESPEED", d);
      }
    }),
    garde("idees", async () => {
      // Les idées n'ont pas de run : la date de dernière actualisation est le plus récent `lastSeenAt` des idées du site.
      const rows = await prisma.seoIdea.groupBy({ by: ["siteId"], where: { siteId: { in: ids } }, _max: { lastSeenAt: true } });
      for (const g of rows) {
        const d = g._max.lastSeenAt;
        if (!d) continue;
        poser(g.siteId, "IDEES_ACTUALISER", { start: d, statut: "OK", message: `Idées actualisées le ${dateFr(d)}.` });
        reussi(g.siteId, "IDEES_ACTUALISER", d);
      }
    }),
  ]);

  // Modèles de rapport configurés par site.
  let sitesAvecModele = new Set<string>();
  await garde("modeles-rapport", async () => {
    const g = await prisma.seoReport.groupBy({ by: ["siteId"], where: { siteId: { in: ids } }, _count: { _all: true } });
    sitesAvecModele = new Set(g.map((x) => x.siteId));
  });

  // Journal : deux requêtes bornées (dernières lignes, dernières réussites), dédoublonnées en mémoire.
  const journalFenetre = n * CENTRE_ACTIONS_LISTE.length * 5;
  const [lignes, lignesOk] = await Promise.all([
    prisma.seoCentreExecution
      .findMany({
        where: { siteId: { in: ids } },
        orderBy: [{ startedAt: "desc" }, { id: "desc" }],
        take: journalFenetre,
        select: { siteId: true, actionId: true, status: true, refId: true, message: true, startedAt: true, finishedAt: true },
      })
      .catch(() => []),
    prisma.seoCentreExecution
      .findMany({
        where: { siteId: { in: ids }, status: "OK" },
        orderBy: [{ startedAt: "desc" }, { id: "desc" }],
        take: n * CENTRE_ACTIONS_LISTE.length * 2,
        select: { siteId: true, actionId: true, startedAt: true, finishedAt: true },
      })
      .catch(() => []),
  ]);
  for (const l of lignesOk) if (isCentreActionId(l.actionId)) reussi(l.siteId, l.actionId, l.finishedAt ?? l.startedAt);

  const vusJournal = new Set<string>();
  const enAttente: Array<{ ref: RunRef; start: Date; message: string | null; statut: CentreStatut }> = [];
  for (const l of lignes) {
    if (!isCentreActionId(l.actionId)) continue;
    const k = cle(l.siteId, l.actionId);
    if (vusJournal.has(k)) continue;
    vusJournal.add(k);
    if (l.refId && natifs.has(`${l.actionId}|${l.refId}`)) continue; // la table native fait foi
    let statut = l.status as CentreStatut;
    let messageLigne = l.message;
    // Ligne sans run suivable, trop ancienne : le travail de fond est perdu (lecture seule ici ; `synchroniserExecutions` la clôt en base).
    if ((statut === "EN_FILE" || statut === "EN_COURS") && !l.refId && now.getTime() - l.startedAt.getTime() > PEREMPTION_EXECUTION_MS) {
      statut = "ECHEC";
      messageLigne = "Exécution interrompue : plus aucun signe de vie du travail de fond.";
    }
    if ((statut === "EN_FILE" || statut === "EN_COURS") && l.refId) {
      enAttente.push({ ref: { actionId: l.actionId, siteId: l.siteId, refId: l.refId }, start: l.startedAt, message: l.message, statut });
      continue;
    }
    poser(l.siteId, l.actionId, { start: l.startedAt, statut, message: messageLigne ?? undefined, refId: l.refId ?? undefined });
  }
  if (enAttente.length > 0) {
    const runs = await lireRuns(enAttente.map((e) => e.ref), { now }).catch(() => new Map<string, RunEtat>());
    for (const e of enAttente) {
      const run = runs.get(cleRun(e.ref));
      poser(e.ref.siteId, e.ref.actionId, {
        start: e.start,
        statut: run ? statutDe(run) : e.statut,
        message: run?.message ?? e.message ?? undefined,
        refId: e.ref.refId,
      });
      if (run?.statut === "OK") reussi(e.ref.siteId, e.ref.actionId, run.finishedAt ?? e.start);
    }
  }

  // Indisponibilités globales (lues une fois).
  // Même critère que le lanceur Search Console : la résolution du client de l'import (une clé illisible compte comme non configurée).
  const gscConfigure = (() => {
    try {
      return sharedGscClient() !== null;
    } catch {
      return false;
    }
  })();
  const pagespeed = (process.env.PAGESPEED_API_KEY ?? "").trim() !== "";
  const dfs = isDataForSeoConfigured();
  let iaRaison: string | null = null;
  try {
    const s = getAiState();
    if (!s.configured) iaRaison = s.message ?? "L'IA n'est pas configurée sur le serveur.";
  } catch {
    iaRaison = "L'IA n'est pas configurée sur le serveur.";
  }

  const raison = (site: (typeof sites)[number], a: CentreActionId): string | null => {
    switch (a) {
      case "SEARCH_CONSOLE_SYNC":
        if (!site.gscProperty) return "Aucune propriété Search Console liée";
        return gscConfigure ? null : "Search Console n'est pas configuré sur le serveur";
      case "AGENT_SEO":
        return site.umamiWebsiteId ? null : "Aucun site Umami lié";
      case "VITESSE_PAGESPEED":
        return pagespeed ? null : "Clé PageSpeed absente";
      case "POSITIONS_RELEVE":
      case "BACKLINKS_RELEVE":
        return dfs ? null : "DataForSEO n'est pas configuré sur le serveur";
      case "VISIBILITE_IA":
        return iaRaison;
      case "RAPPORTS_PRODUIRE":
        return sitesAvecModele.has(site.id) ? null : "Aucun modèle de rapport configuré";
      default:
        return null;
    }
  };

  const etats: CentreActionEtat[] = [];
  for (const site of sites) {
    for (const def of CENTRE_ACTIONS_LISTE) {
      const k = cle(site.id, def.id);
      const c = derniere.get(k);
      const ok = succes.get(k);
      const indispo = raison(site, def.id);
      let statut: CentreStatut = c ? c.statut : "JAMAIS";
      if (indispo && statut !== "EN_FILE" && statut !== "EN_COURS") statut = "INDISPONIBLE";
      etats.push({
        siteId: site.id,
        actionId: def.id,
        statut,
        ...(c ? { derniereExecution: c.start.toISOString() } : {}),
        ...(ok ? { dernierSucces: ok.toISOString() } : {}),
        ...(c?.message ? { message: sobre(c.message, "") } : {}),
        ...(statut === "INDISPONIBLE" && indispo ? { raisonIndisponible: indispo } : {}),
        ...(c?.refId ? { refId: c.refId } : {}),
        lienSuivi: def.lienRubrique(site.id),
      });
    }
  }
  return etats;
}
