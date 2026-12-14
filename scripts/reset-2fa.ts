import "dotenv/config";
// Désactive la double authentification du dashboard (téléphone perdu ET codes de secours perdus).
// À la prochaine connexion, le mot de passe suffit, puis le dashboard propose d'enrôler un nouvel appareil.
//   Sur le VPS :  docker exec mission-control npm run auth:reset-2fa
import { resetTwoFactor } from "@/lib/auth-config";
import { prisma } from "@/lib/db";

// Pas d'« await » au niveau racine : tsx compile ce fichier en CommonJS (package.json sans "type": "module") et refuse alors de le lancer.
async function main(): Promise<void> {
  await resetTwoFactor();
  console.log("Double authentification réinitialisée. Reconnecte-toi : le dashboard te proposera d'en enrôler une nouvelle.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
