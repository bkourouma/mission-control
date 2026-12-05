import { prisma } from "@/lib/db";
import { PASS_STALE_AFTER_MS } from "../passage";
import type { CentreActionId } from "./types";

/**
 * Lecture de l'état RÉEL des runs des rubriques (audit, collecte Search Console, relevé de visibilité IA, analyse d'originalité,
 * rapport, analyse Claude, passage du superviseur, relevé de positions, backlinks) à partir de leur identifiant `refId`.
 * Sert à `synchroniserExecutions` (journal) et à `lireEtatCentre` (état). Requêtes groupées : un `findMany` par table
 * (positions : un `loadRelevesState` par site concerné, seulement pour les refs de cette action).
 * Ne lève jamais : une action dont la lecture échoue est ignorée (ses refs restent absentes de la table).
 */

export interface RunRef {
  actionId: CentreActionId;
  siteId: string;
  refId: string;
}

/** État d'un run de rubrique, ramené au vocabulaire du centre. */
export interface RunEtat {
  statut: "EN_FILE" | "EN_COURS" | "OK" | "ECHEC";
  /** Résumé lisible (ou erreur) en français. */
  message?: string;
  costUsd?: number;
  /** Fin du run quand il est terminé. */
  finishedAt?: Date;
}

/** Clé de la table renvoyée par `lireRuns`. */
export const cleRun = (r: RunRef): string => `${r.actionId}:${r.siteId}:${r.refId}`;

const MESSAGE_MAX = 300;

/** Message sobre : première ligne, borné, jamais de trace. */
export function sobre(raw: string | null | undefined, repli: string): string {
  const ligne = (raw ?? "").split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0);
  if (!ligne) return repli;
  return ligne.length > MESSAGE_MAX ? `${ligne.slice(0, MESSAGE_MAX - 1)}…` : ligne;
}

const pluriel = (n: number, s: string, p: string) => (n > 1 ? p : s);
const fin = (d: Date | null) => (d ? { finishedAt: d } : {});

// ── Mappeurs (partagés avec etat.ts) ──────────────────────────────────────────

export function etatPassage(
  r: { startedAt: Date; finishedAt: Date | null; sitesChecked: number; newRecommendations: number; errors: string },
  now: Date,
): RunEtat {
  if (!r.finishedAt) {
    if (now.getTime() - r.startedAt.getTime() > PASS_STALE_AFTER_MS) return { statut: "ECHEC", message: "Passage abandonné : plus aucun signe de vie.", finishedAt: now };
    return { statut: "EN_COURS", message: "Passage du superviseur en cours." };
  }
  const erreurs = r.errors.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let message = `${r.sitesChecked} ${pluriel(r.sitesChecked, "site", "sites")}, ${r.newRecommendations} ${pluriel(r.newRecommendations, "nouvelle recommandation", "nouvelles recommandations")}`;
  if (erreurs.length > 0) message += ` ; erreurs : ${erreurs.slice(0, 2).join(" | ")}`;
  return { statut: "OK", message: sobre(message, message), finishedAt: r.finishedAt };
}

export function etatAudit(r: { status: string; errorCount: number; healthScore: number | null; error: string | null; finishedAt: Date | null }): RunEtat {
  switch (r.status) {
    case "QUEUED":
      return { statut: "EN_FILE", message: "Audit en attente." };
    case "RUNNING":
      return { statut: "EN_COURS", message: "Audit en cours." };
    case "SUCCESS": {
      const erreurs = `${r.errorCount} ${pluriel(r.errorCount, "erreur", "erreurs")}`;
      const message = r.healthScore === null ? `Audit terminé, ${erreurs}` : `score de santé ${Math.round(r.healthScore)}, ${erreurs}`;
      return { statut: "OK", message, ...fin(r.finishedAt) };
    }
    case "CANCELED":
      return { statut: "ECHEC", message: sobre(r.error, "Audit annulé."), ...fin(r.finishedAt) };
    default:
      return { statut: "ECHEC", message: sobre(r.error, "Audit en échec."), ...fin(r.finishedAt) };
  }
}

