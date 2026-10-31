import { z } from "zod";
import { RECOMMENDATION_EFFORTS, RECOMMENDATION_KINDS, RECOMMENDATION_PRIORITIES, RECOMMENDATION_SOURCES } from "../superviseur/types";
import {
  AUTH_MODES,
  DEFAULT_API_UNTIL,
  NEVER_AUTO_APPROVED_KINDS,
  POLICY_LIMITS,
  VERIFIER_REASON_CODES,
  VERIFY_VERDICTS,
} from "./types";

/**
 * Schémas zod de l'autopilote : réglages (politique globale et par site) et verdict du vérificateur.
 * Les messages d'erreur sont en français (vouvoiement) : ils s'affichent tels quels dans les écrans de réglage.
 */

const intIn = (limit: { min: number; max: number }, label: string) =>
  z
    .number({ error: `${label} : un nombre est attendu.` })
    .int(`${label} : un nombre entier est attendu.`)
    .min(limit.min, `${label} : ${limit.min} au minimum.`)
    .max(limit.max, `${label} : ${limit.max} au maximum.`);

const usdIn = (limit: { min: number; max: number }, label: string) =>
  z
    .number({ error: `${label} : un montant est attendu.` })
    .min(limit.min, `${label} : ${limit.min} $ au minimum.`)
    .max(limit.max, `${label} : ${limit.max} $ au maximum.`);

/** Liste sans doublon d'une énumération ; peut être vide (rien n'est approuvé). */
function enumList<T extends readonly [string, ...string[]]>(values: T, label: string) {
  return z
    .array(z.enum(values, { error: `${label} : valeur inconnue.` }), { error: `${label} : une liste est attendue.` })
    .max(values.length, `${label} : trop de valeurs.`)
    .transform((list) => [...new Set(list)] as T[number][]);
}

/** Motif glob de chemin : texte court, sans retour à la ligne, sans « .. » ni chemin absolu. */
const globPattern = z
  .string({ error: "Un motif de chemin est attendu." })
  .trim()
  .min(1, "Un motif de chemin ne peut pas être vide.")
  .max(200, "Un motif de chemin est limité à 200 caractères.")
  .refine((s) => !/[\r\n\0]/.test(s), "Un motif de chemin tient sur une ligne.")
  .refine((s) => !s.split("/").includes(".."), "Un motif de chemin ne peut pas remonter dans les dossiers (« .. »).")
  .refine((s) => !s.startsWith("/") && !/^[a-z]:[\\/]/i.test(s), "Un motif de chemin est relatif à la racine du dépôt.");

const globList = (label: string, max = 100) =>
  z
    .array(globPattern, { error: `${label} : une liste est attendue.` })
    .max(max, `${label} : ${max} motifs au maximum.`)
    .transform((list) => [...new Set(list)]);

/** Page clé : chemin du site (« / », « /tarifs ») ou adresse http(s) complète (son hôte est contrôlé à l'enregistrement : `keyPagesForeignHostError`). */
const keyPage = z
  .string({ error: "Une page est attendue." })
  .trim()
  .min(1)
  .max(300)
  .refine((s) => (s.startsWith("/") && !s.startsWith("//")) || /^https?:\/\//i.test(s), "Une page clé est un chemin du site (/tarifs) ou une adresse http(s).");

const isoDay = z
  .string({ error: "Une date est attendue." })
  .regex(/^\d{4}-\d{2}-\d{2}$/, "La date doit avoir la forme AAAA-MM-JJ.")
  // Aller-retour : « 2026-02-31 » est lu par Date.parse comme un 3 mars ; seule une date réelle revient identique.
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "Cette date n'existe pas.");

const kindsList = enumList(RECOMMENDATION_KINDS, "Types d'action").refine(
  (list) => !list.some((k) => (NEVER_AUTO_APPROVED_KINDS as readonly string[]).includes(k)),
  "Les actions à faire vous-même ne peuvent jamais être approuvées automatiquement.",
);

/** Corps accepté pour modifier la politique GLOBALE (tous les champs facultatifs : modification partielle). */
export const globalPolicyPatchSchema = z
  .object({
    enabled: z.boolean({ error: "« enabled » doit être vrai ou faux." }),
    mergeEnabled: z.boolean({ error: "« mergeEnabled » doit être vrai ou faux." }),
    autoApproveKinds: kindsList,
    autoApproveSources: enumList(RECOMMENDATION_SOURCES, "Sources"),
    autoApprovePriorities: enumList(RECOMMENDATION_PRIORITIES, "Priorités"),
    autoApproveEfforts: enumList(RECOMMENDATION_EFFORTS, "Efforts"),
    maxApprovalsPerDay: intIn(POLICY_LIMITS.maxApprovalsPerDay, "Approbations par jour"),
    maxOpenPrs: intIn(POLICY_LIMITS.maxOpenPrs, "Propositions ouvertes"),
    maxMergesPerDay: intIn(POLICY_LIMITS.maxMergesPerDay, "Fusions par jour"),
    siteMonthlyBudgetUsd: usdIn(POLICY_LIMITS.monthlyBudgetUsd, "Budget IA mensuel par site"),
    monthlyBudgetUsd: usdIn(POLICY_LIMITS.monthlyBudgetUsd, "Budget IA mensuel (API)"),
    subscriptionMonthlyBudgetUsd: usdIn(POLICY_LIMITS.monthlyBudgetUsd, "Plafond mensuel (abonnement)"),
    authMode: z.enum(AUTH_MODES, { error: "Mode d'authentification inconnu." }),
    apiUntil: isoDay,
    weeklyAnalysis: z.boolean({ error: "« weeklyAnalysis » doit être vrai ou faux." }),
    weeklyAnalysisIntervalDays: intIn(POLICY_LIMITS.weeklyAnalysisIntervalDays, "Jours entre deux analyses"),
    protectedPaths: globList("Chemins protégés"),
    deployTimeoutMinutes: intIn(POLICY_LIMITS.deployTimeoutMinutes, "Attente du déploiement (minutes)"),
    postDeploySettleSeconds: intIn(POLICY_LIMITS.postDeploySettleSeconds, "Pause avant le contrôle en ligne (secondes)"),
    eventMinIntervalMinutes: intIn(POLICY_LIMITS.eventMinIntervalMinutes, "Délai entre deux passages sur événement (minutes)"),
  })
  .partial()
  .strict();
