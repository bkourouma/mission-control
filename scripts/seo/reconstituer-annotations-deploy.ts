import "dotenv/config";
// Reconstitue les annotations « Mise en ligne » (type deploy) des pull requests DÉJÀ fusionnées des dépôts reliés aux sites.
// Sans --execute : simulation seule (rien n'est écrit, aucun fichier lu), affiche le bilan. Idempotent : relancé, il ne crée rien de plus.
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
  console.log(JSON.stringify({ sites: bilan.sites, examinees: bilan.examinees, creees: bilan.creees, dejaPresentes: bilan.dejaPresentes, erreurs: bilan.erreurs }, null, 2));
  for (const a of bilan.aCreer) console.log(`${execute ? "créée" : "à créer"} : ${a.date} ${a.depot}#${a.numero} ${a.titre}`);
  if (bilan.erreurs.length > 0) process.exitCode = 2;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
