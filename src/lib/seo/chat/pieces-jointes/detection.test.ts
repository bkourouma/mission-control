import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { detecterFichier, estTexteUtf8, extensionDe, lireRepertoireZip, nettoyerNom } from "./detection";

const pdf = Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n");
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)]);

async function zip(fichiers: Record<string, string>): Promise<Buffer> {
  const z = new JSZip();
  for (const [nom, texte] of Object.entries(fichiers)) z.file(nom, texte);
  return z.generateAsync({ type: "nodebuffer" });
}
const docx = () => zip({ "[Content_Types].xml": "<Types/>", "word/document.xml": "<w:document/>" });
const xlsx = () => zip({ "[Content_Types].xml": "<Types/>", "xl/workbook.xml": "<workbook/>" });

describe("detecterFichier : formats acceptés (signature + extension)", () => {
  it("PDF, PNG, JPEG", () => {
    expect(detecterFichier(pdf, "rapport.PDF")).toMatchObject({ ok: true, type: "pdf", mime: "application/pdf" });
    expect(detecterFichier(png, "logo.png")).toMatchObject({ ok: true, type: "png", mime: "image/png" });
    expect(detecterFichier(jpeg, "photo.jpg")).toMatchObject({ ok: true, type: "jpeg", mime: "image/jpeg" });
    expect(detecterFichier(jpeg, "photo.jpeg")).toMatchObject({ ok: true, type: "jpeg" });
  });
  it("DOCX et XLSX (ZIP Office reconnus par leur contenu)", async () => {
    expect(detecterFichier(await docx(), "a.docx")).toMatchObject({ ok: true, type: "docx" });
    expect(detecterFichier(await xlsx(), "a.xlsx")).toMatchObject({ ok: true, type: "xlsx" });
  });
  it("TXT, MD, CSV (texte UTF-8, extension obligatoire)", () => {
    const t = Buffer.from("Bonjour, élève.\nLigne 2\n", "utf8");
    expect(detecterFichier(t, "n.txt")).toMatchObject({ ok: true, type: "txt", mime: "text/plain" });
    expect(detecterFichier(t, "n.md")).toMatchObject({ ok: true, type: "md" });
    expect(detecterFichier(Buffer.from("a;b\n1;2\n"), "d.csv")).toMatchObject({ ok: true, type: "csv" });
  });
});

