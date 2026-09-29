import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { getEnv } from "@/lib/env";

/**
 * Chiffrement des secrets au repos (mots de passe IMAP, refresh tokens OAuth).
 * AES-256-GCM : confidentialité + intégrité (toute modification du texte chiffré est détectée).
 *
 * Format stocké : `v1.<iv>.<tag>.<données>` (base64url). Le préfixe de version permet de
 * changer d'algorithme ou de clé plus tard sans casser les données existantes.
 */
const VERSION = "v1";
const IV_BYTES = 12; // taille recommandée pour GCM

function getKey(): Buffer {
  const raw = getEnv().ENCRYPTION_KEY;
  if (!raw) {
    throw new Error(
      "ENCRYPTION_KEY manquante. Génère-la avec : node -e \"console.log(require('crypto').randomBytes(32).toString('base64'))\"",
    );
  }
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new Error(`ENCRYPTION_KEY invalide : 32 octets attendus (base64), ${key.length} reçus.`);
  }
  return key;
}

export function encryptString(plain: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", getKey(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64url"), tag.toString("base64url"), data.toString("base64url")].join(".");
}

export function decryptString(payload: string): string {
  const [version, iv, tag, data] = payload.split(".");
  if (version !== VERSION || !iv || !tag || !data) {
    throw new Error("Secret chiffré illisible (format inconnu).");
  }
  const decipher = createDecipheriv("aes-256-gcm", getKey(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  try {
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("Déchiffrement impossible : mauvaise ENCRYPTION_KEY ou données corrompues.");
  }
}

export function encryptJson(value: unknown): string {
  return encryptString(JSON.stringify(value));
}

export function decryptJson<T>(payload: string): T {
  return JSON.parse(decryptString(payload)) as T;
}
