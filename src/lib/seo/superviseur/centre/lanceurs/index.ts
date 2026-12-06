import { coutFactureDe } from "@/lib/dataforseo/cout-facture";
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { cloreExecution, enregistrerExecution, majExecution, prochaineTentative, retirerExecution } from "../journal-executions";
import { CENTRE_ACTIONS } from "../registre";
import type { CentreActionId, CentreCodeErreur, CentreDevis, CentreLancementEntree, CentreLancementResultat, CentreStatut } from "../types";
import { lanceurAgentSeo } from "./agent-seo";
import { lanceurAudit } from "./audit";
import { lanceurBacklinks } from "./backlinks";
import { lanceurIdees } from "./idees";
import { lanceurOriginalite } from "./originalite";
import { lanceurPassage } from "./passage";
import { lanceurPositions } from "./positions";
import { lanceurRapports } from "./rapports";
import { lanceurSearchConsole } from "./search-console";
import { depassePlafond, formatUsd } from "./plafond";
import { RefusLanceur, type Lanceur, type LanceurDevis } from "./types";
import { lanceurVisibiliteIa } from "./visibilite-ia";
import { lanceurVitesse } from "./vitesse";

/**
 * Dispatcher du centre de pilotage : `lancerAction` (1 à 200 sites) et `devisAction` (un site, sans dépense).
 *
 * `maxCostUsd` est un plafond PAR SITE : pour un lancement multi-sites, le devis de chaque site est comparé séparément à ce
 * plafond (la somme des sites n'est jamais comparée). Un site dont le devis le dépasse est refusé (`PLAFOND`), les autres partent.
 *
 * Règles (identiques pour MANUEL, AUTO et RELANCE) :
 *  - un résultat PAR site, dans l'ordre de `siteIds` ; l'erreur d'un site n'interrompt jamais les autres ; jamais d'exception pour un refus
 *    (toujours `ok: false` + `code`) ; au plus `CONCURRENCE_LANCEMENT` sites traités en même temps ;
 *  - site inexistant ou archivé : `INDISPONIBLE` ;
 *  - action à `devisRequis` : sans `maxCostUsd` -> `DEVIS_REQUIS` (avec le devis) ; devis non estimable ou supérieur au plafond -> `PLAFOND`.
 *    Un lancement AUTO ou RELANCE avec `maxCostUsd` vaut devis accepté (même contrôle). Jamais de dépense sans plafond explicite ;
 *  - journal `SeoCentreExecution` : la ligne est créée AVANT l'appel au service (l'anti-doublon du lot B la voit tout de suite), puis
 *    complétée (`refId`, EN_FILE / EN_COURS) ou close (OK / ECHEC). Un refus `DEJA_EN_COURS` retire la ligne. Les refus de contrôle
 *    préalable (devis, plafond, indisponibilité) ne créent une ligne ECHEC que pour AUTO et RELANCE (la chaîne des tentatives en dépend),
 *    jamais pour un lancement MANUEL ni pour `DEVIS_REQUIS` / `DEJA_EN_COURS` ;
 *  - RELANCE : `attempt` = dernier `attempt` de la paire (site, action) + 1.
 */

export const CONCURRENCE_LANCEMENT = 3;
export const LANCEURS: Record<CentreActionId, Lanceur> = {
  PASSAGE_SUPERVISEUR: lanceurPassage,
  AUDIT_TECHNIQUE: lanceurAudit,
  VITESSE_PAGESPEED: lanceurVitesse,
  SEARCH_CONSOLE_SYNC: lanceurSearchConsole,
  IDEES_ACTUALISER: lanceurIdees,
  ORIGINALITE_PAGES: lanceurOriginalite,
  POSITIONS_RELEVE: lanceurPositions,
  VISIBILITE_IA: lanceurVisibiliteIa,
  BACKLINKS_RELEVE: lanceurBacklinks,
  RAPPORTS_PRODUIRE: lanceurRapports,
  AGENT_SEO: lanceurAgentSeo,
};

const MESSAGE_INATTENDU = "Le lancement a échoué (erreur inattendue).";

