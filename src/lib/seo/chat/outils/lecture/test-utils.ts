/**
 * Aides de TEST des outils de lecture (jamais importées par le code de production). Base SQLite temporaire migrée une seule fois
 * (modèle copié ensuite pour chaque fichier de test : un `prisma migrate deploy` par fichier serait trop lent).
 *
 * Usage typique :
 *   let base: BaseTest;
 *   beforeAll(async () => { base = await creerBaseTest("positions"); }, 120_000);
 *   afterAll(async () => { await base.fermer(); });
 *   const r = await appeler(lirePositions, { siteId: "…", limite: null }, base.contexte());
 *   expect(r.ok).toBe(true);
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PrismaClient } from "@/generated/prisma/client";
import { CHAT_ACTEUR, lancerOutil, type ContexteOutil, type OutilChat, type ResultatEchec, type ResultatExecution, type ResultatLancement } from "../contrat";

/** Horloge fixe des tests. */
export const MAINTENANT = new Date("2026-12-12T12:00:00.000Z");

/** Date relative à `MAINTENANT` : `ilYaJours(3)` = 3 jours avant. */
export const ilYaJours = (jours: number, depuis: Date = MAINTENANT): Date => new Date(depuis.getTime() - jours * 86_400_000);

/** Jour AAAA-MM-JJ relatif à `MAINTENANT`. */
export const jourIlYa = (jours: number): string => ilYaJours(jours).toISOString().slice(0, 10);

const toUrl = (fichier: string) => "file:" + fichier.split("\\").join("/");

/** Empreinte des migrations : un changement de schéma invalide le modèle de base. */
function empreinteMigrations(dossier: string): string {
  const h = createHash("sha1");
  for (const nom of readdirSync(dossier).sort()) {
    const chemin = join(dossier, nom);
    h.update(nom);
    if (statSync(chemin).isDirectory()) {
      for (const f of readdirSync(chemin).sort()) h.update(`${f}:${statSync(join(chemin, f)).size}`);
    }
  }
  return h.digest("hex").slice(0, 12);
}

/** Chemin d'une base SQLite migrée, prête à être copiée (créée au premier appel, partagée entre les fichiers de test). */
function cheminModele(): string {
  const migrations = join(process.cwd(), "prisma", "migrations");
  const modele = join(tmpdir(), `mc-chat-lecture-modele-${empreinteMigrations(migrations)}.db`);
  if (existsSync(modele)) return modele;
  const travail = mkdtempSync(join(tmpdir(), "mc-chat-lecture-build-"));
  try {
    const url = toUrl(join(travail, "modele.db"));
    execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
      env: { ...process.env, DATABASE_URL: url },
      stdio: "pipe",
    });
    try {
      renameSync(join(travail, "modele.db"), modele);
    } catch {
      // Un autre fichier de test l'a créé entre-temps : on l'utilise.
    }
  } finally {
    rmSync(travail, { recursive: true, force: true });
  }
  return modele;
}

export interface BaseTest {
  readonly prisma: PrismaClient;
  /** Contexte d'outil : horloge fixe, conversation générale (`siteId: null`) sauf `surcharge`. */
  contexte(surcharge?: Partial<Omit<ContexteOutil, "prisma">>): ContexteOutil;
  /** Ferme la base et supprime les fichiers temporaires. */
  fermer(): Promise<void>;
}

/** Crée une base temporaire migrée et vide, et branche `@/lib/db` dessus (import dynamique, après `DATABASE_URL`). */
export async function creerBaseTest(prefixe: string): Promise<BaseTest> {
  const dir = mkdtempSync(join(tmpdir(), `mc-chat-lecture-${prefixe}-`));
  mkdirSync(dir, { recursive: true });
  copyFileSync(cheminModele(), join(dir, "test.db"));
  process.env.DATABASE_URL = toUrl(join(dir, "test.db"));
  const db = await import("@/lib/db");
  const prisma = db.prisma;
  return {
    prisma,
    contexte: (surcharge = {}) => ({
      prisma,
      maintenant: () => MAINTENANT,
      conversationId: "conv-test",
      acteur: CHAT_ACTEUR,
      siteId: null,
      plafondConfirmeUsd: null,
      confirme: false,
      ...surcharge,
    }),
    fermer: async () => {
      await prisma.$disconnect();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/**
 * Valide les entrées avec le schéma de l'outil (donc TOUS les champs doivent être fournis, comme pour le modèle), vérifie le site
 * autorisé puis exécute. Renvoie le résultat brut de `executer`.
 */
export async function appeler(outil: OutilChat, entrees: unknown, contexte: ContexteOutil): Promise<ResultatExecution<unknown>> {
  const analyse = outil.schema.safeParse(entrees);
  if (!analyse.success) throw new Error(`Entrées invalides pour ${outil.nom} : ${analyse.error.message}`);
  return outil.executer(analyse.data, contexte);
}

/** Comme `appeler`, mais renvoie les données d'un résultat réussi (échoue le test sinon). */
export async function donneesDe<D = Record<string, unknown>>(outil: OutilChat, entrees: unknown, contexte: ContexteOutil): Promise<D> {
  const r = await appeler(outil, entrees, contexte);
  if (!r.ok) throw new Error(`${outil.nom} a échoué : ${r.code} ${r.message}`);
  return r.donnees as D;
}

/** Résultat d'un refus : échoue le test si l'outil a réussi. */
export async function echecDe(outil: OutilChat, entrees: unknown, contexte: ContexteOutil): Promise<ResultatEchec> {
  const r = await appeler(outil, entrees, contexte);
  if (r.ok) throw new Error(`${outil.nom} aurait dû échouer`);
  return r;
}

/** Passe par le chemin réel du moteur (`lancerOutil` : masquage, bornage, cadre) : pour contrôler la taille et l'absence de secret. */
export async function lancerComplet(outil: OutilChat, entrees: unknown, contexte: ContexteOutil): Promise<ResultatLancement> {
  return lancerOutil(outil, entrees, contexte, { tag: "TESTTAG1" });
}
