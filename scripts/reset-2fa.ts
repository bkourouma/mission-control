import "dotenv/config";
// Désactive la double authentification du dashboard (téléphone perdu ET codes de secours perdus).
// À la prochaine connexion, le mot de passe suffit, puis le dashboard propose d'enrôler un nouvel appareil.
//   Sur le VPS :  docker exec mission-control npm run auth:reset-2fa
import { resetTwoFactor } from "@/lib/auth-config";
import { prisma } from "@/lib/db";

await resetTwoFactor();
console.log("Double authentification réinitialisée. Reconnecte-toi : le dashboard te proposera d'en enrôler une nouvelle.");
await prisma.$disconnect();
