/**
 * Isolation de la synthèse : le document plein écran recouvre la coquille du module (et celle de l'application) sans la
 * retirer du DOM. Pour que clavier et lecteurs d'écran ne puissent plus l'atteindre, on pose `inert` et `aria-hidden`
 * sur tous les éléments « cousins » de la racine de la synthèse (les frères de chacun de ses ancêtres, jusqu'au <body>),
 * puis on restaure l'état d'origine au démontage. Logique pure, testée avec des objets simulés (aucun DOM réel).
 */

/** Ce dont la logique a besoin d'un élément du DOM (satisfait par `Element`). */
export type IsolableElement = {
  readonly tagName: string;
  readonly parentElement: IsolableElement | null;
  readonly children: ArrayLike<IsolableElement>;
  hasAttribute(name: string): boolean;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
};

/** Éléments sans contenu interactif ni lisible : on ne les touche pas. */
const IGNORED_TAGS = new Set(["SCRIPT", "STYLE", "LINK", "META", "TEMPLATE", "NOSCRIPT"]);

/** Mémoire de l'état d'origine d'un élément isolé. */
export type IsolationSnapshot = {
  element: IsolableElement;
  hadInert: boolean;
  ariaHidden: string | null;
};

/** Tous les frères des ancêtres de `root` (et de `root` lui-même), jusqu'à la racine du document ; ni `root` ni ses ancêtres. */
export function collectIsolationTargets(root: IsolableElement): IsolableElement[] {
  const targets: IsolableElement[] = [];
  let node: IsolableElement = root;
  for (;;) {
    const parent: IsolableElement | null = node.parentElement;
    if (!parent) break;
    for (let i = 0; i < parent.children.length; i++) {
      const sibling = parent.children[i];
      if (sibling !== node && !IGNORED_TAGS.has(sibling.tagName.toUpperCase())) targets.push(sibling);
    }
    // On s'arrête au <body> : ses frères (<head>) n'ont rien d'atteignable.
    if (parent.tagName.toUpperCase() === "BODY") break;
    node = parent;
  }
  return targets;
}

/** Pose `inert` et `aria-hidden="true"` sur les cibles ; renvoie de quoi tout restaurer. */
export function applyIsolation(targets: readonly IsolableElement[]): IsolationSnapshot[] {
  return targets.map((element) => {
    const snapshot: IsolationSnapshot = { element, hadInert: element.hasAttribute("inert"), ariaHidden: element.getAttribute("aria-hidden") };
    element.setAttribute("inert", "");
    element.setAttribute("aria-hidden", "true");
    return snapshot;
  });
}

/** Remet exactement l'état d'origine (un élément déjà inerte ou déjà masqué avant nous le reste). */
export function restoreIsolation(snapshots: readonly IsolationSnapshot[]): void {
  for (const { element, hadInert, ariaHidden } of snapshots) {
    if (!hadInert) element.removeAttribute("inert");
    if (ariaHidden === null) element.removeAttribute("aria-hidden");
    else element.setAttribute("aria-hidden", ariaHidden);
  }
}

/** Isole la synthèse ; la fonction renvoyée annule l'isolation (à appeler au démontage). */
export function isolate(root: IsolableElement): () => void {
  const snapshots = applyIsolation(collectIsolationTargets(root));
  let done = false;
  return () => {
    if (done) return;
    done = true;
    restoreIsolation(snapshots);
  };
}