export type GlobalPolicyPatch = z.infer<typeof globalPolicyPatchSchema>;

/** Corps accepté pour modifier la surcharge d'UN SITE : `null` remet le champ en « hérite de la politique globale ». */
export const sitePolicyPatchSchema = z
  .object({
    enabled: z.boolean({ error: "« enabled » doit être vrai ou faux." }).nullable(),
    mergeEnabled: z.boolean({ error: "« mergeEnabled » doit être vrai ou faux." }).nullable(),
    autoApproveKinds: kindsList.nullable(),
    autoApproveSources: enumList(RECOMMENDATION_SOURCES, "Sources").nullable(),
    autoApprovePriorities: enumList(RECOMMENDATION_PRIORITIES, "Priorités").nullable(),
    autoApproveEfforts: enumList(RECOMMENDATION_EFFORTS, "Efforts").nullable(),
    maxApprovalsPerDay: intIn(POLICY_LIMITS.maxApprovalsPerDay, "Approbations par jour").nullable(),
    maxOpenPrs: intIn(POLICY_LIMITS.maxOpenPrs, "Propositions ouvertes").nullable(),
    maxMergesPerDay: intIn(POLICY_LIMITS.maxMergesPerDay, "Fusions par jour").nullable(),
    monthlyBudgetUsd: usdIn(POLICY_LIMITS.monthlyBudgetUsd, "Budget IA mensuel du site").nullable(),
    weeklyAnalysis: z.boolean({ error: "« weeklyAnalysis » doit être vrai ou faux." }).nullable(),
    protectedPaths: globList("Chemins protégés du dépôt").nullable(),
    editorialRulesPaths: globList("Fichiers de règles éditoriales", 20).nullable(),
    keyPages: z.array(keyPage, { error: "Pages clés : une liste est attendue." }).max(20, "Pages clés : 20 au maximum.").nullable(),
    deployWorkflow: z.string().trim().min(1).max(200).nullable(),
  })
  .partial()
  .strict();
export type SitePolicyPatch = z.infer<typeof sitePolicyPatchSchema>;

const hostOf = (host: string): string => host.trim().toLowerCase().replace(/^www\./, "");

/**
 * Le schéma ne connaît pas le domaine du site : ce contrôle complémentaire est appliqué là où le site est connu (enregistrement de la surcharge).
 * Renvoie un message français si une page clé est une adresse d'un autre hôte que celui du site (« www. » et la casse sont ignorés), sinon null.
 */
export function keyPagesForeignHostError(siteDomain: string, keyPages: readonly string[] | null | undefined): string | null {
  const wanted = hostOf(siteDomain.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/[/?#].*$/, ""));
  for (const entry of keyPages ?? []) {
    if (!/^https?:\/\//i.test(entry)) continue;
    let host: string;
    try {
      host = hostOf(new URL(entry).host);
    } catch {
      return `Pages clés : « ${entry.slice(0, 40)} » n'est pas une adresse valide.`;
    }
    if (host !== wanted) return `Pages clés : « ${entry.slice(0, 40)} » n'appartient pas au site (${wanted}). Indiquez un chemin du site (/tarifs) ou une adresse de ce site.`;
  }
  return null;
}

/** Date de bascule par défaut, rappelée pour les écrans. */
export const DEFAULT_API_UNTIL_DAY = DEFAULT_API_UNTIL;

const boundedText = (max: number) => z.string().transform((s) => s.trim().slice(0, max));

/**
 * Verdict du vérificateur : dernier message du run `PR_REVIEW`. Tolérant (texte borné, motifs inconnus ramenés à OTHER) mais STRICT sur
 * le point décisif : `verdict` doit valoir OK ou REFUS, sinon le rapport est rejeté. Un verdict OK qui porte un motif de refus est
 * traité comme REFUS (`normalizeVerifierReport`) : dans le doute, une personne décide.
 */
export const verifierReportSchema = z.object({
  verdict: z.enum(VERIFY_VERDICTS, { error: "« verdict » doit valoir OK ou REFUS." }),
  summary: boundedText(1_000).default(""),
  reasons: z
    .array(
      z.object({
        code: z
          .string()
          .transform((c) => ((VERIFIER_REASON_CODES as readonly string[]).includes(c) ? c : "OTHER") as (typeof VERIFIER_REASON_CODES)[number]),
        message: boundedText(500),
        file: boundedText(300).optional(),
        line: z.number().int().positive().optional(),
      }),
    )
    .max(30)
    .default([]),
  claims: z
    .array(z.object({ text: boundedText(300), source: boundedText(300).nullable().default(null) }))
    .max(50)
    .default([]),
});
export type VerifierReportInput = z.input<typeof verifierReportSchema>;

/** Verdict définitif : un « OK » assorti d'au moins un motif de refus devient « REFUS ». */
export function normalizeVerifierReport(report: z.infer<typeof verifierReportSchema>): z.infer<typeof verifierReportSchema> {
  if (report.verdict === "OK" && report.reasons.length > 0) return { ...report, verdict: "REFUS" };
  return report;
}