describe("detecterFichier : refus", () => {
  it("fichier vide", () => {
    expect(detecterFichier(Buffer.alloc(0), "a.txt")).toMatchObject({ ok: false, code: "FICHIER_VIDE" });
  });
  it("un exécutable renommé en .pdf est refusé (extension incohérente avec le contenu)", () => {
    const exe = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(100, 1)]);
    expect(detecterFichier(exe, "facture.pdf")).toMatchObject({ ok: false, code: "FORMAT_NON_AUTORISE" });
  });
  it("un PDF renommé en .docx ou .txt est refusé", () => {
    expect(detecterFichier(pdf, "a.docx")).toMatchObject({ ok: false, code: "EXTENSION_INCOHERENTE" });
    expect(detecterFichier(pdf, "a.txt")).toMatchObject({ ok: false, code: "EXTENSION_INCOHERENTE" });
  });
  it("une image renommée en .png alors que c'est du JPEG est refusée", () => {
    expect(detecterFichier(jpeg, "a.png")).toMatchObject({ ok: false, code: "EXTENSION_INCOHERENTE" });
  });
  it("HTML, SVG et scripts : refusés (extension hors liste blanche)", () => {
    const html = Buffer.from("<html><script>alert(1)</script></html>");
    expect(detecterFichier(html, "page.html")).toMatchObject({ ok: false, code: "EXTENSION_INCOHERENTE" });
    expect(detecterFichier(Buffer.from("<svg onload=alert(1)/>"), "x.svg")).toMatchObject({ ok: false });
    expect(detecterFichier(Buffer.from("alert(1)"), "x.js")).toMatchObject({ ok: false });
  });
  it("binaire inconnu et texte contenant un octet nul", () => {
    expect(detecterFichier(Buffer.from([1, 2, 3, 0, 4]), "a.txt")).toMatchObject({ ok: false, code: "FORMAT_NON_AUTORISE" });
  });
  it("GIF et WebP ne sont pas acceptés", () => {
    expect(detecterFichier(Buffer.from("GIF89a" + "\u0001".repeat(10), "latin1"), "a.gif")).toMatchObject({ ok: false });
    expect(detecterFichier(Buffer.from("RIFF\u0001\u0000\u0000\u0000WEBPVP8 ", "latin1"), "a.webp")).toMatchObject({ ok: false });
  });
  it("PDF chiffré", () => {
    const chiffre = Buffer.from("%PDF-1.6\n1 0 obj\n<<>>\nendobj\ntrailer\n<< /Root 1 0 R /Encrypt 5 0 R >>\n%%EOF\n");
    expect(detecterFichier(chiffre, "a.pdf")).toMatchObject({ ok: false, code: "FICHIER_CHIFFRE" });
  });
  it("document Office protégé par mot de passe / ancien format (conteneur OLE)", () => {
    const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(64)]);
    expect(detecterFichier(ole, "a.docx")).toMatchObject({ ok: false, code: "FICHIER_CHIFFRE" });
    expect(detecterFichier(ole, "a.xls")).toMatchObject({ ok: false, code: "FICHIER_CHIFFRE" });
  });
  it("document avec macros, ZIP quelconque, archive tronquée", async () => {
    const macros = await zip({ "[Content_Types].xml": "<Types/>", "word/document.xml": "<d/>", "word/vbaProject.bin": "x" });
    expect(detecterFichier(macros, "a.docx")).toMatchObject({ ok: false, code: "MACROS_REFUSEES" });
    expect(detecterFichier(await zip({ "a.txt": "x" }), "a.zip")).toMatchObject({ ok: false, code: "FORMAT_NON_AUTORISE" });
    expect(detecterFichier((await docx()).subarray(0, 40), "a.docx")).toMatchObject({ ok: false });
  });
  it("ZIP dont une entrée est chiffrée (drapeau général bit 0)", async () => {
    const b = await docx();
    // Positionne le bit « chiffré » dans l'entrée du répertoire central (signature 0x02014b50, drapeaux à +8).
    const i = b.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    b.writeUInt16LE(b.readUInt16LE(i + 8) | 1, i + 8);
    expect(detecterFichier(b, "a.docx")).toMatchObject({ ok: false, code: "FICHIER_CHIFFRE" });
  });
  it("archive « bombe » : taille décompressée annoncée excessive", async () => {
    const b = await docx();
    const i = b.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    b.writeUInt32LE(0xfffffff0, i + 24);
    expect(detecterFichier(b, "a.docx")).toMatchObject({ ok: false, code: "ARCHIVE_SUSPECTE" });
  });
});

describe("utilitaires", () => {
  it("extensionDe", () => {
    expect(extensionDe("rapport.final.PDF")).toBe("pdf");
    expect(extensionDe("sans")).toBe("");
    expect(extensionDe("fin.")).toBe("");
  });
  it("estTexteUtf8 accepte le BOM, refuse l'UTF-8 invalide", () => {
    expect(estTexteUtf8(Buffer.from("\ufeffabc", "utf8"))).toBe(true);
    expect(estTexteUtf8(Buffer.from([0xc3, 0x28]))).toBe(false);
  });
  it("nettoyerNom retire chemin, contrôles et marques de direction, borne la longueur", () => {
    expect(nettoyerNom("..\\..\\etc/passwd.txt")).toBe("passwd.txt");
    expect(nettoyerNom("a\u202eb\u0000c.pdf")).toBe("abc.pdf");
    expect(nettoyerNom("..")).toBe("fichier");
    const long = nettoyerNom("x".repeat(500) + ".pdf");
    expect(long.length).toBeLessThanOrEqual(200);
    expect(long.endsWith(".pdf")).toBe(true);
  });
  it("lireRepertoireZip : null pour du bruit", () => {
    expect(lireRepertoireZip(Buffer.alloc(100))).toBeNull();
  });
});
