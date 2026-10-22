import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { EXPORT_FORMAT_LABELS, exportErrorMessage, fallbackFileName, safeFileName } from "./export-logic";

describe("noms de fichier", () => {
  it("repli", () => {
    expect(fallbackFileName("docx")).toBe("document.docx");
    expect(fallbackFileName("html")).toBe("document.html");
  });
  it("garde un nom correct", () => {
    expect(safeFileName("audit-seo.docx", "docx")).toBe("audit-seo.docx");
    expect(safeFileName("Guide complet", "html")).toBe("Guide complet.html");
  });
  it("neutralise les chemins et caractères interdits", () => {
    expect(safeFileName("../../etc/passwd", "html")).toBe("etc-passwd.html");
    expect(safeFileName("a/b\\c.html", "html")).toBe("a-b-c.html");
    expect(safeFileName('x<y>:"z"?*.html', "html")).toBe("xyz.html");
    expect(safeFileName("a\u0001b", "html")).toBe("ab.html");
  });
  it("remplace un nom vide ou absent", () => {
    expect(safeFileName("", "docx")).toBe("document.docx");
    expect(safeFileName(null, "html")).toBe("document.html");
    expect(safeFileName(undefined, "docx")).toBe("document.docx");
    expect(safeFileName("...", "html")).toBe("document.html");
  });
  it("impose l'extension du format", () => {
    expect(safeFileName("rapport.pdf", "docx")).toBe("rapport.pdf.docx");
  });
  it("borne la longueur", () => {
    expect(safeFileName("a".repeat(400), "html").length).toBeLessThanOrEqual(155);
  });
});

describe("exportErrorMessage", () => {
  it("affiche tel quel le message du serveur", () => {
    const e = new ApiError(501, "L'export Word n'est pas disponible avec les données de démonstration.");
    expect(exportErrorMessage(e, "docx")).toBe("L'export Word n'est pas disponible avec les données de démonstration.");
  });
  it("remplace les messages génériques ou illisibles", () => {
    expect(exportErrorMessage(new ApiError(500, "Erreur 500"), "docx")).toBe("L'export Word a échoué. Réessayez dans un instant.");
    expect(exportErrorMessage(new ApiError(501, ""), "html")).toBe("Cet export n'est pas disponible pour le moment.");
    expect(exportErrorMessage("boom", "html")).toBe("L'export HTML a échoué. Réessayez dans un instant.");
    expect(exportErrorMessage(new Error("x".repeat(500)), "html")).toContain("a échoué");
  });
  it("libellés des boutons", () => {
    expect(EXPORT_FORMAT_LABELS.docx).toBe("Exporter en Word (.docx)");
    expect(EXPORT_FORMAT_LABELS.html).toBe("Exporter en HTML");
  });
});
