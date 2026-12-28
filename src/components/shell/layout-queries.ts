/**
 * Barre latérale ou barre du bas. La barre latérale demande 768 px de large ET 500 px de haut : un téléphone en
 * paysage garde la barre du bas. Classes écrites en entier (Tailwind les lit ici), à garder alignées sur la requête.
 */
export const DESKTOP_QUERY = "(min-width: 48rem) and (min-height: 500px)";

export const DESKTOP_FLEX = "[@media_(min-width:48rem)_and_(min-height:500px)]:flex";
export const DESKTOP_HIDDEN = "[@media_(min-width:48rem)_and_(min-height:500px)]:hidden";
/** Réserve sous le contenu pour la barre du bas et zones sûres latérales ; la barre latérale gère la gauche. */
export const MAIN_CLASSES =
  "pb-[calc(4.5rem+env(safe-area-inset-bottom))] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] [@media_(min-width:48rem)_and_(min-height:500px)]:pb-0 [@media_(min-width:48rem)_and_(min-height:500px)]:pl-0";
