import type { SeoAlertRule } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import {
  MAX_ALERT_RULES_PER_SITE,
  alertRuleCreateSchema,
  alertRuleUpdateSchema,
  canAddAlertRule,
  type AlertRuleCondition,
  type AlertRuleDevice,
  type AlertRuleTarget,
  type SeoAlertRuleDto,
} from "./types";

/**
 * Administration des règles d'alerte personnalisées d'un site : liste, création (10 au plus, actives ou non), modification,
 * suppression. Toute opération vérifie que la règle (et le mot-clé visé) appartient bien au site.
 * Un mot-clé appartient au site quand `SeoKeyword.seoSiteId` vaut l'identifiant du site : c'est le seul rattachement lu par le
 * moteur. Un mot-clé hérité pas encore rattaché (seoSiteId vide) est refusé tant qu'il n'a pas été rattaché au site.
 */

async function assertSiteExists(siteId: string): Promise<void> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
  if (!site) throw notFound("Site");
}

export function toRuleDto(row: SeoAlertRule): SeoAlertRuleDto {
  return {
    id: row.id,
    siteId: row.siteId,
    name: row.name,
    target: row.target as AlertRuleTarget,
    keywordId: row.keywordId,
    tag: row.tag,
    condition: row.condition as AlertRuleCondition,
    threshold: row.threshold,
    device: (row.device as AlertRuleDevice | null) ?? null,
    enabled: row.enabled,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function assertKeywordOfSite(siteId: string, keywordId: string): Promise<void> {
  const keyword = await prisma.seoKeyword.findFirst({ where: { id: keywordId, seoSiteId: siteId }, select: { id: true } });
  if (!keyword) throw new HttpError(400, "Ce mot-clé n'appartient pas à ce site.");
}

async function findRule(siteId: string, ruleId: string): Promise<SeoAlertRule> {
  const rule = await prisma.seoAlertRule.findFirst({ where: { id: ruleId, siteId } });
  if (!rule) throw notFound("Règle");
  return rule;
}

/** Règles du site, les plus anciennes d'abord. 404 si le site n'existe pas. */
export async function listAlertRules(siteId: string): Promise<SeoAlertRuleDto[]> {
  await assertSiteExists(siteId);
  const rows = await prisma.seoAlertRule.findMany({ where: { siteId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  return rows.map(toRuleDto);
}

/** Crée une règle. 409 au-delà de 10 règles par site ; 400 si le mot-clé n'est pas celui du site. */
export async function createAlertRule(siteId: string, input: unknown): Promise<SeoAlertRuleDto> {
  const data = alertRuleCreateSchema.parse(input);
  await assertSiteExists(siteId);
  if (data.target === "keyword") await assertKeywordOfSite(siteId, data.keywordId as string);
  const existing = await prisma.seoAlertRule.count({ where: { siteId } });
  if (!canAddAlertRule(existing)) throw new HttpError(409, `Vous avez atteint la limite de ${MAX_ALERT_RULES_PER_SITE} règles par site.`);
  const row = await prisma.seoAlertRule.create({
    data: {
      siteId,
      name: data.name,
      target: data.target,
      keywordId: data.target === "keyword" ? (data.keywordId ?? null) : null,
      tag: data.target === "tag" ? (data.tag ?? null) : null,
      condition: data.condition,
      threshold: data.threshold,
      device: data.device ?? null,
      enabled: data.enabled,
    },
  });
  return toRuleDto(row);
}

/**
 * Modifie une règle (partiel). 404 si elle n'appartient pas au site. Changer de cible exige de fournir le champ de la nouvelle
 * cible ; une cible inchangée refuse le champ de l'autre cible. Le mot-clé est revérifié dès qu'il est fourni.
 */
export async function updateAlertRule(siteId: string, ruleId: string, input: unknown): Promise<SeoAlertRuleDto> {
  const patch = alertRuleUpdateSchema.parse(input);
  await assertSiteExists(siteId);
  const current = await findRule(siteId, ruleId);
  const target = (patch.target ?? current.target) as AlertRuleTarget;
  if (patch.target && patch.target !== current.target) {
    if (target === "keyword" && !patch.keywordId) throw new HttpError(400, "Choisissez un mot-clé.");
    if (target === "tag" && !patch.tag) throw new HttpError(400, "Choisissez une étiquette.");
  }
  if (target === "keyword" && patch.tag) throw new HttpError(400, "Une règle sur un mot-clé n'a pas d'étiquette.");
  if (target === "tag" && patch.keywordId) throw new HttpError(400, "Une règle sur une étiquette n'a pas de mot-clé.");
  // Effacer le champ de la cible laisserait une règle orpheline que le moteur ignorerait en silence.
  if (target === "keyword" && patch.keywordId === null) throw new HttpError(400, "Choisissez un mot-clé.");
  if (target === "tag" && patch.tag === null) throw new HttpError(400, "Choisissez une étiquette.");
  if (target === "keyword" && patch.keywordId) await assertKeywordOfSite(siteId, patch.keywordId);

  const data: Record<string, unknown> = {};
  if (patch.name !== undefined) data.name = patch.name;
  if (patch.condition !== undefined) data.condition = patch.condition;
  if (patch.threshold !== undefined) data.threshold = patch.threshold;
  if (patch.device !== undefined) data.device = patch.device;
  if (patch.enabled !== undefined) data.enabled = patch.enabled;
  if (patch.target !== undefined) {
    data.target = patch.target;
    data.keywordId = target === "keyword" ? patch.keywordId : null;
    data.tag = target === "tag" ? patch.tag : null;
  } else {
    if (patch.keywordId !== undefined) data.keywordId = patch.keywordId;
    if (patch.tag !== undefined) data.tag = patch.tag;
  }
  const row = await prisma.seoAlertRule.update({ where: { id: ruleId }, data });
  return toRuleDto(row);
}

/** Supprime la règle ; les alertes déjà créées restent (leur règle passe à null). 404 si elle n'appartient pas au site. */
export async function deleteAlertRule(siteId: string, ruleId: string): Promise<void> {
  await assertSiteExists(siteId);
  await findRule(siteId, ruleId);
  await prisma.seoAlertRule.delete({ where: { id: ruleId } });
}
