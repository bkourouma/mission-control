/**
 * Analyse antivirus par un démon ClamAV (clamd, commande INSTREAM sur TCP). Sans réglage (`clamav` nul), l'analyse est sautée et la
 * pièce reste « NON_ANALYSE ». Réglé mais injoignable : on REFUSE (échec fermé) plutôt que d'accepter un fichier non contrôlé.
 */
import net from "node:net";

export type VerdictAntivirus = { statut: "SAIN" | "NON_ANALYSE" } | { statut: "INFECTE"; signature: string } | { statut: "INDISPONIBLE"; detail: string };

const DELAI_MS = 20_000;
const MORCEAU = 64 * 1024;

export function analyserAvecClamav(contenu: Buffer, cible: { host: string; port: number } | null): Promise<VerdictAntivirus> {
  if (!cible) return Promise.resolve({ statut: "NON_ANALYSE" });
  return new Promise((resolve) => {
    let reponse = "";
    let fini = false;
    const socket = net.createConnection({ host: cible.host, port: cible.port });
    const terminer = (v: VerdictAntivirus) => {
      if (fini) return;
      fini = true;
      socket.destroy();
      resolve(v);
    };
    socket.setTimeout(DELAI_MS, () => terminer({ statut: "INDISPONIBLE", detail: "délai dépassé" }));
    socket.on("error", (e) => terminer({ statut: "INDISPONIBLE", detail: e.message }));
    socket.on("data", (d) => {
      reponse += d.toString("utf8");
    });
    socket.on("end", () => {
      const texte = reponse.replace(/\0/g, "").trim();
      if (/\bOK$/.test(texte)) return terminer({ statut: "SAIN" });
      const trouve = /:\s*(.+)\s+FOUND$/.exec(texte);
      if (trouve) return terminer({ statut: "INFECTE", signature: trouve[1].slice(0, 100) });
      terminer({ statut: "INDISPONIBLE", detail: "réponse inattendue" });
    });
    socket.on("connect", () => {
      socket.write("zINSTREAM\0");
      for (let i = 0; i < contenu.length; i += MORCEAU) {
        const morceau = contenu.subarray(i, i + MORCEAU);
        const entete = Buffer.alloc(4);
        entete.writeUInt32BE(morceau.length);
        socket.write(entete);
        socket.write(morceau);
      }
      socket.write(Buffer.alloc(4));
    });
  });
}
