import "dotenv/config";
// Reconstitue les annotations « Mise en ligne » (type deploy) des pull requests DÉJÀ fusionnées des dépôts reliés aux sites.
// Les PR qui ne changent aucune page (dépendances, documentation du dépôt, intégration continue, tests) sont écartées et listées.
// Sans --execute : simulation seule (rien n'est écrit), affiche exactement ce que l'exécution fera. Idempotent : relancé, il ne crée rien de plus.
//   Commande :  npx tsx scripts/seo/reconstituer-annotations-deploy.ts --execute
//   Options  :  --site=<id du site>  --depuis=AAAA-MM-JJ (défaut : il y a 365 jours)  --max=<n par site> (défaut 200)
// Nécessite GITHUB_TOKEN (lecture des pull requests). Ne fait aucune écriture sur GitHub.
import { reconstituerAnnotationsDeploiement } from "@/lib/seo/annotations/reconstitution-pr";
import { prisma } from "@/lib/db";

const arg = (nom: string): string | null => {
  const prefixe = `--${nom}=`;
  const trouve = process.argv.find((a) => a.startsWith(prefixe));
  return trouve ? trouve.slice(prefixe.length) : null;
};

const depuisBrut = arg("depuis");
const depuis = depuisBrut ? new Date(`${depuisBrut}T00:00:00Z`) : new Date(Date.now() - 365 * 86_400_000);
const max = arg("max") ? Number(arg("max")) : 200;
if (Number.isNaN(depuis.getTime()) || !Number.isInteger(max) || max <= 0) {
  console.error("Arguments invalides : --depuis=AAAA-MM-JJ et --max=<entier positif>.");
  process.exit(1);
}
const execute = process.argv.includes("--execute");

// Pas d'« await » au niveau racine : tsx compile ce fichier en CommonJS (package.json sans "type": "module") et refuse alors de le lancer.
async function main(): Promise<void> {
  const bilan = await reconstituerAnnotationsDeploiement({ siteId: arg("site"), depuis, maxParSite: max, seche: !execute });
  console.log(execute ? "Reconstitution exécutée." : "Simulation (ajoutez --execute pour écrire).");
  const ecarteesParRaison: Record<string, number> = {};
  for (const e of bilan.ecartees) ecarteesParRaison[e.raison] = (ecarteesParRaison[e.raison] ?? 0) + 1;
  console.log(
    JSON.stringify(
      { sites: bilan.sites, examinees: bilan.examinees, aCreer: execute ? 0 : bilan.aCreer.length, creees: bilan.creees, dejaPresentes: bilan.dejaPresentes, ecartees: bilan.ecartees.length, ecarteesParRaison, erreurs: bilan.erreurs },
      null,
      2,
    ),
  );
  for (const a of bilan.aCreer) console.log(`${execute ? "créée" : "à créer"} : ${a.date} ${a.depot}#${a.numero} ${a.titre}`);
  // PR sans effet sur les pages (dépendances, documentation du dépôt, intégration continue, tests) : jamais annotées.
  for (const e of bilan.ecartees) console.log(`écartée (${e.raison}) : ${e.date} ${e.depot}#${e.numero} ${e.titre}`);
  if (bilan.erreurs.length > 0) process.exitCode = 2;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
