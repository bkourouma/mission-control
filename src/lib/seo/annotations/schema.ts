import { z } from "zod";
import { isIsoDate } from "@/lib/seo/period";
import { ANNOTATION_LABEL_MAX, ANNOTATION_SCOPES, ANNOTATION_TYPES, ANNOTATION_URL_MAX } from "./types";

/** Première date acceptée : au-delà, c'est presque sûrement une faute de frappe. */
export const ANNOTATION_MIN_DATE = "2000-01-01";

/** Caractères de contrôle retirés, espaces multiples ramenés à un seul. */
export function cleanLabel(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
}

const dateField = z
  .string({ error: "La date est obligatoire." })
  .trim()
  .refine((v) => isIsoDate(v), "La date n'est pas valide (format attendu : AAAA-MM-JJ).")
  .refine((v) => v >= ANNOTATION_MIN_DATE, "La date est trop ancienne.");

const typeField = z.enum(ANNOTATION_TYPES, { error: "Le type d'annotation n'est pas reconnu." });

const labelField = z
  .string({ error: "Le libellé est obligatoire." })
  .transform(cleanLabel)
  .pipe(z.string().min(1, "Le libellé est obligatoire.").max(ANNOTATION_LABEL_MAX, `Le libellé ne peut pas dépasser ${ANNOTATION_LABEL_MAX} caractères.`));

/** Adresse http(s) facultative ; vide ou null = aucun lien. Renvoie la forme normalisée par `URL`. */
const urlField = z
  .union([z.string(), z.null()])
  .optional()
  .transform((v, ctx): string | null | undefined => {
    if (v === undefined) return undefined;
    const raw = (v ?? "").trim();
    if (!raw) return null;
    if (raw.length > ANNOTATION_URL_MAX) {
      ctx.addIssue({ code: "custom", message: `Le lien ne peut pas dépasser ${ANNOTATION_URL_MAX} caractères.` });
      return z.NEVER;
    }
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      ctx.addIssue({ code: "custom", message: "Le lien doit être une adresse complète commençant par http:// ou https://." });
      return z.NEVER;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      ctx.addIssue({ code: "custom", message: "Le lien doit commencer par http:// ou https://." });
      return z.NEVER;
    }
    return parsed.toString();
  });

const scopeField = z.enum(ANNOTATION_SCOPES, { error: "La portée doit être « ce site » ou « tous les sites »." });

export const annotationCreateSchema = z.object({
  date: dateField,
  type: typeField,
  label: labelField,
  url: urlField,
  scope: scopeField.default("site"),
});
export type AnnotationCreateInput = z.output<typeof annotationCreateSchema>;

export const annotationPatchSchema = z
  .object({ date: dateField.optional(), type: typeField.optional(), label: labelField.optional(), url: urlField, scope: scopeField.optional() })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Aucune modification à enregistrer.");
export type AnnotationPatchInput = z.output<typeof annotationPatchSchema>;

/** Plage de lecture `?du=&au=` (toutes deux facultatives, AAAA-MM-JJ). */
export const annotationRangeSchema = z
  .object({
    du: z.string().trim().refine(isIsoDate, "La date de début n'est pas valide (AAAA-MM-JJ).").optional(),
    au: z.string().trim().refine(isIsoDate, "La date de fin n'est pas valide (AAAA-MM-JJ).").optional(),
  })
  .refine((v) => !v.du || !v.au || v.du <= v.au, "La date de début doit précéder la date de fin.");
