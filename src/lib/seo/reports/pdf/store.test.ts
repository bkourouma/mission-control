import { existsSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { deleteReportPdf, readReportPdf, reportPdfPath, writeReportPdf } from "./store";

const root = mkdtempSync(join(tmpdir(), "mc-pdfstore-"));
let base: string;
let n = 0;

beforeEach(() => {
  n += 1;
  base = join(root, `base${n}`);
  process.env.REPORTS_DIR = base;
});

afterAll(() => {
  delete process.env.REPORTS_DIR;
  rmSync(root, { recursive: true, force: true });
});

const pdf = Buffer.from("%PDF-1.4 contenu de test");

describe("stockage des PDF", () => {
  it("écrit, lit et supprime", async () => {
    const written = await writeReportPdf("site1", "run_1", pdf);
    expect(isAbsolute(written.path)).toBe(true);
    expect(written.path).toBe(join(base, "site1", "run_1.pdf"));
    expect(written.bytes).toBe(pdf.length);
    expect((await readReportPdf(written.path))?.equals(pdf)).toBe(true);
    await deleteReportPdf(written.path);
    expect(existsSync(written.path)).toBe(false);
    expect(await readReportPdf(written.path)).toBeNull();
    await expect(deleteReportPdf(written.path)).resolves.toBeUndefined();
  });

  it("écrase proprement un PDF existant, sans fichier temporaire restant", async () => {
    await writeReportPdf("s", "r", Buffer.from("ancien"));
    const { path } = await writeReportPdf("s", "r", pdf);
    expect((await readReportPdf(path))?.equals(pdf)).toBe(true);
    expect(readdirSync(join(base, "s"))).toEqual(["r.pdf"]);
  });

  it("refuse les identifiants invalides", async () => {
    for (const bad of ["", "..", "a/b", "a\\b", "a.b", "x".repeat(65), "a b", "../x"]) {
      await expect(writeReportPdf(bad, "r", pdf)).rejects.toThrow("invalide");
      await expect(writeReportPdf("s", bad, pdf)).rejects.toThrow("invalide");
      expect(() => reportPdfPath(bad, "r")).toThrow();
    }
    expect(existsSync(base)).toBe(false);
  });

  it("refuse tout chemin hors du dossier de base", async () => {
    await writeReportPdf("s", "r", pdf);
    const outside = join(root, "dehors.pdf");
    writeFileSync(outside, pdf);
    await expect(readReportPdf(outside)).rejects.toThrow();
    await expect(deleteReportPdf(outside)).rejects.toThrow();
    expect(existsSync(outside)).toBe(true);
    await expect(readReportPdf(join(base, "s", "..", "..", "dehors.pdf"))).rejects.toThrow();
    await expect(readReportPdf(join(base, "..", "base1", "x.pdf"))).rejects.toThrow();
    await expect(readReportPdf("data/reports/s/r.pdf")).rejects.toThrow();
    await expect(readReportPdf("")).rejects.toThrow();
    await expect(readReportPdf(base)).rejects.toThrow();
    await expect(readReportPdf(join(base, "s", "r.txt"))).rejects.toThrow();
    // Un dossier frère dont le nom commence comme la base n'est pas dans la base.
    const sibling = `${base}-autre`;
    mkdirSync(sibling, { recursive: true });
    writeFileSync(join(sibling, "x.pdf"), pdf);
    await expect(readReportPdf(join(sibling, "x.pdf"))).rejects.toThrow();
  });

  it("refuse un lien symbolique qui sort du dossier de base", async () => {
    await writeReportPdf("s", "r", pdf);
    const outside = join(root, "secret.pdf");
    writeFileSync(outside, Buffer.from("%PDF-secret"));
    const link = join(base, "s", "lien.pdf");
    try {
      symlinkSync(outside, link);
    } catch {
      return; // droits insuffisants pour créer un lien symbolique : cas non testable ici
    }
    await expect(readReportPdf(link)).rejects.toThrow();
    await expect(deleteReportPdf(link)).rejects.toThrow();
    expect(existsSync(outside)).toBe(true);
  });

  it("renvoie null pour un PDF absent dans le dossier de base", async () => {
    expect(await readReportPdf(join(base, "s", "absent.pdf"))).toBeNull();
  });

  it("utilise data/reports sous le dossier courant sans REPORTS_DIR", () => {
    delete process.env.REPORTS_DIR;
    expect(reportPdfPath("s", "r")).toBe(join(process.cwd(), "data", "reports", "s", "r.pdf"));
  });
});
