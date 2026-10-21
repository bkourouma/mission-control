import type { SiteAuditSettings } from "@/generated/prisma/client";
import { decryptJson, encryptJson } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { createScopeMatcher } from "./crawl-url";
import { DEFAULT_AUDIT_SETTINGS, auditSettingsUpdateSchema, type AuditSettingsDto } from "./types-settings";

/**
 * Réglages d'audit d'un site : passage entre la ligne de base (`SiteAuditSettings`) et le DTO des écrans, mise à jour validée,
 * identifiants HTTP chiffrés. Les identifiants ne sortent JAMAIS de ce fichier en clair, sauf par `loadCredentials` (en mémoire,
 * pour le robot) ; rien n'est journalisé.
 */

/** Décode une liste JSON de textes ; une valeur illisible ou d'un autre type donne une liste vide. */
function parseStringList(json: string): string[] {
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Liste d'adresses stockée en texte : une par ligne, lignes vides ignorées. */
function parseUrlLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
}

/** Ligne de base → DTO. `hasCredentials` seulement : la valeur chiffrée n'est jamais copiée. */
export function settingsRowToDto(row: SiteAuditSettings): AuditSettingsDto {
  return {
    frequency: row.frequency,
    hour: row.hour,
    minute: row.minute,
    weekday: row.weekday,
    bot: row.bot,
    requestsPerSecond: row.requestsPerSecond,
    maxPages: row.maxPages,
    renderJs: row.renderJs,
    sourceSite: row.sourceSite,
    sourceSitemap: row.sourceSitemap,
    sourceUrlList: row.sourceUrlList,
    urlList: parseUrlLines(row.urlList),
    includeRules: parseStringList(row.includeRules),
    excludeRules: parseStringList(row.excludeRules),
    stripParams: parseStringList(row.stripParams),
    hasCredentials: row.httpCredentials !== null,
    respectRobots: row.respectRobots,
    speedPages: parseStringList(row.speedPages),
  };
}

const siteNotFound = () => new HttpError(404, "Site introuvable.");

/** Réglages d'un site, ou les valeurs par défaut s'il n'en a pas encore. 404 si le site n'existe pas. */
export async function getAuditSettings(siteId: string): Promise<AuditSettingsDto> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, auditSettings: true } });
  if (!site) throw siteNotFound();
  return site.auditSettings ? settingsRowToDto(site.auditSettings) : { ...DEFAULT_AUDIT_SETTINGS };
}

/** Cohérence de l'état fusionné : sources, liste d'adresses, appartenance au domaine du site. */
function assertConsistent(dto: AuditSettingsDto, site: { id: string; domain: string; scope: Parameters<typeof createScopeMatcher>[0]["scope"]; scopeValue: string }): void {
  if (!dto.sourceSite && !dto.sourceSitemap && !dto.sourceUrlList) {
    throw new HttpError(400, "Choisissez au moins une source d'exploration : le site, le sitemap ou une liste d'adresses.");
  }
  if (dto.sourceUrlList && dto.urlList.length === 0) {
    throw new HttpError(400, "Indiquez au moins une adresse dans la liste, ou désactivez cette source.");
  }
  const matcher = createScopeMatcher(site);
  for (const [nom, liste] of [
    ["Dans la liste d'adresses", dto.urlList],
    ["Dans les pages de vitesse", dto.speedPages],
  ] as const) {
    const fautives = liste.filter((u) => !matcher.inDomain(u));
    if (fautives.length > 0) {
      const montrees = fautives.slice(0, 5).join(", ");
      const suite = fautives.length > 5 ? ` et ${fautives.length - 5} autre(s)` : "";
      const verbe = fautives.length === 1 ? "n'appartient pas" : "n'appartiennent pas";
      throw new HttpError(400, `${nom} : ${montrees}${suite} ${verbe} au domaine du site (${site.domain}).`);
    }
  }
}

/**
 * Met à jour les réglages (partiels). Valide par `auditSettingsUpdateSchema` (l'erreur zod remonte telle quelle : les routes la
 * traduisent en 400), fusionne avec l'état en base, revalide la cohérence de l'état fusionné, puis enregistre. `credentials` :
 * objet = remplace (chiffré), null = efface, clé absente = intact. Un site archivé reste modifiable.
 */
export async function updateAuditSettings(siteId: string, input: unknown): Promise<AuditSettingsDto> {
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { id: true, domain: true, scope: true, scopeValue: true, auditSettings: true },
  });
  if (!site) throw siteNotFound();

  const patch = auditSettingsUpdateSchema.parse(input);
  const { credentials, ...fields } = patch;
  const current = site.auditSettings ? settingsRowToDto(site.auditSettings) : { ...DEFAULT_AUDIT_SETTINGS };
  const defined = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  const merged: AuditSettingsDto = { ...current, ...defined };
  if (credentials === null) merged.hasCredentials = false;
  else if (credentials !== undefined) merged.hasCredentials = true;

  assertConsistent(merged, site);

  const data = {
    frequency: merged.frequency,
    hour: merged.hour,
    minute: merged.minute,
    weekday: merged.weekday,
    bot: merged.bot,
    requestsPerSecond: merged.requestsPerSecond,
    maxPages: merged.maxPages,
    renderJs: merged.renderJs,
    sourceSite: merged.sourceSite,
    sourceSitemap: merged.sourceSitemap,
    sourceUrlList: merged.sourceUrlList,
    urlList: merged.urlList.join("\n"),
    includeRules: JSON.stringify(merged.includeRules),
    excludeRules: JSON.stringify(merged.excludeRules),
    stripParams: JSON.stringify(merged.stripParams),
    respectRobots: merged.respectRobots,
    speedPages: JSON.stringify(merged.speedPages),
    ...(credentials === undefined ? {} : { httpCredentials: credentials === null ? null : encryptJson({ utilisateur: credentials.utilisateur, motDePasse: credentials.motDePasse }) }),
  };

  const row = await prisma.siteAuditSettings.upsert({ where: { siteId }, create: { siteId, ...data }, update: data });
  return settingsRowToDto(row);
}

/** Identifiants HTTP déchiffrés, EN MÉMOIRE seulement (pour le robot). Null s'il n'y en a pas. */
export async function loadCredentials(siteId: string): Promise<{ utilisateur: string; motDePasse: string } | null> {
  const row = await prisma.siteAuditSettings.findUnique({ where: { siteId }, select: { httpCredentials: true } });
  if (!row?.httpCredentials) return null;
  try {
    const v = decryptJson<{ utilisateur?: unknown; motDePasse?: unknown }>(row.httpCredentials);
    if (typeof v.utilisateur === "string" && typeof v.motDePasse === "string") return { utilisateur: v.utilisateur, motDePasse: v.motDePasse };
  } catch {
    // message volontairement générique ci-dessous : aucun détail du déchiffrement
  }
  throw new Error("Les identifiants HTTP enregistrés sont illisibles (clé de chiffrement modifiée ou données corrompues). Saisissez-les de nouveau dans les réglages d'audit.");
}

/** Copie des réglages à stocker dans `SiteAudit.settingsSnapshot` : `hasCredentials` seulement, jamais d'identifiants. */
export function buildSettingsSnapshot(dto: AuditSettingsDto): Record<string, unknown> {
  return {
    ...dto,
    urlList: [...dto.urlList],
    includeRules: [...dto.includeRules],
    excludeRules: [...dto.excludeRules],
    stripParams: [...dto.stripParams],
    speedPages: [...dto.speedPages],
  };
}
