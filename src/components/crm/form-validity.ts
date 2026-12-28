/**
 * Contrôle des contraintes natives pour les formulaires posés en `noValidate` (logique pure, testée seule).
 * Un champ date ou nombre saisi à moitié a `value === ""` : seul `validity.badInput` le distingue d'un champ vide.
 */

const FLAGS = ["badInput", "valueMissing", "typeMismatch", "patternMismatch", "tooShort", "tooLong", "rangeUnderflow", "rangeOverflow", "stepMismatch"] as const;
export type ValidityFlag = (typeof FLAGS)[number];

/** Ce qu'on lit d'un élément du formulaire (compatible avec les éléments de `form.elements`). */
export interface ControlLike {
  id: string;
  type?: string;
  min?: string;
  max?: string;
  validity?: Partial<Record<ValidityFlag, boolean>>;
}

export function nativeMessage(c: ControlLike, flag: ValidityFlag): string {
  const isDate = c.type === "date" || c.type === "datetime-local";
  switch (flag) {
    case "badInput":
      if (c.type === "datetime-local") return "Saisie incomplète : renseignez la date et l'heure en entier, ou videz le champ.";
      if (c.type === "date") return "Saisie incomplète : renseignez la date en entier, ou videz le champ.";
      if (c.type === "number") return "Saisissez un nombre entier, ou videz le champ.";
      return "Saisie incomplète ou illisible.";
    case "valueMissing":
      return "Ce champ est obligatoire.";
    case "typeMismatch":
      return c.type === "email" ? "Adresse e-mail invalide (ex. nom@exemple.com)." : "Adresse invalide.";
    case "patternMismatch":
      return "Format invalide.";
    case "tooShort":
      return "Texte trop court.";
    case "tooLong":
      return "Texte trop long.";
    case "rangeUnderflow":
      return isDate ? "Date trop ancienne." : `${c.min} au minimum.`;
    case "rangeOverflow":
      return isDate ? "Date trop lointaine : vérifiez l'année." : `${c.max} au maximum.`;
    case "stepMismatch":
      return isDate ? "Heure non acceptée." : "Saisissez un nombre entier.";
  }
}

/**
 * Réunit les règles propres au formulaire (`custom`) et les contraintes natives des champs `${prefix}…`.
 * La règle propre l'emporte, sauf pour une saisie incomplète. `firstId` = premier champ en erreur, dans l'ordre à l'écran.
 */
export function validateControls(
  controls: Iterable<ControlLike>,
  prefix: string,
  custom: Record<string, string | undefined>,
  ignore: Record<string, ValidityFlag[]> = {},
): { errors: Record<string, string>; firstId: string | undefined } {
  const errors: Record<string, string> = {};
  for (const [k, v] of Object.entries(custom)) if (v) errors[k] = v;
  let firstId: string | undefined;
  for (const c of controls) {
    if (!c.id?.startsWith(prefix)) continue;
    const key = c.id.slice(prefix.length);
    const flag = FLAGS.find((f) => c.validity?.[f] && !ignore[key]?.includes(f));
    if (flag && (flag === "badInput" || !errors[key])) errors[key] = nativeMessage(c, flag);
    if (errors[key]) firstId ??= c.id;
  }
  return { errors, firstId };
}

/** Règles du formulaire d'événement qui ne dépendent pas du navigateur. */
export function eventFormErrors(f: { title: string; venueName: string; startsAt: string; capacity: string }, productId: string): Record<string, string> {
  const found: Record<string, string> = {};
  if (!f.title.trim()) found.title = "Donnez un titre à l'événement.";
  if (!productId) found.productId = "Choisissez le produit ou service présenté.";
  if (!f.venueName.trim()) found.venueName = "Indiquez le lieu (hôtel, salle…).";
  if (!f.startsAt) found.startsAt = "Indiquez la date et l'heure de début.";
  if (f.capacity && !(Number.isInteger(Number(f.capacity)) && Number(f.capacity) >= 1)) found.capacity = "Au moins 1 place, ou laissez vide.";
  return found;
}
