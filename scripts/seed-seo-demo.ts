import "dotenv/config";
import { resolve } from "node:path";

/**
 * Jeu de démonstration du module SEO (sites « Démo Immobilier » et « Démo Vide », dossier « Démonstration »).
 *   npx tsx scripts/seed-seo-demo.ts          → crée le jeu (le recrée à l'identique s'il existe déjà)
 *   npx tsx scripts/seed-seo-demo.ts --clear  → retire UNIQUEMENT ce que ce script a créé
 * Aucun appel réseau. Refuse de tourner en production. Documentation : docs/seo/JEU-DEMONSTRATION-SEO.md.
 */

/** Chemin lisible de la base visée (« file:./data/x.db » → chemin absolu). */
function describeDatabase(url: string): string {
  if (!url.startsWith("file:")) return url;
  const path = url.slice("file:".length);
  return resolve(process.cwd(), path);
}

async function main(): Promise<number> {
  if (process.env.NODE_ENV === "production") {
    console.error("Refusé : le jeu de démonstration SEO ne s'exécute jamais avec NODE_ENV=production.");
    return 1;
  }
  const clear = process.argv.includes("--clear");
  // Imports dynamiques APRÈS le contrôle : la connexion à la base n'est ouverte qu'une fois la production écartée.
  const { getEnv } = await import("@/lib/env");
  console.log(`Base visée : ${describeDatabase(getEnv().DATABASE_URL)}`);
  const { prisma } = await import("@/lib/db");
  const { clearSeoDemo, seedSeoDemo } = await import("./seed-seo-demo/seed");
  try {
    if (clear) {
      const r = await clearSeoDemo();
      console.log(`Jeu de démonstration SEO retiré : ${r.sites} site(s), ${r.keywords} mot(s)-clé(s), ${r.metrics} métrique(s) en cache${r.folder ? ", dossier « Démonstration »" : ""}.`);
    } else {
      const started = Date.now();
      const r = await seedSeoDemo();
      console.log(`Jeu de démonstration SEO créé en ${Math.round((Date.now() - started) / 1000)} s : /seo/${r.richSiteId} (riche) et /seo/${r.emptySiteId} (presque vide).`);
      for (const [name, value] of Object.entries(r.counts)) console.log(`  ${name.padEnd(28)} ${value}`);
    }
    return 0;
  } finally {
    await prisma.$disconnect();
  }
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err instanceof Error ? (err.stack ?? err.message) : err);
    process.exit(1);
  },
);