export function etatSync(r: { status: string; rowCount: number; error: string | null; finishedAt: Date | null }): RunEtat {
  switch (r.status) {
    case "SUCCESS":
      return { statut: "OK", message: `${r.rowCount} ${pluriel(r.rowCount, "ligne importée", "lignes importées")}`, ...fin(r.finishedAt) };
    case "FAILED":
      return { statut: "ECHEC", message: sobre(r.error, "Synchronisation en échec."), ...fin(r.finishedAt) };
    case "RETRYING":
      return { statut: "EN_COURS", message: sobre(r.error ? `Nouvelle tentative prévue : ${r.error}` : null, "Nouvelle tentative prévue.") };
    default:
      return { statut: "EN_COURS", message: "Synchronisation en cours." };
  }
}

export function etatOriginalite(r: { status: string; pagesScored: number; error: string | null; finishedAt: Date | null }): RunEtat {
  switch (r.status) {
    case "DONE":
      return { statut: "OK", message: `${r.pagesScored} ${pluriel(r.pagesScored, "page analysée", "pages analysées")}`, ...fin(r.finishedAt) };
    case "FAILED":
      return { statut: "ECHEC", message: sobre(r.error, "Analyse d'originalité en échec."), ...fin(r.finishedAt) };
    case "CANCELED":
      return { statut: "ECHEC", message: sobre(r.error, "Analyse d'originalité annulée."), ...fin(r.finishedAt) };
    default:
      return { statut: "EN_COURS", message: "Analyse d'originalité en cours." };
  }
}

/** Message du relevé arrêté parce qu'un modèle est refusé définitivement (404) alors que d'autres ont répondu (voir `runner.ts`). */
export const PREFIXE_RELEVE_PARTIEL = "Relevé partiel";
export const MESSAGE_VISIBILITE_PARTIELLE =
  "Partiel : un modèle est indisponible chez le fournisseur, les autres ont répondu. Retirez-le de SEO_AI_VISIBILITY_MODELS (ou attendez qu'il revienne), puis lancez un nouveau relevé.";

export function etatVisibiliteIa(r: { state: string; costUsd: number; error: string | null; finishedAt: Date | null }): RunEtat {
  const base = { costUsd: r.costUsd, ...fin(r.finishedAt) };
  switch (r.state) {
    case "DONE":
      return { statut: "OK", message: "Relevé de visibilité IA terminé.", ...base };
    case "STOPPED":
    case "FAILED":
      // Des réponses ont été obtenues, un seul modèle est refusé : ce n'est pas un échec du relevé (relancer ne servirait à rien).
      if (r.error?.startsWith(PREFIXE_RELEVE_PARTIEL)) return { statut: "OK", message: MESSAGE_VISIBILITE_PARTIELLE, ...base };
      return r.state === "STOPPED"
        ? { statut: "ECHEC", message: "Relevé interrompu.", ...base }
        : { statut: "ECHEC", message: sobre(r.error, "Relevé de visibilité IA en échec."), ...base };
    default:
      return { statut: "EN_COURS", message: "Relevé de visibilité IA en cours.", costUsd: r.costUsd };
  }
}

export function etatRapport(r: { status: string; error: string | null; sentAt: Date | null; createdAt: Date }): RunEtat {
  switch (r.status) {
    case "SENT":
      return { statut: "OK", message: "Rapport envoyé.", finishedAt: r.sentAt ?? r.createdAt };
    case "READY":
      return { statut: "OK", message: "Rapport prêt.", finishedAt: r.createdAt };
    case "FAILED":
      return { statut: "ECHEC", message: sobre(r.error, "Production du rapport en échec."), finishedAt: r.createdAt };
    default:
      return { statut: "EN_COURS", message: "Rapport en brouillon." };
  }
}

