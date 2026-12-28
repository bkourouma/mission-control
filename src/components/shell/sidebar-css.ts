/**
 * Mise en repli de la barre latérale sans attendre React (logique pure, testée dans sidebar-css.test.ts).
 *
 * <html data-mc-sidebar-default="rail|expanded" data-mc-sidebar-seo="rail|expanded"> : choix mémorisés (absent : automatique).
 * <aside class="mc-sidebar" data-context="default|seo"> : contexte de la page, connu du serveur.
 * Repères dans la barre : mc-wide-only (dépliée), mc-rail-only (repliée), mc-label (texte lu mais masqué en rail),
 * mc-item (contenu centré en rail), mc-stack (rangée empilée en rail).
 */

import { AUTO_QUERIES, STORAGE_KEYS, type SidebarContext } from "./sidebar-mode";

const CONTEXTS: readonly SidebarContext[] = ["default", "seo"];

export function choiceAttribute(context: SidebarContext): string {
  return `data-mc-sidebar-${context}`;
}

/** Script en ligne, exécuté pendant la lecture du HTML : chaîne constante, sans donnée de la page. */
export const BOOT_SCRIPT = `try{${CONTEXTS.map(
  (c) =>
    `var v=localStorage.getItem("${STORAGE_KEYS[c]}");if(v==="rail"||v==="expanded")document.documentElement.setAttribute("${choiceAttribute(c)}",v);`,
).join("")}}catch(e){}`;

function railRules(scope: string): string {
  return [
    `${scope}{width:4rem}`,
    `${scope} .mc-wide-only{display:none}`,
    // « revert-layer » rend à l'élément l'affichage donné par ses classes Tailwind.
    `${scope} .mc-rail-only{display:revert-layer}`,
    `${scope} .mc-label{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border-width:0}`,
    `${scope} .mc-item{justify-content:center;padding-inline:0}`,
    `${scope} .mc-stack{flex-direction:column}`,
  ].join("");
}

// Hors de toute couche CSS : ces règles l'emportent sur les classes utilitaires.
export const SIDEBAR_CSS = [
  ".mc-sidebar .mc-rail-only{display:none}",
  ...CONTEXTS.flatMap((context) => {
    const aside = `.mc-sidebar[data-context="${context}"]`;
    const attribute = choiceAttribute(context);
    return [
      railRules(`html[${attribute}="rail"] ${aside}`),
      `@media not all and ${AUTO_QUERIES[context]}{${railRules(`html:not([${attribute}]) ${aside}`)}}`,
    ];
  }),
].join("");
