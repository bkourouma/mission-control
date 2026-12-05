/** Schémas zod (v4) des corps de requêtes WordPress, messages en français. */
import { z } from "zod";
import { WP_LIMITS, type WordPressConnectionInput, type WordPressPublishRequest } from "./types";

const idSchema = z
  .number({ error: "Identifiant invalide." })
  .int("Identifiant invalide.")
  .positive("Identifiant invalide.");

const usernameSchema = z
  .string({ error: "L'identifiant doit être du texte." })
  .trim()
  .min(1, "L'identifiant ne peut pas être vide.")
  .max(WP_LIMITS.usernameMax, `L'identifiant ne doit pas dépasser ${WP_LIMITS.usernameMax} caractères.`);

const appPasswordSchema = z
  .string({ error: "Le mot de passe d'application doit être du texte." })
  .trim()
  .min(1, "Le mot de passe d'application ne peut pas être vide.")
  .max(
    WP_LIMITS.appPasswordMax,
    `Le mot de passe d'application ne doit pas dépasser ${WP_LIMITS.appPasswordMax} caractères.`,
  );

const siteUrlSchema = z
  .string({ error: "L'adresse du site doit être du texte." })
  .trim()
  .min(1, "L'adresse du site est obligatoire.")
  .max(WP_LIMITS.siteUrlMax, `L'adresse du site ne doit pas dépasser ${WP_LIMITS.siteUrlMax} caractères.`);

export const wordpressConnectionInputSchema = z
  .strictObject(
    {
      siteUrl: siteUrlSchema,
      username: usernameSchema.optional(),
      appPassword: appPasswordSchema.optional(),
      defaultCategoryId: idSchema.nullable().optional(),
    },
    { error: "Corps de requête invalide." },
  )
  .refine((v) => (v.username === undefined) === (v.appPassword === undefined), {
    message: "Renseignez l'identifiant et le mot de passe d'application ensemble, ou aucun des deux.",
    path: ["appPassword"],
  });

export type WordPressConnectionInputParsed = z.infer<typeof wordpressConnectionInputSchema>;

/** Corps optionnel du test : vide, ou adresse + identifiant + mot de passe d'application complets. */
export const wordpressTestInputSchema = z
  .strictObject(
    {
      siteUrl: siteUrlSchema.optional(),
      username: usernameSchema.optional(),
      appPassword: appPasswordSchema.optional(),
    },
    { error: "Corps de requête invalide." },
  )
  .refine(
    (v) => {
      const n = [v.siteUrl, v.username, v.appPassword].filter((x) => x !== undefined).length;
      return n === 0 || n === 3;
    },
    { message: "Pour tester d'autres identifiants, renseignez l'adresse, l'identifiant et le mot de passe d'application." },
  );

export type WordPressTestInputParsed = z.infer<typeof wordpressTestInputSchema>;

const newTagSchema = z
  .string({ error: "Nom d'étiquette invalide." })
  .trim()
  .min(1, "Un nom d'étiquette ne peut pas être vide.")
  .max(WP_LIMITS.newTagNameMax, `Un nom d'étiquette ne doit pas dépasser ${WP_LIMITS.newTagNameMax} caractères.`);

export const wordpressPublishRequestSchema = z.strictObject(
  {
    categoryIds: z
      .array(idSchema, { error: "Catégories invalides." })
      .max(WP_LIMITS.categoriesMax, `Au plus ${WP_LIMITS.categoriesMax} catégories.`),
    tagIds: z
      .array(idSchema, { error: "Étiquettes invalides." })
      .max(WP_LIMITS.tagsMax, `Au plus ${WP_LIMITS.tagsMax} étiquettes.`),
    newTags: z
      .array(newTagSchema, { error: "Nouvelles étiquettes invalides." })
      .max(10, "Au plus 10 nouvelles étiquettes.")
      .transform((tags) => {
        const seen = new Set<string>();
        return tags.filter((t) => {
          const k = t.toLowerCase();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
      }),
    excerpt: z
      .string({ error: "L'extrait doit être du texte." })
      .max(WP_LIMITS.excerptMax, `L'extrait ne doit pas dépasser ${WP_LIMITS.excerptMax} caractères.`)
      .default(""),
    createNew: z.boolean({ error: "Valeur invalide." }).optional(),
    includeStructuredData: z.boolean({ error: "Valeur invalide." }).default(false),
  },
  { error: "Corps de requête invalide." },
);

export type WordPressPublishRequestParsed = z.infer<typeof wordpressPublishRequestSchema>;

/* Vérifications de compatibilité avec types.ts (erreur de compilation en cas de dérive). */
type Assignable<T, U extends T> = U;
export type ConnectionSchemaCompat = Assignable<WordPressConnectionInput, WordPressConnectionInputParsed>;
export type PublishSchemaCompat = Assignable<WordPressPublishRequest, WordPressPublishRequestParsed>;
