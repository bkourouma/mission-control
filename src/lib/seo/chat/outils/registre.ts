/**
 * Registre des outils du chat avec le superviseur SEO : agrège les listes des lots 2 (`lecture/`), 3 (`actions/`) et
 * 4 (`taches/`), plus le méta-outil `charger_outils` (lot 7). Aucun calcul à l'import : les vérifications sont faites à l'appel
 * (une centaine d'outils, coût négligeable). Rien n'est mémoïsé : `OUTILS_MODE_STRICT` est relue par `schemaOutilApi` à chaque appel.
 *
 * Échec fermé : un outil qui ne passe pas `verifierIntegrite` (nom en double, schéma non strict, politique absente, groupe
 * inconnu, écriture dans le noyau…) n'est ni proposé au modèle (`outilsPourApi`) ni trouvable (`trouverOutil`) ; le problème est
 * écrit dans `console.error`. Le test d'intégrité (`registre.test.ts`) vérifie les listes RÉELLES et échoue avant toute mise en ligne.
 *
 * CHARGEMENT PAR GROUPES (lot 7, `groupes.ts`) — les définitions des outils ne partent plus toutes à chaque appel du modèle :
 * - `outilsPourApi(outils, groupes)` ne renvoie que le NOYAU et les groupes demandés, TRIÉS PAR NOM : pour une même liste de
 *   groupes, la liste et sa sérialisation sont identiques d'un appel à l'autre, quel que soit l'ordre des tableaux sources ou des
 *   groupes demandés (cache du fournisseur stable) ;
 * - `trouverOutil` reste sur le registre COMPLET : la confirmation et l'exécution d'un appel enregistré ne dépendent JAMAIS des
 *   groupes chargés. C'est le moteur qui refuse (`OUTIL_NON_CHARGE`, sans ligne exécutable) l'appel d'un outil que le modèle
 *   n'avait pas dans sa liste ;
 * - charger un groupe n'accorde AUCUN droit : validation des entrées, politique de confirmation, isolation par site, masquage et
 *   plafonds sont ceux de l'outil, quel que soit son groupe ;
 * - le noyau ne contient AUCUNE écriture (problème d'intégrité, outil écarté) et contient `charger_outils`.
 */
import { buildJsonSchema } from "@/lib/seo/ai/client";
import { CHAT_TOOL_KINDS } from "../types";
import { OUTILS_ACTIONS } from "./actions";
import { creerOutilChargerOutils, type EntreeCatalogue } from "./charger-outils";
import { NOM_OUTIL_MAX, NOM_OUTIL_REGEX, problemesSchemaApi, schemaOutilApi, type OutilApi, type OutilChat } from "./contrat";
import {
  estGroupeOutil,
  GROUPE_NOYAU,
  GROUPES_OUTILS,
  groupesEffectifs,
  NOM_CHARGER_OUTILS,
  NOMS_GROUPES,
  type DefinitionGroupe,
  type GroupeOutil,
} from "./groupes";
import { OUTILS_DOCUMENTS } from "./documents";
import { OUTILS_LECTURE } from "./lecture";
import { OUTILS_TACHES } from "./taches";

/** Méta-outil `charger_outils`, branché sur le registre COMPLET (catalogue et groupes lus à chaque appel). */
export const OUTIL_CHARGER_OUTILS: OutilChat = creerOutilChargerOutils({
  catalogue: () => catalogueGroupes(),
  groupeDe: (nom) => groupeDe(nom),
});

/** Tous les outils déclarés (lecture, actions, tâches), dans cet ordre, puis `charger_outils`. */
export function tousLesOutils(): readonly OutilChat[] {
  return [...OUTILS_LECTURE, ...OUTILS_ACTIONS, ...OUTILS_TACHES, ...OUTILS_DOCUMENTS, OUTIL_CHARGER_OUTILS];
}

const estObjet = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const texteNonVide = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const MODES = new Set(["JAMAIS", "TOUJOURS", "SELON_ENTREES"]);
/** Tri par nom indépendant de la langue du serveur (ordre des unités de code). */
const parNom = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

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

  // Groupe de chargement.
  if (outil.groupe === undefined) p(`champ obligatoire « groupe » manquant (${NOMS_GROUPES.join(", ")})`);
  else if (!estGroupeOutil(outil.groupe)) p(`groupe inconnu (${NOMS_GROUPES.join(", ")})`);
  else if (outil.groupe === GROUPE_NOYAU && genre === "ECRITURE") p("le noyau ne contient aucune écriture : rangez l'outil dans un groupe chargeable");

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

/** Problèmes de la liste des groupes elle-même : noms uniques, noyau présent et seul toujours chargé. */
export function problemesGroupes(groupes: readonly DefinitionGroupe[] = GROUPES_OUTILS): string[] {
  const problemes: string[] = [];
  const vus = new Map<string, number>();
  for (const g of groupes) vus.set(g.nom, (vus.get(g.nom) ?? 0) + 1);
  for (const [nom, n] of vus) if (n > 1) problemes.push(`groupe en double : « ${nom.slice(0, 80)} » (${n} définitions)`);
  const noyau = groupes.filter((g) => g.nom === GROUPE_NOYAU);
  if (noyau.length === 0) problemes.push(`groupe « ${GROUPE_NOYAU} » absent`);
  else if (noyau.some((g) => !g.toujoursCharge)) problemes.push(`le groupe « ${GROUPE_NOYAU} » doit être toujours chargé`);
  if (groupes.some((g) => g.nom !== GROUPE_NOYAU && g.toujoursCharge)) problemes.push(`seul le groupe « ${GROUPE_NOYAU} » est toujours chargé`);
  return problemes;
}