export function etatAgent(r: { status: string; error: string | null; costUsd: number | null; finishedAt: Date | null }): RunEtat {
  const base = { ...(r.costUsd !== null ? { costUsd: r.costUsd } : {}), ...fin(r.finishedAt) };
  switch (r.status) {
    case "QUEUED":
      return { statut: "EN_FILE", message: "Analyse en attente.", ...base };
    case "RUNNING":
      return { statut: "EN_COURS", message: "Analyse en cours.", ...base };
    case "SUCCESS":
      return { statut: "OK", message: "Analyse terminée.", ...base };
    case "STOPPED":
      return { statut: "ECHEC", message: sobre(r.error, "Analyse arrêtée."), ...base };
    default:
      return { statut: "ECHEC", message: sobre(r.error, "Analyse en échec."), ...base };
  }
}

// ── Lecture ──────────────────────────────────────────────────────────────────

const IN_CHUNK = 500;
async function parLots<T>(ids: string[], lire: (lot: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += IN_CHUNK) out.push(...(await lire(ids.slice(i, i + IN_CHUNK))));
  return out;
}

/** Lit l'état des runs désignés. Une ref dont le run est introuvable est absente du résultat. Ne lève jamais. */
export async function lireRuns(refs: RunRef[], opts: { now?: Date } = {}): Promise<Map<string, RunEtat>> {
  return (await lireRunsDetaille(refs, opts)).runs;
}

/**
 * Comme `lireRuns`, mais signale aussi les refs dont la LECTURE a échoué (`illisibles`, clés de `cleRun`) : un run absent de la table
 * parce qu'il n'a pas pu être lu n'est PAS un run introuvable (`synchroniserExecutions` ne clôt jamais une ligne dans ce cas).
 */