/** Statut de l'action après un refus (rien n'a démarré, sauf `DEJA_EN_COURS`). */
const STATUT_REFUS: Record<CentreCodeErreur, CentreStatut> = {
  DEVIS_REQUIS: "INDISPONIBLE",
  PLAFOND: "INDISPONIBLE",
  DEJA_EN_COURS: "EN_COURS",
  INDISPONIBLE: "INDISPONIBLE",
  ERREUR: "ECHEC",
};

interface Refus {
  code: CentreCodeErreur;
  message: string;
  devis?: { coutUsd: number | null };
}

/** Traduit une erreur levée par un lanceur ou un service en refus lisible. Jamais de détail technique pour une erreur inconnue. */
function refusDepuisErreur(err: unknown): Refus {
  if (err instanceof RefusLanceur) return { code: err.code, message: err.message, ...(err.devis ? { devis: err.devis } : {}) };
  if (err instanceof HttpError) {
    const code: CentreCodeErreur =
      err.status === 402 ? "PLAFOND" : err.status === 409 ? "DEJA_EN_COURS" : [400, 403, 404, 422, 429, 503].includes(err.status) ? "INDISPONIBLE" : "ERREUR";
    return { code, message: err.message };
  }
  console.error("[centre] lancement : erreur inattendue :", err instanceof Error ? err.message : "inconnue");
  return { code: "ERREUR", message: MESSAGE_INATTENDU };
}

/**
 * Message d'un travail de fond rejeté : repris tel quel SEULEMENT pour un refus connu (`RefusLanceur`, `HttpError` et ses sous-classes),
 * dont les messages sont écrits pour l'utilisateur ; toute autre erreur (réseau, base, bibliothèque) devient un texte fixe par action.
 */
function messageSur(err: unknown, actionId: CentreActionId): string {
  if ((err instanceof RefusLanceur || err instanceof HttpError) && err.message) return err.message.split("\n")[0]!.slice(0, 300);
  return `${CENTRE_ACTIONS[actionId].libelle} : l'exécution a échoué (erreur inattendue).`;
}

/** Écriture du journal qui ne doit jamais changer le résultat d'un lancement déjà parti : l'échec est loggé, rien d'autre. */
async function proteger(quoi: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.error(`[centre] journal : ${quoi} impossible :`, err instanceof Error ? err.message : "inconnue");
  }
}

function resultatRefus(siteId: string, actionId: CentreActionId, refus: Refus): CentreLancementResultat {
  return {
    siteId,
    actionId,
    ok: false,
    statut: STATUT_REFUS[refus.code],
    message: refus.message,
    code: refus.code,
    ...(refus.devis ? { devis: refus.devis } : {}),
  };
}

/** Exécute `fn` sur chaque élément avec au plus `limite` appels simultanés ; les résultats gardent l'ordre des éléments. */
async function enParallele<T, R>(items: readonly T[], limite: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const sortie = new Array<R>(items.length);
  let suivant = 0;
  const ouvrier = async () => {
    for (;;) {
      const i = suivant++;
      if (i >= items.length) return;
      sortie[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limite, items.length) }, ouvrier));
  return sortie;
}

/** Refus de contrôle préalable : journalisé en ECHEC (ligne déjà close) pour AUTO et RELANCE seulement. */
async function journaliserRefusPrealable(entree: CentreLancementEntree, siteId: string, attempt: number, refus: Refus): Promise<void> {
  if (entree.declencheur === "MANUEL" || refus.code === "DEVIS_REQUIS" || refus.code === "DEJA_EN_COURS") return;
  try {
    const ligne = await enregistrerExecution({ siteId, actionId: entree.actionId, trigger: entree.declencheur, attempt, message: refus.message });
    await cloreExecution(ligne.id, { status: "ECHEC", message: refus.message });
  } catch (err) {
    console.error("[centre] journal indisponible :", err instanceof Error ? err.message : "inconnue");
  }
}

