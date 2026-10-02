import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Codes à usage unique basés sur le temps (TOTP, RFC 6238) : ceux des applications d'authentification
 * (Google Authenticator, Microsoft Authenticator, Authy, 1Password…). HMAC-SHA1, 6 chiffres, pas de 30 s.
 */
export const TOTP_PERIOD_SECONDS = 30;
const DIGITS = 6;
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input: string): Buffer {
  const clean = input.replace(/[\s=-]/g, "").toUpperCase();
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error("Secret TOTP invalide (base32 attendu).");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** Nouveau secret : 160 bits, encodé en base32 (32 caractères), comme l'attendent les applications d'authentification. */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export const totpStep = (nowMs: number): number => Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);

export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(bin % 10 ** DIGITS).padStart(DIGITS, "0");
}

/**
 * Vérifie un code saisi. Accepte le pas courant et un pas de part et d'autre (horloge du téléphone légèrement décalée).
 * `lastStep` : dernier pas déjà accepté — un code ne sert qu'une fois (anti-rejeu). Renvoie le pas accepté, ou null.
 */
export function verifyTotp(secret: string, input: string, opts: { now?: number; lastStep?: number | null } = {}): number | null {
  const code = input.replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) return null;
  const current = totpStep(opts.now ?? Date.now());
  let accepted: number | null = null;
  // On teste toujours les trois pas (pas de sortie anticipée) : durée de traitement constante.
  for (const step of [current - 1, current, current + 1]) {
    const expected = Buffer.from(totpCode(secret, step));
    const ok = timingSafeEqual(expected, Buffer.from(code));
    if (ok && (opts.lastStep == null || step > opts.lastStep)) accepted = step;
  }
  return accepted;
}

export function otpauthUri(opts: { secret: string; account: string; issuer: string }): string {
  const label = `${encodeURIComponent(opts.issuer)}:${encodeURIComponent(opts.account)}`;
  const q = new URLSearchParams({ secret: opts.secret, issuer: opts.issuer, algorithm: "SHA1", digits: String(DIGITS), period: String(TOTP_PERIOD_SECONDS) });
  return `otpauth://totp/${label}?${q.toString()}`;
}
