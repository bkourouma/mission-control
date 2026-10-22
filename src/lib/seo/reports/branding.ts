/**
 * Logo et couleurs de la structure : une seule ligne (id = 1), créée à la première écriture, jamais en lecture.
 * Le logo (PNG, JPEG ou SVG nettoyé, 300 Ko au plus) est stocké en base64 ; le DTO ne le contient jamais.
 */
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { DEFAULT_BRANDING, LOGO_MIMES, MAX_LOGO_BYTES, base64ByteLength, type BrandingUpdate, type LogoMime, type SeoBrandingDto } from "./types";
import { sanitizeSvg } from "./sanitize-svg";

const BRANDING_ID = 1;

export const SVG_REFUSED_MESSAGE = "Ce fichier SVG n'est pas utilisable (il est vide, illisible ou contient des éléments non autorisés).";

export interface BrandingLogo {
  mime: LogoMime;
  data: string;
}

function isLogoMime(value: string | null): value is LogoMime {
  return value !== null && (LOGO_MIMES as readonly string[]).includes(value);
}

/** Signature binaire réelle du contenu décodé. */
function hasBinarySignature(mime: "image/png" | "image/jpeg", bytes: Buffer): boolean {
  if (mime === "image/png") {
    return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/** Réglage de la structure (valeurs par défaut sans ligne) et contenu du logo, à part. */
export async function getBranding(): Promise<{ dto: SeoBrandingDto; logo: BrandingLogo | null }> {
  const row = await prisma.seoBranding.findUnique({ where: { id: BRANDING_ID } });
  if (!row) {
    return {
      dto: { name: DEFAULT_BRANDING.name, primaryColor: DEFAULT_BRANDING.primaryColor, accentColor: DEFAULT_BRANDING.accentColor, hasLogo: false, logoMime: null, updatedAt: null },
      logo: null,
    };
  }
  const logo = isLogoMime(row.logoMime) && row.logoData ? { mime: row.logoMime, data: row.logoData } : null;
  return {
    dto: {
      name: row.name,
      primaryColor: row.primaryColor,
      accentColor: row.accentColor,
      hasLogo: logo !== null,
      logoMime: logo ? logo.mime : null,
      updatedAt: row.updatedAt.toISOString(),
    },
    logo,
  };
}

/** Prépare le logo à enregistrer : SVG nettoyé, signature binaire vérifiée pour PNG et JPEG. */
function prepareLogo(logo: { mime: LogoMime; data: string }): BrandingLogo {
  const decoded = Buffer.from(logo.data, "base64");
  if (logo.mime === "image/svg+xml") {
    const clean = sanitizeSvg(decoded.toString("utf8"));
    if (clean === null) throw new HttpError(400, SVG_REFUSED_MESSAGE);
    const bytes = Buffer.from(clean, "utf8");
    if (bytes.length > MAX_LOGO_BYTES) throw new HttpError(400, "L'image dépasse 300 Ko.");
    return { mime: logo.mime, data: bytes.toString("base64") };
  }
  if (base64ByteLength(logo.data) === null || !hasBinarySignature(logo.mime, decoded)) {
    throw new HttpError(400, logo.mime === "image/png" ? "Le fichier n'est pas un PNG valide." : "Le fichier n'est pas un JPEG valide.");
  }
  return { mime: logo.mime, data: logo.data };
}

/** Enregistre le réglage. `logo` : absent = inchangé, null = retiré, objet = nouveau logo. */
export async function saveBranding(input: BrandingUpdate): Promise<SeoBrandingDto> {
  const logoFields =
    input.logo === undefined
      ? {}
      : input.logo === null
        ? { logoMime: null, logoData: null }
        : (() => {
            const prepared = prepareLogo(input.logo);
            return { logoMime: prepared.mime, logoData: prepared.data };
          })();
  const values = { name: input.name.trim().slice(0, 80), primaryColor: input.primaryColor, accentColor: input.accentColor };
  await prisma.seoBranding.upsert({
    where: { id: BRANDING_ID },
    create: { id: BRANDING_ID, ...values, ...logoFields },
    update: { ...values, ...logoFields },
  });
  return (await getBranding()).dto;
}