async function lancerPourSite(
  entree: CentreLancementEntree,
  site: { id: string; archivedAt: Date | null } | undefined,
  siteId: string,
  lanceurs: Record<CentreActionId, Lanceur>,
): Promise<CentreLancementResultat> {
  const { actionId } = entree;
  const def = CENTRE_ACTIONS[actionId];
  const lanceur = lanceurs[actionId];
  try {
    if (!site) return resultatRefus(siteId, actionId, { code: "INDISPONIBLE", message: "Site introuvable." });
    if (site.archivedAt) return resultatRefus(siteId, actionId, { code: "INDISPONIBLE", message: "Ce site est archivé : aucune action ne peut être lancée." });

    const attempt = await prochaineTentative(siteId, actionId, entree.declencheur);

    // Action non gratuite SANS devis (Agent SEO : abonnement/API Claude, coût non estimable) : un lancement AUTO ou RELANCE exige un
    // plafond explicite (sinon DEVIS_REQUIS) ; un plafond invalide est refusé. MANUEL sans plafond reste permis : l'utilisateur confirme dans l'écran.
    if (!def.devisRequis && def.cout !== "GRATUIT") {
      let refus: Refus | null = null;
      if (entree.maxCostUsd === undefined) {
        if (entree.declencheur !== "MANUEL") {
          refus = { code: "DEVIS_REQUIS", message: "Cette action est payante : un plafond de coût explicite est exigé pour un lancement automatique ou une relance.", devis: { coutUsd: null } };
        }
      } else if (!Number.isFinite(entree.maxCostUsd)) {
        refus = { code: "PLAFOND", message: "Le plafond de coût indiqué n'est pas valide : lancement refusé par prudence." };
      }
      if (refus) {
        await journaliserRefusPrealable(entree, siteId, attempt, refus);
        return resultatRefus(siteId, actionId, refus);
      }
    }

    // Devis et plafond (actions payantes) : avant toute écriture et toute dépense. Le plafond s'applique à CE site.
    if (def.devisRequis) {
      let devis: LanceurDevis;
      try {
        devis = await lanceur.devis(siteId);
      } catch (err) {
        const refus = refusDepuisErreur(err);
        await journaliserRefusPrealable(entree, siteId, attempt, refus);
        return resultatRefus(siteId, actionId, refus);
      }
      let refus: Refus | null = null;
      if (!devis.disponible) {
        refus = { code: devis.dejaEnCours ? "DEJA_EN_COURS" : "INDISPONIBLE", message: devis.raison ?? "Cette action n'est pas disponible pour ce site." };
      } else if (entree.maxCostUsd === undefined) {
        refus = { code: "DEVIS_REQUIS", message: "Un devis doit être accepté avant de lancer cette action payante.", devis: { coutUsd: devis.coutUsd } };
      } else if (devis.coutUsd === null) {
        refus = { code: "PLAFOND", message: "Le coût de cette action ne peut pas être estimé : lancement refusé par prudence.", devis: { coutUsd: null } };
      } else if (depassePlafond(devis.coutUsd, entree.maxCostUsd)) {
        // Fail-closed : plafond ou devis NaN / infini => refus.
        refus = {
          code: "PLAFOND",
          message: `Le devis (${formatUsd(devis.coutUsd)}) dépasse le plafond accepté (${formatUsd(entree.maxCostUsd)}).`,
          devis: { coutUsd: Number.isFinite(devis.coutUsd) ? devis.coutUsd : null },
        };
      }
      if (refus) {
        await journaliserRefusPrealable(entree, siteId, attempt, refus);
        return resultatRefus(siteId, actionId, refus);
      }
    }

    // Journal : la ligne existe AVANT l'appel au service.
    const ligne = await enregistrerExecution({ siteId, actionId, trigger: entree.declencheur, status: "EN_COURS", attempt });

    let sortie;
    try {
      sortie = await lanceur.lancer({ siteId, ...(entree.maxCostUsd !== undefined ? { maxCostUsd: entree.maxCostUsd } : {}), declencheur: entree.declencheur });
    } catch (err) {
      const refus = refusDepuisErreur(err);
      if (refus.code === "DEJA_EN_COURS") await proteger("retrait de la ligne", () => retirerExecution(ligne.id));
      else await proteger("clôture en échec", () => cloreExecution(ligne.id, { status: "ECHEC", message: refus.message }));
      return resultatRefus(siteId, actionId, refus);
    }

    // Le lancement est parti : une panne du journal ne doit plus changer le résultat (ok:true), elle est seulement loggée.
    if (sortie.statut === "OK") {
      await proteger("clôture", () => cloreExecution(ligne.id, { status: "OK", message: sortie.message ?? null, costUsd: sortie.costUsd ?? null, refId: sortie.refId ?? null }));
    } else {
      const enAttente = sortie.statut;
      await proteger("mise à jour", () => majExecution(ligne.id, { status: enAttente, refId: sortie.refId ?? null, message: sortie.message ?? null, costUsd: sortie.costUsd ?? null }));
      if (sortie.enFond) {
        void sortie.enFond
          .then(
            (fin) =>
              cloreExecution(ligne.id, {
                status: "OK",
                message: fin.message ?? sortie.message ?? null,
                costUsd: fin.costUsd ?? sortie.costUsd ?? null,
                refId: fin.refId ?? sortie.refId ?? null,
              }),
            // Coût d'un échec : celui réellement facturé s'il est connu, sinon inconnu (jamais le devis, qui n'a pas forcément été payé).
            (err: unknown) => cloreExecution(ligne.id, { status: "ECHEC", message: messageSur(err, actionId), costUsd: coutFactureDe(err) }),
          )
          .catch((err: unknown) => console.error("[centre] clôture du journal impossible :", err instanceof Error ? err.message : "inconnue"));
      }
    }
    return {
      siteId,
      actionId,
      ok: true,
      statut: sortie.statut,
      ...(sortie.refId ? { refId: sortie.refId } : {}),
      ...(sortie.message ? { message: sortie.message } : {}),
    };
  } catch (err) {
    return resultatRefus(siteId, actionId, refusDepuisErreur(err));
  }
}

