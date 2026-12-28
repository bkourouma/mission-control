/**
 * Verrou anti double déclenchement : tant que l'action d'une clé n'est pas terminée, un nouvel appel avec la même clé
 * ne la relance pas et reçoit la même promesse. L'action démarre immédiatement (le formulaire est lu à temps).
 */
export function verrouiller(enCours: Map<string, Promise<unknown>>, cle: string, action: () => unknown): Promise<unknown> {
  let promesse = enCours.get(cle);
  if (!promesse) {
    promesse = (async () => action())().finally(() => enCours.delete(cle));
    enCours.set(cle, promesse);
  }
  return promesse;
}

/** Demande partie et sans réponse. `bouton` : la commande de l'écran qui l'a envoyée, à montrer en attente. */
export interface Requete {
  site: string;
  bouton: string;
  /** L'écran (une ouverture) qui l'a envoyée : lui seul a encore de quoi appliquer la réponse. */
  ecran: object;
}

/**
 * Demandes sans réponse, gardées hors de l'écran : le quitter puis y revenir ne permet pas de renvoyer la même, et l'écran
 * rouvert sait qu'elles sont en cours (`liste`, à lire avec `useSyncExternalStore`) et quand elles se terminent (`surFin`).
 */
export function creerRegistre() {
  const promesses = new Map<string, Promise<unknown>>();
  const abonnes = new Set<() => void>();
  const fins = new Set<(requete: Requete) => void>();
  let enCours: readonly Requete[] = [];
  const poser = (liste: readonly Requete[]) => {
    enCours = liste;
    for (const prevenir of [...abonnes]) prevenir();
  };
  return {
    liste: (): readonly Requete[] => enCours,
    abonner(prevenir: () => void) {
      abonnes.add(prevenir);
      return () => void abonnes.delete(prevenir);
    },
    surFin(prevenir: (requete: Requete) => void) {
      fins.add(prevenir);
      return () => void fins.delete(prevenir);
    },
    /** Vrai si cette demande exacte attend déjà sa réponse. */
    contient: (site: string, cle: string): boolean => promesses.has(`${site}:${cle}`),
    /** Envoie la demande, ou rend la promesse de celle qui est déjà partie. Toujours libérée : succès, échec ou exception. */
    lancer(requete: Requete, cle: string, action: () => unknown): Promise<unknown> {
      return verrouiller(promesses, `${requete.site}:${cle}`, async () => {
        poser([...enCours, requete]);
        try {
          return await action();
        } finally {
          poser(enCours.filter((r) => r !== requete));
          for (const prevenir of [...fins]) prevenir(requete);
        }
      });
    },
  };
}
