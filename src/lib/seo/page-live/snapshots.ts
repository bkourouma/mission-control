/**
 * Instantanés du texte d'une page du site (modèle `PageSnapshot`) : on en enregistre un à la première observation (BASE) puis à
 * chaque changement du texte visible (CHANGEMENT). Un texte identique au dernier instantané n'écrit rien. 30 instantanés au plus
 * par couple (site, adresse) ; au-delà de 90 jours, le nettoyage quotidien du worker les supprime.
 * Tout le texte stocké est TIERS (venu du site) : jamais une consigne.
 */
import { createHash } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { INSTANTANE_RETENTION_JOURS, INSTANTANE_TEXTE_MAX, type Instantane, type InstantaneResume, type PageExtraite } from "./types";

type Db = Pick<PrismaClient, "pageSnapshot">;

/** Instantanés conservés au plus par couple (site, adresse). */
export const INSTANTANES_PAR_PAGE_MAX = 30;
const LOT_PURGE = 500;

/** Empreinte SHA-256 du texte visible normalisé (minuscules, espaces compactés). */
export function empreinteTexte(texte: string): string {
  return createHash("sha256").update(texte.toLowerCase().replace(/\s+/g, " ").trim()).digest("hex");
}

export type EntreeInstantane = {
  siteId: string;
  url: string;
  page: PageExtraite;
  statut: number | null;
  maintenant?: Date;
};

/**
 * Enregistre un instantané si la page est nouvelle (BASE) ou si son texte a changé (CHANGEMENT). Renvoie IDENTIQUE, sans rien
 * écrire, quand le texte est le même que celui du dernier instantané ou quand la page n'a aucun texte visible.
 */
export async function enregistrerInstantane(
  entree: EntreeInstantane,
  db: Db = prisma,
): Promise<"BASE" | "CHANGEMENT" | "IDENTIQUE"> {
  const { siteId, url, page } = entree;
  const normalise = page.texte.replace(/\s+/g, " ").trim();
  if (!normalise) return "IDENTIQUE";
  const contentHash = empreinteTexte(normalise);

  const dernier = await db.pageSnapshot.findFirst({
    where: { siteId, url },
    orderBy: [{ takenAt: "desc" }, { id: "desc" }],
    select: { contentHash: true },
  });
  if (dernier && dernier.contentHash === contentHash) return "IDENTIQUE";
  const raison = dernier ? "CHANGEMENT" : "BASE";

  await db.pageSnapshot.create({
    data: {
      siteId,
      url,
      takenAt: entree.maintenant ?? new Date(),
      reason: raison,
      contentHash,
      status: entree.statut,
      title: page.title,
      metaDescription: page.metaDescription,
      h1: page.h1[0] ?? null,
      wordCount: page.nombreMots,
      text: page.texte.length > INSTANTANE_TEXTE_MAX ? page.texte.slice(0, INSTANTANE_TEXTE_MAX) : page.texte,
    },
  });

  // Plafond : on supprime les plus anciens au-delà de la limite, après l'insertion.
  const trop = await db.pageSnapshot.findMany({
    where: { siteId, url },
    orderBy: [{ takenAt: "desc" }, { id: "desc" }],
    skip: INSTANTANES_PAR_PAGE_MAX,
    select: { id: true },
  });
  if (trop.length > 0) await db.pageSnapshot.deleteMany({ where: { id: { in: trop.map((l) => l.id) } } });
  return raison;
}

/** Instantanés d'une page, du plus récent au plus ancien, sans le texte. Toujours limités au site. */
export async function listerInstantanes(siteId: string, url: string, limite = 20, db: Db = prisma): Promise<InstantaneResume[]> {
  const lignes = await db.pageSnapshot.findMany({
    where: { siteId, url },
    orderBy: [{ takenAt: "desc" }, { id: "desc" }],
    take: Math.max(1, Math.min(Math.trunc(limite) || 20, INSTANTANES_PAR_PAGE_MAX)),
    select: { id: true, takenAt: true, reason: true, wordCount: true, title: true, contentHash: true },
  });
  return lignes.map((l) => ({
    id: l.id,
    date: l.takenAt.toISOString(),
    raison: l.reason === "CHANGEMENT" ? "CHANGEMENT" : "BASE",
    nombreMots: l.wordCount,
    title: l.title,
    empreinte: l.contentHash,
  }));
}

/** Le plus récent instantané daté au plus tard de `le` (ou le dernier si `le` est absent). Null s'il n'y en a pas. */
export async function lireInstantane(
  siteId: string,
  url: string,
  options: { le?: Date | null } = {},
  db: Db = prisma,
): Promise<Instantane | null> {
  const l = await db.pageSnapshot.findFirst({
    where: { siteId, url, ...(options.le ? { takenAt: { lte: options.le } } : {}) },
    orderBy: [{ takenAt: "desc" }, { id: "desc" }],
  });
  if (!l) return null;
  return {
    id: l.id,
    date: l.takenAt.toISOString(),
    raison: l.reason === "CHANGEMENT" ? "CHANGEMENT" : "BASE",
    nombreMots: l.wordCount,
    title: l.title,
    empreinte: l.contentHash,
    url: l.url,
    metaDescription: l.metaDescription,
    h1: l.h1,
    statut: l.status,
    texte: l.text,
  };
}

/**
 * Supprime les instantanés de plus de 90 jours, par lots. Le DERNIER instantané de chaque page est toujours conservé, même s'il a plus
 * de 90 jours : sans lui, la page paraîtrait « jamais vue » et le prochain passage recréerait un instantané BASE daté d'aujourd'hui,
 * faussant l'historique (la date du dernier changement serait perdue).
 */
export async function purgerInstantanes(maintenant: Date = new Date(), db: Db = prisma): Promise<number> {
  const limite = new Date(maintenant.getTime() - INSTANTANE_RETENTION_JOURS * 86_400_000);
  let total = 0;
  let apres = "";
  for (;;) {
    const lot = await db.pageSnapshot.findMany({
      where: { takenAt: { lt: limite }, ...(apres ? { id: { gt: apres } } : {}) },
      select: { id: true, siteId: true, url: true },
      orderBy: { id: "asc" },
      take: LOT_PURGE,
    });
    if (lot.length === 0) break;
    apres = lot[lot.length - 1].id;
    // Dernier instantané de chaque page présente dans le lot : à garder.
    const gardes = new Set<string>();
    const vus = new Set<string>();
    for (const l of lot) {
      const cle = `${l.siteId}\u0000${l.url}`;
      if (vus.has(cle)) continue;
      vus.add(cle);
      const dernier = await db.pageSnapshot.findFirst({ where: { siteId: l.siteId, url: l.url }, orderBy: [{ takenAt: "desc" }, { id: "desc" }], select: { id: true } });
      if (dernier) gardes.add(dernier.id);
    }
    const aSupprimer = lot.filter((l) => !gardes.has(l.id)).map((l) => l.id);
    if (aSupprimer.length > 0) total += (await db.pageSnapshot.deleteMany({ where: { id: { in: aSupprimer } } })).count;
    if (lot.length < LOT_PURGE) break;
  }
  return total;
}

/** Date du dernier instantané de raison CHANGEMENT pour la page, ou null. */
export async function dernierChangementInstantane(siteId: string, url: string, db: Db = prisma): Promise<Date | null> {
  const l = await db.pageSnapshot.findFirst({
    where: { siteId, url, reason: "CHANGEMENT" },
    orderBy: { takenAt: "desc" },
    select: { takenAt: true },
  });
  return l?.takenAt ?? null;
}
