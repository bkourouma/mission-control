import { createHash, randomBytes } from "node:crypto";
import { decryptString, encryptString } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { generateTotpSecret, otpauthUri, verifyTotp } from "@/lib/totp";

/** Double authentification (TOTP + codes de secours) : état en base, secret chiffré avec ENCRYPTION_KEY. */
const ID = "default";
const ISSUER = "Mission Control";
const RECOVERY_COUNT = 8;
const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sans 0/O/1/I : lisibles à la main

export async function isTwoFactorEnrolled(): Promise<boolean> {
  const row = await prisma.authConfig.findUnique({ where: { id: ID } });
  return !!row?.totpEnrolledAt && !!row.totpSecretEnc;
}

/** Démarre (ou recommence) l'enrôlement : nouveau secret, non actif tant qu'un code n'a pas été confirmé. */
export async function beginEnrollment(account: string): Promise<{ secret: string; uri: string }> {
  if (await isTwoFactorEnrolled()) throw new Error("La double authentification est déjà activée.");
  const secret = generateTotpSecret();
  const data = { totpSecretEnc: encryptString(secret), totpEnrolledAt: null, lastTotpStep: null, recoveryHashes: null };
  await prisma.authConfig.upsert({ where: { id: ID }, create: { id: ID, ...data }, update: data });
  return { secret, uri: otpauthUri({ secret, account, issuer: ISSUER }) };
}

const hashRecovery = (code: string) => createHash("sha256").update(code.replace(/[\s-]/g, "").toUpperCase()).digest("hex");

function newRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_COUNT }, () => {
    const bytes = randomBytes(10);
    const raw = Array.from(bytes, (b) => RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length]).join("");
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
}

/**
 * Confirme l'enrôlement avec un premier code valide. Active la double authentification et renvoie les codes de secours
 * (affichés une seule fois : seules leurs empreintes sont conservées). Renvoie null si le code est faux.
 */
export async function confirmEnrollment(code: string): Promise<string[] | null> {
  const row = await prisma.authConfig.findUnique({ where: { id: ID } });
  if (!row?.totpSecretEnc || row.totpEnrolledAt) return null;
  const step = verifyTotp(decryptString(row.totpSecretEnc), code);
  if (step === null) return null;
  const codes = newRecoveryCodes();
  await prisma.authConfig.update({
    where: { id: ID },
    data: { totpEnrolledAt: new Date(), lastTotpStep: step, recoveryHashes: JSON.stringify(codes.map(hashRecovery)) },
  });
  return codes;
}

/** Vérifie le second facteur : code à 6 chiffres (à usage unique) ou code de secours (consommé). */
export async function verifySecondFactor(input: string): Promise<boolean> {
  const row = await prisma.authConfig.findUnique({ where: { id: ID } });
  if (!row?.totpEnrolledAt || !row.totpSecretEnc) return false;
  const value = input.trim();

  if (/^\d[\d\s]{5,}$/.test(value)) {
    const step = verifyTotp(decryptString(row.totpSecretEnc), value, { lastStep: row.lastTotpStep });
    if (step === null) return false;
    // Mise à jour conditionnelle : deux requêtes simultanées avec le même code ne passent pas toutes les deux.
    const res = await prisma.authConfig.updateMany({
      where: { id: ID, OR: [{ lastTotpStep: null }, { lastTotpStep: { lt: step } }] },
      data: { lastTotpStep: step },
    });
    return res.count === 1;
  }

  const hashes: string[] = row.recoveryHashes ? (JSON.parse(row.recoveryHashes) as string[]) : [];
  const h = hashRecovery(value);
  if (!hashes.includes(h)) return false;
  const res = await prisma.authConfig.updateMany({
    where: { id: ID, recoveryHashes: row.recoveryHashes },
    data: { recoveryHashes: JSON.stringify(hashes.filter((x) => x !== h)) },
  });
  return res.count === 1;
}

export async function recoveryCodesLeft(): Promise<number> {
  const row = await prisma.authConfig.findUnique({ where: { id: ID } });
  return row?.recoveryHashes ? (JSON.parse(row.recoveryHashes) as string[]).length : 0;
}

/** Efface la double authentification (script `npm run auth:reset-2fa`, en cas de téléphone perdu sans codes de secours). */
export async function resetTwoFactor(): Promise<void> {
  await prisma.authConfig.deleteMany({ where: { id: ID } });
}