export interface OptionsIntegrite {
  /** Liste des groupes contrôlée (défaut : `GROUPES_OUTILS`). */
  groupes?: readonly DefinitionGroupe[];
  /**
   * Vrai : `outils` est le registre COMPLET (chaque groupe chargeable a au moins un outil, le noyau contient `charger_outils`).
   * Défaut : vrai quand `outils` n'est pas fourni (registre réel), faux pour une liste partielle fabriquée par un test.
   */
  registreComplet?: boolean;
}

/**
 * Liste des problèmes d'intégrité (vide si tout va bien) : champs obligatoires, format et unicité des noms, description et
 * libellé non vides, groupe valide (jamais une écriture dans le noyau), politique de confirmation (obligatoire en écriture,
 * jamais en lecture), schéma objet convertible en JSON Schema strict ; noms de groupes uniques ; pour le registre complet,
 * chaque groupe chargeable a au moins un outil et le noyau contient `charger_outils`.
 */
export function verifierIntegrite(outils?: readonly unknown[], options: OptionsIntegrite = {}): string[] {
  const liste = outils ?? tousLesOutils();
  const complet = options.registreComplet ?? outils === undefined;
  const groupes = options.groupes ?? GROUPES_OUTILS;
  const problemes = liste.flatMap((o, i) => problemesOutil(o, i));
  const vus = new Map<string, number>();
  for (const o of liste) if (estObjet(o) && typeof o.nom === "string") vus.set(o.nom, (vus.get(o.nom) ?? 0) + 1);
  for (const [nom, n] of vus) if (n > 1) problemes.push(`nom en double : « ${nom.slice(0, 80)} » (${n} outils)`);
  problemes.push(...problemesGroupes(groupes));
  if (complet) {
    const groupeDOutil = (o: unknown): unknown => (estObjet(o) ? o.groupe : undefined);
    for (const g of groupes) {
      if (g.toujoursCharge) continue;
      if (!liste.some((o) => groupeDOutil(o) === g.nom)) problemes.push(`groupe « ${g.nom.slice(0, 80)} » sans aucun outil`);
    }
    const charger = liste.find((o) => estObjet(o) && o.nom === NOM_CHARGER_OUTILS);
    if (!charger) problemes.push(`le noyau doit contenir « ${NOM_CHARGER_OUTILS} »`);
    else if (groupeDOutil(charger) !== GROUPE_NOYAU) problemes.push(`« ${NOM_CHARGER_OUTILS} » doit être dans le groupe « ${GROUPE_NOYAU} »`);
  }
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

/**
 * Outil exposé portant ce nom, ou `undefined` (inconnu, en double ou écarté pour un défaut d'intégrité). Cherché dans le registre
 * COMPLET, indépendamment des groupes chargés (c'est ce qui rend confirmation et exécution indépendantes des groupes).
 */
export function trouverOutil(nom: string, outils: readonly OutilChat[] = tousLesOutils()): OutilChat | undefined {
  if (typeof nom !== "string" || nom === "") return undefined;
  if (!outils.some((o) => o.nom === nom)) return undefined;
  return outilsExposes(outils).find((o) => o.nom === nom);
}

/**
 * Groupe de l'outil portant ce nom (registre complet), ou `undefined` si le nom est inconnu, en double ou si son groupe n'est pas
 * valide. Recherche simple (sans contrôle complet d'intégrité) : l'exécution passe de toute façon par `trouverOutil`.
 */
export function groupeDe(nom: string, outils: readonly OutilChat[] = tousLesOutils()): GroupeOutil | undefined {
  if (typeof nom !== "string" || nom === "") return undefined;
  const trouves = outils.filter((o) => o.nom === nom);
  if (trouves.length !== 1) return undefined;
  const groupe: unknown = trouves[0]!.groupe;
  return estGroupeOutil(groupe) ? groupe : undefined;
}

/** Catalogue des groupes (ordre de `GROUPES_OUTILS`) : libellé et noms des outils EXPOSÉS du groupe, triés. */
export function catalogueGroupes(outils: readonly OutilChat[] = tousLesOutils()): EntreeCatalogue[] {
  const exposes = outilsExposes(outils);
  return GROUPES_OUTILS.map((g) => ({
    nom: g.nom,
    libelle: g.libelle,
    toujoursCharge: g.toujoursCharge,
    outils: exposes
      .filter((o) => o.groupe === g.nom)
      .map((o) => o.nom)
      .sort(parNom),
  }));
}

/**
 * Liste `tools` de l'API compatible OpenAI (OpenRouter) : les outils exposés du NOYAU et des `groupes` demandés (noms inconnus
 * ignorés), au format `schemaOutilApi`, TRIÉS PAR NOM. Sans `groupes` : le noyau seul.
 */
export function outilsPourApi(outils: readonly OutilChat[] = tousLesOutils(), groupes: Iterable<string> = []): OutilApi[] {
  const ensemble = groupesEffectifs(groupes);
  const choisis = outilsExposes(outils)
    .filter((o) => estGroupeOutil(o.groupe) && ensemble.has(o.groupe))
    .sort((a, b) => parNom(a.nom, b.nom));
  const api: OutilApi[] = [];
  for (const outil of choisis) {
    try {
      api.push(schemaOutilApi(outil));
    } catch (erreur) {
      console.error(`[chat] outil écarté de l'API : ${erreur instanceof Error ? erreur.message : String(erreur)}`);
    }
  }
  return api;
}
