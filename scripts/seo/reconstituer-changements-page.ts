import "dotenv/config";
// Reconstitue les changements de page classée (table RankedPageChange) à partir des relevés de positions DÉJÀ enregistrés (SeoRankCheck.url).
// Sans --execute : simulation seule (rien n'est écrit), affiche le bilan. Idempotent : relancé, il ne crée rien de plus.
//   Commande :  npx tsx scripts/seo/reconstituer-changements-page.ts --execute
//   Options  :  --site=<id du site>
// Ne lit jamais la colonne « results » des relevés et ne fait aucun appel réseau ni aucune dépense.
import { reconstituerChangementsPage } from "@/lib/seo/ranked-page-change";
import { prisma } from "@/lib/db";

const arg = (nom: string): string | null => {
  const prefixe = `--${nom}=`;
  const trouve = process.argv.find((a) => a.startsWith(prefixe));
  return trouve ? trouve.slice(prefixe.length) : null;
};

const execute = process.argv.includes("--execute");

// Pas d'« await » au niveau racine : tsx compile ce fichier en CommonJS (package.json sans "type": "module") et refuse alors de le lancer.
async function main(): Promise<void> {
  const bilan = await reconstituerChangementsPage({ db: prisma, siteId: arg("site"), seche: !execute });
  console.log(execute ? "Reconstitution exécutée." : "Simulation (ajoutez --execute pour écrire).");
  console.log(
    JSON.stringify(
      { series: bilan.series, changementsTrouves: bilan.changementsTrouves, crees: bilan.crees, misAJour: bilan.misAJour, dejaPresents: bilan.dejaPresents, supprimes: bilan.supprimes, erreurs: bilan.erreurs },
      null,
      2,
    ),
  );
  for (const c of bilan.aCreer) console.log(`${execute ? "créé" : "à créer"} : ${c.date} mot-clé ${c.keywordId} (${c.device}, lieu ${c.locationCode}) ${c.pageAvant} -> ${c.pageApres}`);
  for (const c of bilan.aSupprimer) console.log(`${execute ? "supprimé" : "à supprimer"} : ${c.date} mot-clé ${c.keywordId} (${c.device}, lieu ${c.locationCode}) ${c.pageAvant} -> ${c.pageApres}`);
  if (bilan.erreurs.length > 0) process.exitCode = 2;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
