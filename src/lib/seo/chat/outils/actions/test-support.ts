/**
 * Aides de test des outils d'action (lot 3) : vraie base SQLite temporaire (migrations appliquées) et contexte d'outil.
 * Ce fichier n'est importé que par les tests ; il ne fait rien à l'import.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ContexteOutil } from "../contrat";

export const HORLOGE_TEST = new Date("2026-12-12T12:00:00.000Z");

export interface BaseTemporaire {
  /** Module `@/lib/db` monté sur la base temporaire. */
  db: typeof import("@/lib/db");
  nettoyer(): Promise<void>;
}


/**
 * Base « modèle » migrée UNE seule fois par machine et par jeu de migrations (nom des dossiers de `prisma/migrations`), puis copiée pour chaque
 * fichier de test : évite ~110 s de migrations par fichier sur une machine chargée. Écriture atomique (copie puis renommage) : deux fichiers de
 * test lancés en parallèle ne se marchent pas dessus.
 */
function baseModele(): string {
  const migrations = join(process.cwd(), "prisma", "migrations");
  const empreinte = createHash("sha1").update(readdirSync(migrations).sort().join("|")).digest("hex").slice(0, 12);
  const modele = join(tmpdir(), `mc-chat-modele-${empreinte}.db`);
  if (existsSync(modele)) return modele;
  const travail = mkdtempSync(join(tmpdir(), "mc-chat-modele-travail-"));
  try {
    const fichier = join(travail, "modele.db");
    const url = "file:" + fichier.split("\\").join("/");
    execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
      env: { ...process.env, DATABASE_URL: url },
      stdio: "pipe",
    });
    const temporaire = `${modele}.${process.pid}.tmp`;
    copyFileSync(fichier, temporaire);
    renameSync(temporaire, modele);
  } finally {
    rmSync(travail, { recursive: true, force: true });
  }
  return modele;
}

/**
 * Crée une base SQLite temporaire, y applique les migrations et monte `@/lib/db` dessus.
 * À appeler dans `beforeAll` AVANT tout import dynamique d'un service qui utilise `@/lib/db` (même mécanique que `store.integration.test.ts`).
 */
export async function monterBaseTemporaire(prefixe: string): Promise<BaseTemporaire> {
  const dir = mkdtempSync(join(tmpdir(), `${prefixe}-`));
  const fichier = join(dir, "test.db");
  const url = "file:" + fichier.split("\\").join("/");
  process.env.DATABASE_URL = url;
  copyFileSync(baseModele(), fichier);
  const db = await import("@/lib/db");
  return {
    db,
    async nettoyer() {
      await db.prisma.$disconnect();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export interface OptionsContexte {
  siteId?: string | null;
  plafondConfirmeUsd?: number | null;
  /** Appel issu d'une confirmation de l'utilisateur. Par défaut : vrai si un plafond est fourni (même 0), faux sinon. */
  confirme?: boolean;
  maintenant?: () => Date;
}

/** Contexte d'outil de test (acteur CHAT), avec le vrai client Prisma de la base temporaire. */
export function contexteTest(prisma: ContexteOutil["prisma"], options: OptionsContexte = {}): ContexteOutil {
  return {
    prisma,
    maintenant: options.maintenant ?? (() => HORLOGE_TEST),
    conversationId: "conversation-test",
    acteur: "CHAT",
    siteId: options.siteId ?? null,
    plafondConfirmeUsd: options.plafondConfirmeUsd ?? null,
    confirme: options.confirme ?? options.plafondConfirmeUsd != null,
  };
}