/** Variante à lanceurs injectés (tests). */
export async function lancerActionAvec(entree: CentreLancementEntree, lanceurs: Record<CentreActionId, Lanceur>): Promise<CentreLancementResultat[]> {
  const siteIds = [...new Set(entree.siteIds)];
  let sites: Array<{ id: string; archivedAt: Date | null }>;
  try {
    sites = siteIds.length > 0 ? await prisma.site.findMany({ where: { id: { in: siteIds } }, select: { id: true, archivedAt: true } }) : [];
  } catch (err) {
    console.error("[centre] lecture des sites impossible :", err instanceof Error ? err.message : "inconnue");
    return siteIds.map((siteId) => resultatRefus(siteId, entree.actionId, { code: "ERREUR", message: MESSAGE_INATTENDU }));
  }
  const parId = new Map(sites.map((s) => [s.id, s]));
  return enParallele(siteIds, CONCURRENCE_LANCEMENT, (siteId) => lancerPourSite(entree, parId.get(siteId), siteId, lanceurs));
}

/**
 * Lance l'action pour chaque site, avec journal, devis et plafond (par site). Un résultat par site, dans l'ordre de `siteIds`.
 * Ne lève jamais pour un refus ou une erreur propre à un site.
 */
export function lancerAction(entree: CentreLancementEntree): Promise<CentreLancementResultat[]> {
  return lancerActionAvec(entree, LANCEURS);
}

/** Variante à lanceurs injectés (tests). */
export async function devisActionAvec(actionId: CentreActionId, siteId: string, lanceurs: Record<CentreActionId, Lanceur>): Promise<CentreDevis> {
  const def = CENTRE_ACTIONS[actionId];
  const base = { siteId, actionId, requis: def.devisRequis };
  const indisponible = (raison: string): CentreDevis => ({ ...base, coutUsd: null, disponible: false, raison });
  try {
    const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, archivedAt: true } });
    if (!site) return indisponible("Site introuvable.");
    if (site.archivedAt) return indisponible("Ce site est archivé : aucune action ne peut être lancée.");
    const d = await lanceurs[actionId].devis(siteId);
    return {
      ...base,
      coutUsd: d.coutUsd,
      ...(d.detail ? { detail: d.detail } : {}),
      disponible: d.disponible,
      ...(d.disponible ? {} : { raison: d.raison ?? "Cette action n'est pas disponible pour ce site." }),
    };
  } catch (err) {
    const refus = refusDepuisErreur(err);
    return indisponible(refus.code === "ERREUR" ? "Le devis n'a pas pu être calculé." : refus.message);
  }
}

/** Devis (coût estimé et disponibilité) d'une action pour un site. Ne dépense rien. */
export function devisAction(actionId: CentreActionId, siteId: string): Promise<CentreDevis> {
  return devisActionAvec(actionId, siteId, LANCEURS);
}
