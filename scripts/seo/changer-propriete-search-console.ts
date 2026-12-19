import "dotenv/config";
// Passe un site qui a changé de domaine à la propriété Search Console de son nouveau domaine, sans effacer l'historique importé.
// L'ancienne propriété reste lue en complément ; les pages déjà importées sont ramenées sous la nouvelle adresse.
// Sans --execute : simulation seule (rien n'est écrit), affiche ce qui serait fait. Relancé, il ne refait rien.
//   Simulation :  npx tsx scripts/seo/changer-propriete-search-console.ts --site=<id du site> --de=<propriété actuelle> --vers=<nouvelle propriété>
//   Écriture   :  la même commande, suivie de --execute
//   Option     :  --depuis=AAAA-MM-JJ, le jour où le nouveau domaine a été mis en ligne : la collecte suivante relit les deux propriétés
//                 à partir de ce jour (30 jours au plus). Sans elle, seuls les quatre derniers jours disponibles sont relus.
// Les propriétés s'écrivent comme dans Search Console : « https://exemple.com/ » (avec la barre finale) ou « sc-domain:exemple.com ».
// Un seul appel réseau, en lecture : la liste des propriétés que le compte de service peut lire. Aucune dépense.
// À lancer après scripts/seo/changer-domaine-site.ts. Notice : docs/seo/CHANGEMENT-DOMAINE-SITE.md
import { listProperties, sharedGscClient } from "@/lib/gsc";
import { prisma } from "@/lib/db";
import { changerProprieteSearchConsole, compterPagesAgregeesSousPrefixe, compterPagesSousPrefixe, reecrirePagesSousPrefixe } from "@/lib/seo/changement-propriete-gsc";
import { rebuildGscAggregates } from "@/lib/seo/gsc-aggregates";

const arg = (nom: string): string | null => {
  const prefixe = `--${nom}=`;
  const trouve = process.argv.find((a) => a.startsWith(prefixe));
  return trouve ? trouve.slice(prefixe.length) : null;
};

const execute = process.argv.includes("--execute");

// Pas d'« await » au niveau racine : tsx compile ce fichier en CommonJS (package.json sans "type": "module") et refuse alors de le lancer.
async function main(): Promise<void> {
  const siteId = arg("site");
  const ancienne = arg("de");
  const nouvelle = arg("vers");
  if (!siteId || !ancienne || !nouvelle) {
    console.error("Trois options sont obligatoires : --site=<id du site> --de=<propriété actuelle> --vers=<nouvelle propriété>");
    process.exitCode = 2;
    return;
  }
  const bilan = await changerProprieteSearchConsole({
    deps: {
      db: prisma,
      proprietesLisibles: async () => {
        const client = sharedGscClient();
        if (!client) return null;
        // « siteUnverifiedUser » : la propriété est connue du compte, mais il ne peut pas en lire les données.
        return (await listProperties(client)).filter((p) => p.permissionLevel !== "siteUnverifiedUser").map((p) => p.siteUrl);
      },
      compterPages: (id, prefixe) => compterPagesSousPrefixe(prisma, id, prefixe),
      compterPagesAgregees: (id, prefixe) => compterPagesAgregeesSousPrefixe(prisma, id, prefixe),
      reecrirePages: (id, ancienPrefixe, nouveauPrefixe) => reecrirePagesSousPrefixe(prisma, id, ancienPrefixe, nouveauPrefixe),
      reconstruireAgregats: async (id) => {
        await rebuildGscAggregates(id);
      },
    },
    siteId,
    ancienne,
    nouvelle,
    depuis: arg("depuis"),
    seche: !execute,
  });

  if (bilan.site)
    console.log(
      `Site : ${bilan.site.nom} (${bilan.site.id}), domaine ${bilan.site.domaine}, propriété actuelle ${bilan.site.proprieteAvant ?? "aucune"}${bilan.site.ancienneAvant ? `, ancienne propriété lue en complément ${bilan.site.ancienneAvant}` : ""}${bilan.site.relectureAvant ? `, relecture en attente depuis le ${bilan.site.relectureAvant}` : ""}`,
    );
  for (const refus of bilan.refus) console.log(`REFUS : ${refus}`);
  for (const op of bilan.operations) console.log(`${bilan.ecrit ? "fait" : "à faire"} : ${op.cible}, ${op.lignes} ligne(s) : ${op.detail}`);
  for (const avertissement of bilan.avertissements) console.log(`À savoir : ${avertissement}`);

  if (bilan.refus.length > 0) {
    console.log("Rien n'a été écrit.");
    process.exitCode = 2;
  } else if (bilan.ecrit) console.log("Écrit. L'historique Search Console est gardé.");
  else if (bilan.operations.length === 0) console.log("Rien à écrire.");
  else console.log("Simulation : rien n'a été écrit (ajoutez --execute pour écrire).");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
