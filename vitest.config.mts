import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    testTimeout: 20_000, // les tests d'intégration lancent des sous-processus (prisma migrate) : marge pour les exécutions en parallèle
    include: ["src/**/*.test.ts", "scripts/**/*.test.mjs"],
    env: { ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64") },
  },
});
