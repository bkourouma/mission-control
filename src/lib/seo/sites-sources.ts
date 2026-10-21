import { explainGoogleError, listProperties, sharedGscClient, type GscClient } from "@/lib/gsc";
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import type { GscPropertiesResult, GscPropertyOption, UmamiWebsiteOption, UmamiWebsitesResult } from "@/lib/seo/sites-types";
import { listSites as listUmamiSites, sharedClient, type UmamiClient } from "@/lib/umami";

/**
 * Sources proposées dans le formulaire de site : propriétés Search Console et sites Umami.
 * Ces fonctions ne lèvent jamais : un service injoignable donne un message en français et la saisie libre reste possible.
 */

const isDomainProperty = (siteUrl: string) => siteUrl.startsWith("sc-domain:");

export async function listGscPropertyOptions(client?: GscClient | null): Promise<GscPropertiesResult> {
  let gsc: GscClient | null;
  try {
    gsc = client === undefined ? sharedGscClient() : client;
  } catch (err) {
    // Clé illisible : le message de parseCredentials ne recopie jamais le contenu de la clé.
    return { configured: true, properties: [], error: err instanceof HttpError ? err.message : "GSC_CREDENTIALS est illisible." };
  }
  if (!gsc) return { configured: false, properties: [], error: null };

  try {
    const properties: GscPropertyOption[] = (await listProperties(gsc))
      .filter((p) => p.permissionLevel !== "siteUnverifiedUser")
      .map((p) => ({ siteUrl: p.siteUrl, permissionLevel: p.permissionLevel ?? null }))
      .sort((a, b) => Number(isDomainProperty(b.siteUrl)) - Number(isDomainProperty(a.siteUrl)) || a.siteUrl.localeCompare(b.siteUrl));
    return { configured: true, properties, error: null };
  } catch (err) {
    return { configured: true, properties: [], error: err instanceof HttpError ? err.message : explainGoogleError(err, gsc.serviceAccount) };
  }
}

export async function listUmamiWebsiteOptions(client?: UmamiClient | null): Promise<UmamiWebsitesResult> {
  let umami: UmamiClient | null;
  try {
    umami = client === undefined ? sharedClient() : client;
  } catch (err) {
    return { configured: true, websites: [], error: err instanceof HttpError ? err.message : "La configuration d'Umami est illisible." };
  }
  if (!umami) return { configured: false, websites: [], error: null };

  try {
    const websites = await listUmamiSites(umami);
    // Si la base ne répond pas, la liste reste utile : on n'indique juste pas les sites déjà liés (le serveur refuse un doublon).
    const linked = await prisma.site
      .findMany({ where: { umamiWebsiteId: { in: websites.map((w) => w.id) } }, select: { id: true, umamiWebsiteId: true } })
      .catch(() => []);
    const siteOf = new Map(linked.map((s) => [s.umamiWebsiteId, s.id]));
    const options: UmamiWebsiteOption[] = websites.map((w) => ({ id: w.id, name: w.name, domain: w.domain, linkedSiteId: siteOf.get(w.id) ?? null }));
    return { configured: true, websites: options, error: null };
  } catch (err) {
    return { configured: true, websites: [], error: err instanceof HttpError ? err.message : "Umami n'a pas pu être lu." };
  }
}
