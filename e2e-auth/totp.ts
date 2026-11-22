import { createHmac } from "node:crypto";

/**
 * Calcul des codes à 6 chiffres côté test (RFC 6238 : HMAC-SHA1, pas de 30 s), écrit ici indépendamment de
 * src/lib/totp.ts : le test joue le rôle de l'application d'authentification du téléphone, il ne réutilise pas le code
 * qu'il vérifie. Auto-contrôlé par le vecteur de test de la RFC (voir `verifierVecteurRfc`).
 */
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const PERIODE_S = 30;

export function decoderBase32(texte: string): Buffer {
  const propre = texte.replace(/[\s=]/g, "").toUpperCase();
  const octets: number[] = [];
  let bits = 0;
  let valeur = 0;
  for (const c of propre) {
    const i = B32.indexOf(c);
    if (i < 0) throw new Error(`caractère base32 invalide : ${c}`);
    valeur = (valeur << 5) | i;
    bits += 5;
    if (bits >= 8) {
      octets.push((valeur >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(octets);
}

export const pasCourant = (ms = Date.now()) => Math.floor(ms / 1000 / PERIODE_S);

/** Code HOTP (RFC 4226) du compteur `pas`, tronqué à `chiffres` chiffres. */
export function codeTotp(cle: Buffer, pas: number, chiffres = 6): string {
  const compteur = Buffer.alloc(8);
  compteur.writeBigUInt64BE(BigInt(pas));
  const h = createHmac("sha1", cle).update(compteur).digest();
  const o = h[h.length - 1] & 0x0f;
  const bin = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(bin % 10 ** chiffres).padStart(chiffres, "0");
}

/** RFC 6238, annexe B : clé ASCII « 12345678901234567890 », T = 59 s → 94287082 (8 chiffres). */
export function verifierVecteurRfc(): boolean {
  return codeTotp(Buffer.from("12345678901234567890", "ascii"), Math.floor(59 / PERIODE_S), 8) === "94287082";
}
