/**
 * Importer les outils de tâches ne doit ouvrir AUCUNE base : les services (qui importent `@/lib/db`) sont chargés à la demande,
 * dans `decider` et `executer`. Ce test pointe `DATABASE_URL` vers un fichier inexistant et vérifie qu'aucun fichier n'est créé.
 */
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

describe("import des outils de tâches", () => {
  const dossier = mkdtempSync(path.join(tmpdir(), "mc-chat-import-"));
  const fichier = path.join(dossier, "inexistante.db");
  afterAll(() => rmSync(dossier, { recursive: true, force: true }));

  it("n'ouvre ni ne crée aucune base (taches, registre)", async () => {
    process.env.DATABASE_URL = `file:${fichier}`;
    const taches = await import("./index");
    expect(taches.OUTILS_TACHES.length).toBeGreaterThan(35);
    const registre = await import("../registre");
    expect(registre.verifierIntegrite).toBeTypeOf("function");
    expect(existsSync(fichier)).toBe(false);
    expect(readdirSync(dossier)).toEqual([]);
    expect((globalThis as { __prisma?: unknown }).__prisma).toBeUndefined();
  });
});
