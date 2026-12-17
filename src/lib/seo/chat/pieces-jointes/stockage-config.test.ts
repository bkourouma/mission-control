import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { lireReglagesPiecesJointes } from "./config";
import { ecrireFichier, lireFichier, nouveauCheminRelatif, resoudreChemin, supprimerFichier } from "./stockage";

const racine = mkdtempSync(path.join(tmpdir(), "mc-pj-"));
afterAll(() => rmSync(racine, { recursive: true, force: true }));

describe("config", () => {
  it("valeurs par défaut", () => {
    const r = lireReglagesPiecesJointes({});
    expect(r.tailleMaxOctets).toBe(10 * 1024 * 1024);
    expect(r.fichiersMaxParMessage).toBe(5);
    expect(r.quotaSiteMoisOctets).toBe(200 * 1024 * 1024);
    expect(r.clamav).toBeNull();
    expect(r.ocr).toBe(false);
    expect(r.dossier).toBe(path.resolve(process.cwd(), "data", "chat-pieces-jointes"));
  });
  it("réglages par l'environnement, bornés", () => {
    const r = lireReglagesPiecesJointes({ CHAT_ATTACH_MAX_MB: "3", CHAT_ATTACH_MAX_FILES: "999", CHAT_ATTACH_CLAMAV_HOST: "clam", CHAT_ATTACH_OCR: "ON", CHAT_ATTACH_DIR: racine });
    expect(r.tailleMaxOctets).toBe(3 * 1024 * 1024);
    expect(r.fichiersMaxParMessage).toBe(20);
    expect(r.clamav).toEqual({ host: "clam", port: 3310 });
    expect(r.ocr).toBe(true);
    expect(r.dossier).toBe(racine);
    expect(lireReglagesPiecesJointes({ CHAT_ATTACH_MAX_MB: "abc" }).tailleMaxOctets).toBe(10 * 1024 * 1024);
  });
});

describe("stockage", () => {
  it("écrit, relit et supprime ; nom aléatoire sans extension", async () => {
    const rel = nouveauCheminRelatif(new Date("2026-12-17T10:00:00Z"));
    expect(rel).toMatch(/^2026-12\/[0-9a-f]{48}$/);
    await ecrireFichier(racine, rel, Buffer.from("abc"));
    expect((await lireFichier(racine, rel)).toString()).toBe("abc");
    if (process.platform !== "win32") expect(statSync(path.join(racine, rel)).mode & 0o077).toBe(0);
    await supprimerFichier(racine, rel);
    await expect(lireFichier(racine, rel)).rejects.toThrow();
    await supprimerFichier(racine, rel); // déjà absent : ne lève pas
  });
  it("refuse tout chemin hors de la forme attendue (traversée de dossiers)", async () => {
    expect(resoudreChemin(racine, "../secret")).toBeNull();
    expect(resoudreChemin(racine, "2026-12/../../x")).toBeNull();
    expect(resoudreChemin(racine, "/etc/passwd")).toBeNull();
    await expect(lireFichier(racine, "../../etc/passwd")).rejects.toThrow();
  });
  it("n'écrase jamais un fichier existant", async () => {
    const rel = nouveauCheminRelatif(new Date());
    await ecrireFichier(racine, rel, Buffer.from("1"));
    await expect(ecrireFichier(racine, rel, Buffer.from("2"))).rejects.toThrow();
  });
});
