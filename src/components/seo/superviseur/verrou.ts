import { runLocked } from "@/components/seo/actions/action-lock";

/**
 * Verrou synchrone contre le double clic (pur) : une seule écriture à la fois par clé. L'état React (`disabled`) n'arrive qu'au
 * rendu suivant (et `isPending` de react-query encore plus tard) : la prise du verrou, elle, est immédiate.
 */
export interface Verrou {
  /** Vrai si le verrou est pris par cet appel ; faux si une écriture de même clé est déjà en cours. */
  prendre: (cle?: string) => boolean;
  liberer: (cle?: string) => void;
}

export function creerVerrou(): Verrou {
  const pris = new Set<string>();
  return {
    prendre(cle = "") {
      if (pris.has(cle)) return false;
      pris.add(cle);
      return true;
    },
    liberer(cle = "") {
      pris.delete(cle);
    },
  };
}

/** Exécute `action` sous verrou, toujours libéré ensuite ; rejette avec un message affichable si la même demande est déjà partie. */
export const sousVerrou = <T>(verrou: Verrou, cle: string, action: () => T | Promise<T>): Promise<T> =>
  runLocked({ acquire: verrou.prendre, release: verrou.liberer }, cle, action);
