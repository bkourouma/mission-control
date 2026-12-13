/**
 * Budget du chat avec le superviseur SEO : deux plafonds mensuels (UTC) contrôlés AVANT chaque appel au modèle.
 * - le plafond du chat (réglage `chatMonthlyCapUsd`, 10 $ par défaut), appliqué à la dépense de l'usage IA `chat` ;
 * - le plafond IA global de l'application (`monthlyCapUsd`), appliqué à la dépense de tous les usages.
 * Rien n'est mis en cache : chaque appel relit la base. Le plafond du chat est examiné avant le plafond global.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaAiSpendLedger, currentMonth, type AiSpendDb } from "@/lib/seo/ai/spend";
import { estimateMaxCostUsd } from "@/lib/seo/ai/pricing";
import { depassePlafond, EPSILON_USD } from "@/lib/seo/superviseur/centre/lanceurs/plafond";
import type { EtatBudgetChat, PortBudget, RequeteModele, VerdictBudget } from "./moteur-types";
import { CHAT_MAX_JETONS_SORTIE } from "./moteur-types";
import { lirePlafondChatUsd } from "./store";

export interface DepsBudget {
  prisma?: PrismaClient;
  maintenant?: () => Date;
}

/** Montant en dollars à deux décimales, virgule française (« 9,98 $ »). */
function montant(valeur: number): string {
  return Number.isFinite(valeur) ? `${valeur.toFixed(2).replace(".", ",")} $` : "montant invalide";
}

/** Un coût estimé invalide (NaN, négatif, infini) compte pour 0 : seule la dépense déjà faite bloque alors. */
function coutSur(valeur: number): number {
  return Number.isFinite(valeur) && valeur > 0 ? valeur : 0;
}

/** Vrai si la dépense a atteint le plafond (marge d'arrondi) ; une valeur invalide compte comme atteint (prudence). */
function atteint(depense: number, plafond: number): boolean {
  return !(depense < plafond - EPSILON_USD);
}

export function evaluerBudget(entree: {
  depenseChatUsd: number;
  plafondChatUsd: number;
  depenseGlobaleUsd: number;
  plafondGlobalUsd: number;
  coutMaxEstimeUsd: number;
}): Omit<VerdictBudget, "etat"> & { etat: EtatBudgetChat } {
  const cout = coutSur(entree.coutMaxEstimeUsd);
  const etat: EtatBudgetChat = {
    depenseMoisUsd: entree.depenseChatUsd,
    plafondUsd: entree.plafondChatUsd,
    plafondAtteint: atteint(entree.depenseChatUsd, entree.plafondChatUsd) || atteint(entree.depenseGlobaleUsd, entree.plafondGlobalUsd),
    depenseGlobaleUsd: entree.depenseGlobaleUsd,
    plafondGlobalUsd: entree.plafondGlobalUsd,
  };
  if (depassePlafond(entree.depenseChatUsd + cout, entree.plafondChatUsd)) {
    return {
      ok: false,
      raison: "CHAT",
      message:
        `Le plafond mensuel du chat est atteint (${montant(entree.depenseChatUsd)} sur ${montant(entree.plafondChatUsd)}) : ` +
        "relevez-le dans les réglages du chat ou attendez le mois prochain.",
      etat,
    };
  }
  if (depassePlafond(entree.depenseGlobaleUsd + cout, entree.plafondGlobalUsd)) {
    return {
      ok: false,
      raison: "GLOBAL",
      message:
        `Le plafond mensuel d'IA de l'application est atteint (${montant(entree.depenseGlobaleUsd)} sur ${montant(entree.plafondGlobalUsd)}) : ` +
        "relevez-le dans Paramètres › IA ou attendez le mois prochain.",
      etat,
    };
  }
  return { ok: true, raison: null, message: null, etat };
}

/** Coût maximal d'un appel : entrée (invite + messages + outils) au prix plein, sortie au plafond de jetons. */
export function estimerCoutMaxRequete(requete: RequeteModele): number {
  const systeme = requete.systeme.reduce((somme, b) => somme + b.texte.length, 0);
  const inputChars = systeme + JSON.stringify(requete.messages).length + JSON.stringify(requete.outils).length;
  return estimateMaxCostUsd(requete.modele, { inputChars, maxOutputTokens: requete.maxJetonsSortie ?? CHAT_MAX_JETONS_SORTIE });
}

async function clientDe(deps: DepsBudget): Promise<PrismaClient> {
  if (deps.prisma) return deps.prisma;
  return (await import("@/lib/db")).prisma;
}

async function lireDonnees(deps: DepsBudget) {
  const prisma = await clientDe(deps);
  const mois = currentMonth(deps.maintenant ? deps.maintenant() : new Date());
  const ledger = createPrismaAiSpendLedger(prisma as unknown as AiSpendDb);
  const [somme, plafondChatUsd, depenseGlobaleUsd, plafondGlobalUsd] = await Promise.all([
    prisma.seoAiSpend.aggregate({ where: { month: mois, usage: "chat" }, _sum: { costUsd: true } }),
    lirePlafondChatUsd({ prisma }),
    ledger.monthTotal(mois),
    ledger.getCap(),
  ]);
  return { depenseChatUsd: somme._sum.costUsd ?? 0, plafondChatUsd, depenseGlobaleUsd, plafondGlobalUsd };
}

export async function lireEtatBudgetChat(deps: DepsBudget = {}): Promise<EtatBudgetChat> {
  return evaluerBudget({ ...(await lireDonnees(deps)), coutMaxEstimeUsd: 0 }).etat;
}

export async function verifierBudgetChat(coutMaxEstimeUsd: number, deps: DepsBudget = {}): Promise<VerdictBudget> {
  return evaluerBudget({ ...(await lireDonnees(deps)), coutMaxEstimeUsd });
}

export function creerPortBudget(deps: DepsBudget = {}): PortBudget {
  return {
    etat: () => lireEtatBudgetChat(deps),
    verifier: (cout) => verifierBudgetChat(cout, deps),
  };
}
