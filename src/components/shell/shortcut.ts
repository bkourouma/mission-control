/** Ctrl+K (ou Cmd+K) : ouvre ou ferme la recherche rapide, sauf si un autre composant a déjà pris la touche. */
export function isPaletteShortcut(event: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
  defaultPrevented: boolean;
}): boolean {
  if (event.defaultPrevented || event.repeat || event.altKey || event.shiftKey) return false;
  return (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k";
}

/** Classe posée sur la palette, pour la distinguer des autres dialogues. */
export const PALETTE_MARKER = "mc-palette";

/**
 * Dialogues, tiroirs et menus réellement ouverts. Base UI pose `data-open` sur ses fenêtres (`role` dialog,
 * alertdialog ou menu) sans forcément `aria-modal` ; `data-open` écarte les confirmations écrites dans la page.
 */
const OVERLAY_SELECTOR = '[role="dialog"][data-open],[role="alertdialog"][data-open],[role="menu"][data-open],[aria-modal="true"]';

export function openOverlays(root: ParentNode): { isPalette: boolean }[] {
  return Array.from(root.querySelectorAll(OVERLAY_SELECTOR), (el) => ({ isPalette: el.querySelector(`.${PALETTE_MARKER}`) !== null }));
}

/** Palette ouverte : Ctrl+K la referme. Sinon, toute autre fenêtre ouverte bloque le raccourci. */
export function shortcutBlocked(overlays: readonly { isPalette: boolean }[]): boolean {
  return overlays.length > 0 && !overlays.some((o) => o.isPalette);
}
