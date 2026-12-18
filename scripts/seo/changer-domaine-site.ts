import "dotenv/config";
// Change le domaine d'un site suivi et tout ce qui doit le suivre (source de formulaires, mots-clés, adresses de réglage), dans une
// seule transaction. L'historique n'est jamais réécrit ; la propriété Search Console n'est pas touchée.
// Sans --execute : simulation seule (rien n'est écrit), affiche ce qui serait fait. Idempotent : relancé, il ne refait rien.
//   Simulation :  npx tsx scripts/seo/changer-domaine-site.ts --site=<id du site> --de=<ancien domaine> --vers=<nouveau domaine>
//   Écriture   :  la même commande, suivie de --execute
//   Option     :  --portee=DOMAIN (ou SUBDOMAIN) pour changer la portée en même temps ; sans elle, la portée actuelle est gardée
// Ne fait aucun appel réseau ni aucune dépense. Notice : docs/seo/CHANGEMENT-DOMAINE-SITE.md
import { changerDomaineSite, type PorteeDomaine } from "@/lib/seo/changement-domaine";
import { prisma } from "@/lib/db";

const arg = (nom: string): string | null => {
  const prefixe = `--${nom}=`;
  const trouve = process.argv.find((a) => a.startsWith(prefixe));
  return trouve ? trouve.slice(prefixe.length) : null;
};

const execute = process.argv.includes("--execute");

// Pas d'« await » au niveau racine : tsx compile ce fichier en CommonJS (package.json sans "type": "module") et refuse alors de le lancer.
async function main(): Promise<void> {
  const siteId = arg("site");
  const ancien = arg("de");
  const nouveau = arg("vers");
  const porteeTexte = arg("portee");
  if (!siteId || !ancien || !nouveau) {
    console.error("Trois options sont obligatoires : --site=<id du site> --de=<ancien domaine> --vers=<nouveau domaine>");
    process.exitCode = 2;
    return;
  }
  if (porteeTexte !== null && porteeTexte !== "DOMAIN" && porteeTexte !== "SUBDOMAIN") {
    console.error("--portee accepte DOMAIN ou SUBDOMAIN.");
    process.exitCode = 2;
    return;
  }
  const bilan = await changerDomaineSite({ db: prisma, siteId, ancien, nouveau, portee: porteeTexte as PorteeDomaine | null, seche: !execute });

  if (bilan.site) console.log(`Site : ${bilan.site.nom} (${bilan.site.id}), domaine actuel ${bilan.site.domaineAvant}, portée ${bilan.site.porteeAvant}`);
  for (const refus of bilan.refus) console.log(`REFUS : ${refus}`);
  for (const op of bilan.operations) console.log(`${bilan.ecrit ? "fait" : "à faire"} : ${op.cible}, ${op.lignes} ligne(s) : ${op.detail}`);
  for (const avertissement of bilan.avertissements) console.log(`À savoir : ${avertissement}`);

  if (bilan.refus.length > 0) {
    console.log("Rien n'a été écrit.");
    process.exitCode = 2;
  } else if (bilan.ecrit) console.log("Changement de domaine écrit.");
  else if (bilan.operations.length === 0) console.log("Rien à écrire.");
  else console.log("Simulation : rien n'a été écrit (ajoutez --execute pour écrire).");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
