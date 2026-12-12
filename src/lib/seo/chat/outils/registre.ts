/**
 * Registre des outils du chat avec le superviseur SEO : agrège les listes des lots 2 (`lecture/`), 3 (`actions/`) et
 * 4 (`taches/`). Aucun calcul à l'import : les vérifications sont faites à l'appel (quelques dizaines d'outils, coût négligeable).
 *
 * Échec fermé : un outil qui ne passe pas `verifierIntegrite` (nom en double, schéma non strict, politique absente…) n'est ni
 * proposé au modèle (`outilsPourApi`) ni trouvable (`trouverOutil`) ; le problème est écrit dans `console.error`. Le test
 * d'intégrité (`registre.test.ts`) vérifie les listes RÉELLES et échoue avant toute mise en ligne.
 */
import { buildJsonSchema } from "@/lib/seo/ai/client";
import { CHAT_TOOL_KINDS } from "../types";
import { OUTILS_ACTIONS } from "./actions";
import { NOM_OUTIL_MAX, NOM_OUTIL_REGEX, problemesSchemaApi, schemaOutilApi, type OutilApi, type OutilChat } from "./contrat";
import { OUTILS_LECTURE } from "./lecture";
import { OUTILS_TACHES } from "./taches";

/** Tous les outils déclarés (lecture, actions, tâches), dans cet ordre. */
export function tousLesOutils(): readonly OutilChat[] {
  return [...OUTILS_LECTURE, ...OUTILS_ACTIONS, ...OUTILS_TACHES];
}

const estObjet = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const texteNonVide = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const MODES = new Set(["JAMAIS", "TOUJOURS", "SELON_ENTREES"]);

function designation(outil: unknown, rang: number): string {
  const nom = estObjet(outil) && typeof outil.nom === "string" && outil.nom ? outil.nom : null;
  return nom ? `outil « ${nom.slice(0, 80)} »` : `outil n°${rang + 1}`;
}

/** Problèmes propres à un outil (sans l'unicité du nom, vérifiée sur la liste). */
export function problemesOutil(outil: unknown, rang = 0): string[] {
  const qui = designation(outil, rang);
  if (!estObjet(outil)) return [`${qui} : ce n'est pas un objet outil`];
  const problemes: string[] = [];
  const p = (texte: string) => problemes.push(`${qui} : ${texte}`);

  // Champs obligatoires.
  if (typeof outil.nom !== "string") p("champ obligatoire « nom » manquant");
  else if (!NOM_OUTIL_REGEX.test(outil.nom)) p("nom invalide (snake_case en minuscules ASCII, commençant par une lettre, ex. lire_positions)");
  else if (outil.nom.length > NOM_OUTIL_MAX) p(`nom trop long (${NOM_OUTIL_MAX} caractères au plus)`);
  if (!texteNonVide(outil.description)) p("champ obligatoire « description » manquant ou vide");
  if (!texteNonVide(outil.libelle)) p("champ obligatoire « libelle » manquant ou vide");
  if (typeof outil.executer !== "function") p("champ obligatoire « executer » manquant (fonction)");
  if (outil.resumer !== undefined && typeof outil.resumer !== "function") p("« resumer » doit être une fonction");
  const genre = outil.genre;
  if (typeof genre !== "string" || !(CHAT_TOOL_KINDS as readonly string[]).includes(genre)) p(`champ obligatoire « genre » manquant ou invalide (${CHAT_TOOL_KINDS.join(" ou ")})`);

  // Politique de confirmation.
  const politique = outil.confirmation;
  const politiqueValide =
    estObjet(politique) && typeof politique.mode === "string" && MODES.has(politique.mode) && (politique.mode !== "SELON_ENTREES" || typeof politique.decider === "function");
  if (genre === "ECRITURE") {
    if (politique === undefined) p("un outil ECRITURE doit avoir une politique de confirmation explicite (CONFIRMATION_JAMAIS, CONFIRMATION_TOUJOURS ou mode SELON_ENTREES)");
    else if (!politiqueValide) p("politique de confirmation invalide");
  } else if (genre === "LECTURE" && politique !== undefined && !(politiqueValide && estObjet(politique) && politique.mode === "JAMAIS")) {
    p("un outil LECTURE ne demande jamais de confirmation (politique absente ou CONFIRMATION_JAMAIS)");
  }

  // Schéma.
  const schema = outil.schema;
  if (!estObjet(schema) || typeof schema.safeParse !== "function") p("champ obligatoire « schema » manquant (schéma zod)");
  else {
    try {
      const json = buildJsonSchema(schema as unknown as Parameters<typeof buildJsonSchema>[0]);
      for (const probleme of problemesSchemaApi(json)) p(probleme);
    } catch (erreur) {
      p(`schéma non convertible en JSON Schema strict : ${erreur instanceof Error ? erreur.message : String(erreur)}`);
    }
  }
  return problemes;
}

/**
 * Liste des problèmes d'intégrité (vide si tout va bien) : champs obligatoires, format et unicité des noms, description et
 * libellé non vides, politique de confirmation (obligatoire en écriture, jamais en lecture), schéma objet convertible en
 * JSON Schema strict.
 */
export function verifierIntegrite(outils: readonly unknown[] = tousLesOutils()): string[] {
  const problemes = outils.flatMap((o, i) => problemesOutil(o, i));
  const vus = new Map<string, number>();
  for (const o of outils) if (estObjet(o) && typeof o.nom === "string") vus.set(o.nom, (vus.get(o.nom) ?? 0) + 1);
  for (const [nom, n] of vus) if (n > 1) problemes.push(`nom en double : « ${nom.slice(0, 80)} » (${n} outils)`);
  return problemes;
}

/** Outils sans problème et au nom unique : les seuls proposés au modèle et exécutables. */
export function outilsExposes(outils: readonly OutilChat[] = tousLesOutils()): readonly OutilChat[] {
  const compte = new Map<string, number>();
  for (const o of outils) compte.set(o.nom, (compte.get(o.nom) ?? 0) + 1);
  const exposes: OutilChat[] = [];
  outils.forEach((o, i) => {
    const problemes = problemesOutil(o, i);
    if ((compte.get(o.nom) ?? 0) > 1) problemes.push(`${designation(o, i)} : nom en double`);
    if (problemes.length) console.error(`[chat] outil écarté : ${problemes.join(" ; ")}`);
    else exposes.push(o);
  });
  return exposes;
}

/** Outil exposé portant ce nom, ou `undefined` (inconnu, en double ou écarté pour un défaut d'intégrité). */
export function trouverOutil(nom: string, outils: readonly OutilChat[] = tousLesOutils()): OutilChat | undefined {
  if (typeof nom !== "string" || nom === "") return undefined;
  if (!outils.some((o) => o.nom === nom)) return undefined;
  return outilsExposes(outils).find((o) => o.nom === nom);
}

/** Liste `tools` de l'API compatible OpenAI (OpenRouter) : les outils exposés, au format `schemaOutilApi`. */
export function outilsPourApi(outils: readonly OutilChat[] = tousLesOutils()): OutilApi[] {
  const api: OutilApi[] = [];
  for (const outil of outilsExposes(outils)) {
    try {
      api.push(schemaOutilApi(outil));
    } catch (erreur) {
      console.error(`[chat] outil écarté de l'API : ${erreur instanceof Error ? erreur.message : String(erreur)}`);
    }
  }
  return api;
}
