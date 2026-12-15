import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { notFound } from "@/lib/http";
import { MODE_TOP10_DEFAUT, MODES_TOP10, estModeTop10, type ModeTop10 } from "./types";

/**
 * Réglage par site de l'enregistrement du top 10 Google (modèle SeoSerpTop10Settings). Même forme que le réglage du relevé quotidien :
 * une LECTURE ne crée jamais de ligne (pas de ligne = mode « tous », `parDefaut: true`), l'écriture est validée strictement.
 */

export interface OptionsReglageTop10 {
  prisma?: PrismaClient;
}

export interface ReglageTop10 {
  siteId: string;
  mode: ModeTop10;
  /** Vrai quand le site n'a pas de ligne de réglage : le mode est celui par défaut. */
  parDefaut: boolean;
}

export const schemaReglageTop10 = z.strictObject({
  mode: z.enum(MODES_TOP10, { error: "Le mode doit être « tous », « prioritaires_et_chutes » ou « desactive »." }),
});
export type EntreeReglageTop10 = z.infer<typeof schemaReglageTop10>;

async function prismaParDefaut(): Promise<PrismaClient> {
  return (await import("@/lib/db")).prisma as unknown as PrismaClient;
}

async function verifierSite(db: PrismaClient, siteId: string): Promise<void> {
  const site = await db.site.findUnique({ where: { id: siteId }, select: { id: true } });
  if (!site) throw notFound("Site");
}

/** Une valeur inconnue en base (écrite par une autre version) est lue comme le mode par défaut, par prudence (on enregistre). */
function reglageDepuisLigne(siteId: string, ligne: { mode: string } | null): ReglageTop10 {
  if (!ligne) return { siteId, mode: MODE_TOP10_DEFAUT, parDefaut: true };
  return { siteId, mode: estModeTop10(ligne.mode) ? ligne.mode : MODE_TOP10_DEFAUT, parDefaut: false };
}

/** Réglage d'un site. Erreur 404 si le site n'existe pas. N'écrit jamais. */
export async function lireReglageTop10(siteId: string, opts: OptionsReglageTop10 = {}): Promise<ReglageTop10> {
  const db = opts.prisma ?? (await prismaParDefaut());
  await verifierSite(db, siteId);
  return reglageDepuisLigne(siteId, await db.seoSerpTop10Settings.findUnique({ where: { siteId }, select: { mode: true } }));
}

/**
 * Change le mode. Erreurs : ZodError (entrée invalide : champ inconnu, mode inconnu), 404 (site). Demander le mode par défaut sur un
 * site sans ligne ne crée rien (il y est déjà) ; sur un site avec une ligne, la ligne est mise à jour.
 */
export async function ecrireReglageTop10(siteId: string, input: unknown, opts: OptionsReglageTop10 = {}): Promise<ReglageTop10> {
  const { mode } = schemaReglageTop10.parse(input);
  const db = opts.prisma ?? (await prismaParDefaut());
  await verifierSite(db, siteId);
  const existante = await db.seoSerpTop10Settings.findUnique({ where: { siteId }, select: { id: true } });
  if (!existante && mode === MODE_TOP10_DEFAUT) return { siteId, mode, parDefaut: true };
  const ligne = await db.seoSerpTop10Settings.upsert({ where: { siteId }, create: { siteId, mode }, update: { mode }, select: { mode: true } });
  return reglageDepuisLigne(siteId, ligne);
}
