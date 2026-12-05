/**
 * Démonstration des réglages d'alertes et des règles personnalisées : un site fictif de vélos, tout en mémoire, propre à
 * chaque instance, sans réseau. Les méthodes sont des fonctions de fermeture (jamais `this`), car l'objet est étalé avec
 * d'autres accès. Les validations reprennent les schémas et la limite du contrat, avec les mêmes erreurs que le serveur.
 */
import { ApiError } from "@/lib/api-client";
import {
  DEFAULT_SITE_ALERT_SETTINGS,
  alertRuleCreateSchema,
  alertRuleUpdateSchema,
  canAddAlertRule,
  siteAlertSettingsUpdateSchema,
  type SeoAlertRuleDto,
  type SiteAlertSettings,
} from "@/lib/seo/alerts/types";
import type { AlertSettingsApi, AlertsDemoOptions, KeywordChoice } from "./api-types";
import { DEFAULT_ALERT_EMAIL_SETTINGS, alertEmailUpdateSchema, mergeEmailSettings, type AlertEmailSettings } from "@/lib/seo/alerts/email-logic";
import { RULE_LIMIT_MESSAGE } from "./rules-logic";

const SITE_ID = "demo-site";
const DAY = 86_400_000;

/** Les 8 mots-clés suivis proposés dans le formulaire d'une règle. */
const KEYWORDS: readonly KeywordChoice[] = [
  { id: "kw-velo-route", keyword: "velo route" },
  { id: "kw-velo-ville", keyword: "velo ville" },
  { id: "kw-velo-electrique", keyword: "velo electrique" },
  { id: "kw-casque-velo-ville", keyword: "casque velo ville" },
  { id: "kw-antivol-velo", keyword: "antivol velo" },
  { id: "kw-velo-gravel", keyword: "velo gravel" },
  { id: "kw-reparation-velo", keyword: "reparation velo" },
  { id: "kw-location-velo", keyword: "location velo" },
];

/** Les 4 étiquettes des mots-clés suivis. */
const TAGS: readonly string[] = ["prioritaire", "blog", "boutique", "local"];

const firstMessage = (issues: ReadonlyArray<{ message: string }>) => issues[0]?.message ?? "Données invalides.";

export function createDemoAlertSettingsApi(options?: Pick<AlertsDemoOptions, "now">): AlertSettingsApi {
  const now = options?.now ?? new Date();
  const iso = (daysAgo: number) => new Date(now.getTime() - daysAgo * DAY).toISOString();

  let settings: SiteAlertSettings = { ...DEFAULT_SITE_ALERT_SETTINGS };
  let email: AlertEmailSettings = { ...DEFAULT_ALERT_EMAIL_SETTINGS };
  let nextId = 4;
  let rules: SeoAlertRuleDto[] = [
    {
      id: "demo-rule-1", siteId: SITE_ID, name: "« velo route » perd 5 places", target: "keyword", keywordId: "kw-velo-route", tag: null,
      condition: "drop", threshold: 5, device: "mobile", enabled: true, createdAt: iso(30), updatedAt: iso(30),
    },
    {
      id: "demo-rule-2", siteId: SITE_ID, name: "Les prioritaires sortent du top 10", target: "tag", keywordId: null, tag: "prioritaire",
      condition: "leave_top", threshold: 10, device: null, enabled: true, createdAt: iso(21), updatedAt: iso(21),
    },
    {
      id: "demo-rule-3", siteId: SITE_ID, name: "Le blog gagne 3 places", target: "tag", keywordId: null, tag: "blog",
      condition: "gain", threshold: 3, device: "desktop", enabled: false, createdAt: iso(14), updatedAt: iso(7),
    },
  ];

  const copy = (r: SeoAlertRuleDto): SeoAlertRuleDto => ({ ...r });
  const find = (id: string) => rules.find((r) => r.id === id);
  const notFound = () => new ApiError(404, "Cette règle n'existe plus.");

  return {
    getSettings: async () => ({ ...settings }),

    saveSettings: async (update) => {
      const parsed = siteAlertSettingsUpdateSchema.safeParse(update);
      if (!parsed.success) throw new ApiError(400, firstMessage(parsed.error.issues));
      settings = { ...settings, ...parsed.data };
      return { ...settings };
    },

    getEmailSettings: async () => ({ ...email }),

    saveEmailSettings: async (update) => {
      const parsed = alertEmailUpdateSchema.safeParse(update);
      if (!parsed.success) throw new ApiError(400, firstMessage(parsed.error.issues));
      const merged = mergeEmailSettings(email, parsed.data);
      if ("error" in merged) throw new ApiError(400, merged.error);
      email = merged.value;
      return { ...email };
    },

    listRules: async () => rules.map(copy),

    createRule: async (input) => {
      const parsed = alertRuleCreateSchema.safeParse(input);
      if (!parsed.success) throw new ApiError(400, firstMessage(parsed.error.issues));
      if (!canAddAlertRule(rules.length)) throw new ApiError(409, RULE_LIMIT_MESSAGE);
      const v = parsed.data;
      if (v.target === "keyword" && !KEYWORDS.some((k) => k.id === v.keywordId)) throw new ApiError(400, "Ce mot-clé n'est pas suivi sur ce site.");
      const at = now.toISOString();
      const rule: SeoAlertRuleDto = {
        id: `demo-rule-${nextId++}`, siteId: SITE_ID, name: v.name, target: v.target,
        keywordId: v.target === "keyword" ? (v.keywordId ?? null) : null,
        tag: v.target === "tag" ? (v.tag ?? null) : null,
        condition: v.condition, threshold: v.threshold, device: v.device ?? null, enabled: v.enabled, createdAt: at, updatedAt: at,
      };
      rules = [...rules, rule];
      return copy(rule);
    },

    updateRule: async (ruleId, update) => {
      const current = find(ruleId);
      if (!current) throw notFound();
      const parsed = alertRuleUpdateSchema.safeParse(update);
      if (!parsed.success) throw new ApiError(400, firstMessage(parsed.error.issues));
      const v = parsed.data;
      const next: SeoAlertRuleDto = { ...current, updatedAt: now.toISOString() };
      if (v.name !== undefined) next.name = v.name;
      if (v.condition !== undefined) next.condition = v.condition;
      if (v.threshold !== undefined) next.threshold = v.threshold;
      if (v.device !== undefined) next.device = v.device;
      if (v.enabled !== undefined) next.enabled = v.enabled;
      // Une nouvelle cible vide l'autre champ, sauf si la requête le renseigne explicitement.
      if (v.target !== undefined) {
        next.target = v.target;
        next.keywordId = null;
        next.tag = null;
      }
      if (v.keywordId !== undefined) next.keywordId = v.keywordId;
      if (v.tag !== undefined) next.tag = v.tag;
      if (next.target === "keyword" && !next.keywordId) throw new ApiError(400, "Choisissez un mot-clé.");
      if (next.target === "tag" && !next.tag) throw new ApiError(400, "Choisissez une étiquette.");
      if (next.target === "keyword" && next.keywordId && !KEYWORDS.some((k) => k.id === next.keywordId)) {
        throw new ApiError(400, "Ce mot-clé n'est pas suivi sur ce site.");
      }
      rules = rules.map((r) => (r.id === ruleId ? next : r));
      return copy(next);
    },

    deleteRule: async (ruleId) => {
      if (!find(ruleId)) throw notFound();
      rules = rules.filter((r) => r.id !== ruleId);
    },

    listKeywordChoices: async () => KEYWORDS.map((k) => ({ ...k })),
    listTagChoices: async () => [...TAGS],
  };
}
