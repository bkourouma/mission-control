import { roundUsd } from "@/lib/dataforseo/config";
import {
  DEFAULT_AI_MONTHLY_CAP_USD,
  MAX_AI_MONTHLY_CAP_USD,
  type AiSpendEntry,
  type AiSpendLedger,
  type AiSpendLevel,
  type AiSpendStatus,
} from "./types";

/**
 * Compteur de dépense IA mensuel et plafond réglable, adossés aux modèles Prisma `SeoAiSpend` (une ligne par appel)
 * et `SeoAiSettings` (ligne unique, id = 1). Aucune dépendance au client IA : c'est lui qui importe ce module.
 */

/** Part du plafond à partir de laquelle on avertit. */
const WARNING_RATIO = 0.8;

/** Identifiant de la ligne unique de réglages. */
const SETTINGS_ID = 1;

/** Réglage invalide (message en français, sans secret). */
export class AiSettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiSettingsError";
  }
}

/** Interface structurelle minimale du client Prisma : ne dépend pas du client généré, donc simulable dans les tests. */
export interface AiSpendDb {
  seoAiSpend: {
    aggregate(args: { where: { month: string }; _sum: { costUsd: true } }): Promise<{ _sum: { costUsd: number | null } }>;
    groupBy(args: {
      by: ["usage"];
      where: { month: string };
      _sum: { costUsd: true };
      _count: { _all: true };
    }): Promise<Array<{ usage: string; _sum: { costUsd: number | null }; _count: { _all: number } }>>;
    create(args: {
      data: {
        month: string;
        usage: string;
        model: string;
        inputTokens: number;
        outputTokens: number;
        cachedTokens: number;
        costUsd: number;
        costSource: string;
        generationId: string | null;
        documentId: string | null;
        siteId: string | null;
      };
    }): Promise<unknown>;
  };
  seoAiSettings: {
    findUnique(args: { where: { id: number } }): Promise<{ monthlyCapUsd: number } | null>;
    upsert(args: {
      where: { id: number };
      create: { id: number; monthlyCapUsd: number };
      update: { monthlyCapUsd: number };
    }): Promise<{ monthlyCapUsd: number }>;
  };
}

/** Client Prisma partagé du dashboard, importé à la première utilisation seulement. */
async function sharedDb(): Promise<AiSpendDb> {
  return (await import("@/lib/db")).prisma as unknown as AiSpendDb;
}

/** Mois AAAA-MM en UTC. */
export function currentMonth(now: Date = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Vrai pour un mois au format AAAA-MM (01 à 12). */
export function isValidMonth(m: string): boolean {
  return typeof m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
}

/** Niveau d'alerte : « warning » dès 80 % du plafond, « reached » dès 100 % (plafond nul ou négatif : « reached »). */
export function aiSpendLevel(spentUsd: number, capUsd: number): AiSpendLevel {
  if (!(capUsd > 0)) return "reached";
  if (spentUsd >= capUsd) return "reached";
  if (spentUsd >= capUsd * WARNING_RATIO) return "warning";
  return "ok";
}

/** Compteur adossé à Prisma. Sans argument : client partagé du dashboard. */
export function createPrismaAiSpendLedger(db?: AiSpendDb): AiSpendLedger {
  const client = async () => db ?? (await sharedDb());
  return {
    async monthTotal(month) {
      const res = await (await client()).seoAiSpend.aggregate({ where: { month }, _sum: { costUsd: true } });
      return roundUsd(res._sum.costUsd ?? 0);
    },
    async getCap() {
      const row = await (await client()).seoAiSettings.findUnique({ where: { id: SETTINGS_ID } });
      return row ? row.monthlyCapUsd : DEFAULT_AI_MONTHLY_CAP_USD;
    },
    async record(entry: AiSpendEntry) {
      await (await client()).seoAiSpend.create({
        data: {
          month: entry.month,
          usage: entry.usage,
          model: entry.model,
          inputTokens: entry.inputTokens,
          outputTokens: entry.outputTokens,
          cachedTokens: entry.cachedTokens,
          costUsd: entry.costUsd,
          costSource: entry.costSource,
          generationId: entry.generationId ?? null,
          documentId: entry.documentId ?? null,
          siteId: entry.siteId ?? null,
        },
      });
    },
  };
}

/** Dépense IA d'un mois (défaut : le mois courant) : total, plafond, reste, niveau, nombre d'appels, ventilation par usage. */
export async function getAiSpend(month?: string, db?: AiSpendDb): Promise<AiSpendStatus> {
  const m = month ?? currentMonth();
  if (!isValidMonth(m)) throw new Error("Le mois demandé est invalide : le format attendu est AAAA-MM (par exemple 2026-10).");
  const client = db ?? (await sharedDb());
  const [groups, capUsd] = await Promise.all([
    client.seoAiSpend.groupBy({ by: ["usage"], where: { month: m }, _sum: { costUsd: true }, _count: { _all: true } }),
    createPrismaAiSpendLedger(client).getCap(),
  ]);
  const byUsage: Record<string, number> = {};
  let total = 0;
  let callCount = 0;
  for (const g of groups) {
    const cost = g._sum.costUsd ?? 0;
    byUsage[g.usage] = roundUsd(cost);
    total += cost;
    callCount += g._count._all;
  }
  const spentUsd = roundUsd(total);
  return {
    month: m,
    spentUsd,
    capUsd,
    remainingUsd: roundUsd(Math.max(0, capUsd - spentUsd)),
    level: aiSpendLevel(spentUsd, capUsd),
    callCount,
    byUsage,
  };
}

/** Plafond mensuel enregistré (30 $ tant que rien n'a été réglé). */
export async function getAiMonthlyCap(db?: AiSpendDb): Promise<number> {
  return createPrismaAiSpendLedger(db).getCap();
}

/** Enregistre le plafond mensuel (dollars, arrondi au centime) et renvoie la valeur enregistrée. */
export async function setAiMonthlyCap(dollars: number, db?: AiSpendDb): Promise<number> {
  if (typeof dollars !== "number" || !Number.isFinite(dollars) || dollars <= 0 || dollars > MAX_AI_MONTHLY_CAP_USD) {
    throw new AiSettingsError(`Le plafond doit être un montant en dollars supérieur à 0 et au plus ${MAX_AI_MONTHLY_CAP_USD}.`);
  }
  const cap = Math.round(dollars * 100) / 100;
  if (cap <= 0) throw new AiSettingsError(`Le plafond doit être un montant en dollars supérieur à 0 et au plus ${MAX_AI_MONTHLY_CAP_USD}.`);
  const client = db ?? (await sharedDb());
  const row = await client.seoAiSettings.upsert({
    where: { id: SETTINGS_ID },
    create: { id: SETTINGS_ID, monthlyCapUsd: cap },
    update: { monthlyCapUsd: cap },
  });
  return row.monthlyCapUsd;
}
