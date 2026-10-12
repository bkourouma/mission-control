import "dotenv/config";
import { prisma } from "@/lib/db";
import { clearYoutubeDemo, seedYoutubeDemo } from "@/lib/youtube/demo";

/**
 * Démo YouTube pour découvrir la page sans relier de compte Google.
 *   npm run db:seed-youtube            → une chaîne « à toi » + 2 concurrents, inventés (marqués « démo »)
 *   npm run db:seed-youtube -- --clear → supprime UNIQUEMENT ces chaînes de démo (les vraies restent intactes)
 */
async function main() {
  if (process.argv.includes("--clear")) {
    console.log(`${await clearYoutubeDemo()} chaîne(s) de démo supprimée(s).`);
  } else {
    await seedYoutubeDemo();
    console.log("Démo YouTube créée : ouvre /youtube.");
  }
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