export async function lireRunsDetaille(refs: RunRef[], opts: { now?: Date } = {}): Promise<{ runs: Map<string, RunEtat>; illisibles: Set<string> }> {
  const now = opts.now ?? new Date();
  const out = new Map<string, RunEtat>();
  const illisibles = new Set<string>();
  const groupes = new Map<CentreActionId, RunRef[]>();
  for (const r of refs) groupes.set(r.actionId, [...(groupes.get(r.actionId) ?? []), r]);

  const traiter = async (action: CentreActionId, liste: RunRef[]): Promise<void> => {
    const ids = [...new Set(liste.map((r) => r.refId))];
    /** Pose l'état sur les refs du run `id` ; `siteId` vérifie que le run appartient bien au site de la ref. */
    const pose = (id: string, etat: RunEtat, siteId?: string) => {
      for (const r of liste) if (r.refId === id && (siteId === undefined || r.siteId === siteId)) out.set(cleRun(r), etat);
    };
    switch (action) {
      case "PASSAGE_SUPERVISEUR": {
        const rows = await parLots(ids, (lot) =>
          prisma.seoSupervisorPass.findMany({ where: { id: { in: lot } }, select: { id: true, startedAt: true, finishedAt: true, sitesChecked: true, newRecommendations: true, errors: true } }),
        );
        for (const r of rows) pose(r.id, etatPassage(r, now));
        break;
      }
      case "AUDIT_TECHNIQUE": {
        const rows = await parLots(ids, (lot) =>
          prisma.siteAudit.findMany({ where: { id: { in: lot } }, select: { id: true, siteId: true, status: true, errorCount: true, healthScore: true, error: true, finishedAt: true } }),
        );
        for (const r of rows) pose(r.id, etatAudit(r), r.siteId);
        break;
      }
      case "SEARCH_CONSOLE_SYNC": {
        const rows = await parLots(ids, (lot) =>
          prisma.seoSyncRun.findMany({ where: { id: { in: lot } }, select: { id: true, siteId: true, status: true, rowCount: true, error: true, finishedAt: true } }),
        );
        for (const r of rows) pose(r.id, etatSync(r), r.siteId);
        break;
      }
      case "ORIGINALITE_PAGES": {
        const rows = await parLots(ids, (lot) =>
          prisma.seoPageOriginalityScan.findMany({ where: { id: { in: lot } }, select: { id: true, siteId: true, status: true, pagesScored: true, error: true, finishedAt: true } }),
        );
        for (const r of rows) pose(r.id, etatOriginalite(r), r.siteId);
        break;
      }
      case "VISIBILITE_IA": {
        const rows = await parLots(ids, (lot) =>
          prisma.seoAiVisibilityRun.findMany({ where: { id: { in: lot } }, select: { id: true, siteId: true, state: true, costUsd: true, error: true, finishedAt: true } }),
        );
        for (const r of rows) pose(r.id, etatVisibiliteIa(r), r.siteId);
        break;
      }
      case "RAPPORTS_PRODUIRE": {
        const rows = await parLots(ids, (lot) =>
          prisma.seoReportRun.findMany({ where: { id: { in: lot } }, select: { id: true, siteId: true, status: true, error: true, sentAt: true, createdAt: true } }),
        );
        for (const r of rows) pose(r.id, etatRapport(r), r.siteId);
        break;
      }
      case "AGENT_SEO": {
        // ClaudeRun.siteId = identifiant Umami (Site.umamiWebsiteId), pas Site.id : cohérence vérifiée par une lecture groupée des sites.
        const siteIds = [...new Set(liste.map((r) => r.siteId))];
        const sites = await prisma.site.findMany({ where: { id: { in: siteIds } }, select: { id: true, umamiWebsiteId: true } });
        const umami = new Map(sites.map((s) => [s.id, s.umamiWebsiteId]));
        const rows = await parLots(ids, (lot) =>
          prisma.claudeRun.findMany({ where: { id: { in: lot }, kind: "SEO_AUDIT" }, select: { id: true, siteId: true, status: true, error: true, costUsd: true, finishedAt: true } }),
        );
        for (const r of rows) {
          for (const ref of liste) {
            if (ref.refId !== r.id) continue;
            const u = umami.get(ref.siteId);
            if (u && r.siteId === u) out.set(cleRun(ref), etatAgent(r));
          }
        }
        break;
      }
      case "BACKLINKS_RELEVE": {
        const rows = await parLots(ids, (lot) =>
          prisma.seoBacklinkSnapshot.findMany({ where: { id: { in: lot } }, select: { id: true, siteId: true, costUsd: true, createdAt: true, totalBacklinks: true } }),
        );
        for (const r of rows) pose(r.id, { statut: "OK", message: `${r.totalBacklinks} liens entrants relevés`, costUsd: r.costUsd, finishedAt: r.createdAt }, r.siteId);
        break;
      }
      case "POSITIONS_RELEVE": {
        const { loadRelevesState } = await import("@/lib/seo/rank-releve-state");
        const parSite = new Map<string, RunRef[]>();
        for (const r of liste) parSite.set(r.siteId, [...(parSite.get(r.siteId) ?? []), r]);
        for (const [siteId, siteRefs] of parSite) {
          try {
            const etat = await loadRelevesState({ siteId, now });
            for (const run of etat.runs) {
              for (const ref of siteRefs) {
                if (ref.refId !== run.id) continue;
                const statut = run.status === "running" ? "EN_COURS" : run.status === "failed" ? "ECHEC" : "OK";
                out.set(cleRun(ref), {
                  statut,
                  message: sobre(run.message, "Relevé de positions."),
                  costUsd: run.estimatedUsd,
                  ...(run.finishedAt && statut !== "EN_COURS" ? { finishedAt: new Date(run.finishedAt) } : {}),
                });
              }
            }
          } catch (e) {
            for (const ref of siteRefs) illisibles.add(cleRun(ref));
            console.error(`[centre] lecture des relevés de positions impossible : ${sobre(e instanceof Error ? e.message : String(e), "erreur")}`);
          }
        }
        break;
      }
      default:
        // IDEES_ACTUALISER, VITESSE_PAGESPEED : pas de run suivable par refId.
        break;
    }
  };

  for (const [action, liste] of groupes) {
    try {
      await traiter(action, liste);
    } catch (e) {
      for (const ref of liste) illisibles.add(cleRun(ref));
      console.error(`[centre] lecture des runs « ${action} » impossible : ${sobre(e instanceof Error ? e.message : String(e), "erreur")}`);
    }
  }
  return { runs: out, illisibles };
}
