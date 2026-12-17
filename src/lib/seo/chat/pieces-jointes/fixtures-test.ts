/** Fabrique de fichiers de test réels (pas de binaire versionné). */
import { Document, Packer, Paragraph } from "docx";
import ExcelJS from "exceljs";

/** PDF minimal d'une page contenant `lignes` (police Helvetica, texte ASCII), avec table de références correcte. */
export function faireTestPdf(lignes: string[]): Buffer {
  const flux = ["BT", "/F1 12 Tf", "14 TL", "50 750 Td", ...lignes.map((l) => `(${l.replace(/[()\\]/g, "\\$&")}) Tj T*`), "ET"].join("\n");
  const objets = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(flux)} >>\nstream\n${flux}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let sortie = "%PDF-1.4\n";
  const positions: number[] = [];
  objets.forEach((o, i) => {
    positions.push(Buffer.byteLength(sortie));
    sortie += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(sortie);
  sortie += `xref\n0 ${objets.length + 1}\n0000000000 65535 f \n` + positions.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("");
  sortie += `trailer\n<< /Size ${objets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(sortie, "latin1");
}

export async function faireTestDocx(paragraphes: string[]): Promise<Buffer> {
  const doc = new Document({ sections: [{ children: paragraphes.map((t) => new Paragraph(t)) }] });
  return Buffer.from(await Packer.toBuffer(doc));
}

export async function faireTestXlsx(feuilles: Record<string, unknown[][]>): Promise<Buffer> {
  const classeur = new ExcelJS.Workbook();
  for (const [nom, lignes] of Object.entries(feuilles)) {
    const f = classeur.addWorksheet(nom);
    lignes.forEach((l) => f.addRow(l));
  }
  return Buffer.from(await classeur.xlsx.writeBuffer());
}
