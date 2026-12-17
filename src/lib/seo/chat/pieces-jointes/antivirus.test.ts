import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { analyserAvecClamav } from "./antivirus";

let serveur: net.Server | null = null;
afterEach(() => new Promise<void>((r) => (serveur ? serveur.close(() => r()) : r())));

function faireClamd(reponse: string): Promise<number> {
  return new Promise((resolve) => {
    serveur = net.createServer((s) => {
      let recu = Buffer.alloc(0);
      s.on("data", (d) => {
        recu = Buffer.concat([recu, d]);
        if (recu.subarray(-4).equals(Buffer.alloc(4))) s.end(reponse + "\0");
      });
    });
    serveur.listen(0, "127.0.0.1", () => resolve((serveur!.address() as net.AddressInfo).port));
  });
}

describe("analyserAvecClamav", () => {
  it("sans démon configuré : non analysé", async () => {
    expect(await analyserAvecClamav(Buffer.from("x"), null)).toEqual({ statut: "NON_ANALYSE" });
  });
  it("fichier sain", async () => {
    const port = await faireClamd("stream: OK");
    expect(await analyserAvecClamav(Buffer.alloc(200_000, 1), { host: "127.0.0.1", port })).toEqual({ statut: "SAIN" });
  });
  it("fichier infecté", async () => {
    const port = await faireClamd("stream: Win.Test.EICAR_HDB-1 FOUND");
    expect(await analyserAvecClamav(Buffer.from("x"), { host: "127.0.0.1", port })).toEqual({ statut: "INFECTE", signature: "Win.Test.EICAR_HDB-1" });
  });
  it("démon injoignable ou réponse inattendue : indisponible (échec fermé)", async () => {
    expect((await analyserAvecClamav(Buffer.from("x"), { host: "127.0.0.1", port: 1 })).statut).toBe("INDISPONIBLE");
    const port = await faireClamd("stream: ERROR");
    expect((await analyserAvecClamav(Buffer.from("x"), { host: "127.0.0.1", port })).statut).toBe("INDISPONIBLE");
  });
});
