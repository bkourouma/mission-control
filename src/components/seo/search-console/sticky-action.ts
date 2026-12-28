/**
 * Sur ordinateur, la colonne d'action (la dernière) reste visible sans faire défiler le tableau.
 * À poser sur la racine d'un DataTable ou sur un <table>.
 */
export const STICKY_ACTION =
  "lg:[&_tr>:last-child:not([colspan])]:sticky lg:[&_tr>:last-child:not([colspan])]:right-0 lg:[&_tr>:last-child:not([colspan])]:z-1 lg:[&_tr>:last-child:not([colspan])]:shadow-[inset_1px_0_0_var(--border)] lg:[&_tr>th:last-child]:bg-card lg:[&_tr>td:last-child:not([colspan])]:bg-inherit";

/** Même chose à partir de 1280 px seulement : pour une colonne d'action large, qui cacherait les données sur un écran de 1024 px. */
export const STICKY_ACTION_WIDE =
  "xl:[&_tr>:last-child:not([colspan])]:sticky xl:[&_tr>:last-child:not([colspan])]:right-0 xl:[&_tr>:last-child:not([colspan])]:z-1 xl:[&_tr>:last-child:not([colspan])]:shadow-[inset_1px_0_0_var(--border)] xl:[&_tr>th:last-child]:bg-card xl:[&_tr>td:last-child:not([colspan])]:bg-inherit";

/**
 * Colle aussi l'avant-dernière colonne (la valeur triée par défaut) contre la colonne d'action, à poser avec `STICKY_ACTION`.
 * Les décalages sont les largeurs de la cellule de `OptimizeLink` (icône seule sous `2xl`, libellé ensuite).
 */
export const STICKY_BEFORE_ACTION =
  "lg:[&_tr>:nth-last-child(2):not([colspan])]:sticky lg:[&_tr>:nth-last-child(2):not([colspan])]:right-18 2xl:[&_tr>:nth-last-child(2):not([colspan])]:right-40 lg:[&_tr>:nth-last-child(2):not([colspan])]:z-1 lg:[&_tr>:nth-last-child(2):not([colspan])]:shadow-[inset_1px_0_0_var(--border)] lg:[&_tr>th:nth-last-child(2)]:bg-card lg:[&_tr>td:nth-last-child(2):not([colspan])]:bg-inherit";
