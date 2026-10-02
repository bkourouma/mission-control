import "dotenv/config";
import { prisma } from "@/lib/db";
import { PROJECT_COLORS } from "@/lib/kanban";
import { createProject } from "@/lib/projects";
import { repoKey } from "@/lib/repos";

/**
 * Crée un projet par dépôt GitHub à suivre (npm run db:seed-repos), des plus récemment actifs aux moins actifs.
 * Idempotent : un dépôt déjà suivi par un projet est ignoré, on peut donc relancer le script sans risque
 * (utile après avoir déployé sur le VPS : la base y est neuve).
 *
 * Pour regrouper deux dépôts dans un même projet (ex. immotopia + immotopia_website_v2) :
 * ouvre le projet → Modifier → ajoute le second dépôt dans « Dépôts GitHub », puis supprime l'autre projet.
 */
const OWNER = "bkourouma";
const REPOS = [
  "immotopia",
  "OpenSEO",
  "UKAN",
  "AssurMatch",
  "immotopia_website_v2",
  "ACC-STANDARD-ARCHITECTURE",
  "CreatorMate",
  "docuprosenat",
  "acondav",
  "docuprov11",
  "abracodabra",
];

async function main() {
  const tracked = new Set((await prisma.projectRepo.findMany({ select: { fullName: true } })).map((r) => repoKey(r.fullName)));
  let created = 0;

  // La vue d'ensemble trie par « mis à jour » : on crée dans l'ordre inverse pour que le plus actif apparaisse en premier.
  for (const [i, name] of [...REPOS.entries()].reverse()) {
    const fullName = `${OWNER}/${name}`;
    if (tracked.has(repoKey(fullName))) {
      console.log(`= ${fullName} : déjà suivi`);
      continue;
    }
    await createProject({ name, color: PROJECT_COLORS[i % PROJECT_COLORS.length], repos: [fullName] });
    console.log(`+ ${fullName} : projet « ${name} » créé`);
    created++;
  }
  console.log(`\n${created} projet(s) créé(s), ${REPOS.length - created} déjà présent(s).`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
