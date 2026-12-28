/**
 * Feuille de style d'impression de la synthèse (composant serveur, une balise <style>).
 *
 * Choix : la page est un « document plein écran » (`fixed inset-0`) posé AU-DESSUS de la coquille du module (barre
 * latérale, onglets, en-tête de l'audit) sans modifier ces fichiers. À l'impression, un bloc fixe défilant serait coupé
 * à une seule page, et une coquille seulement rendue invisible garderait sa hauteur (pages blanches en tête).
 * On procède donc en deux niveaux :
 *  - navigateurs récents (`:has()`) : tout ce qui n'est ni la racine de la synthèse, ni l'un de ses ancêtres, ni l'un
 *    de ses descendants passe en `display: none` (aucune hauteur occupée) ; les ancêtres deviennent de simples blocs
 *    sans marge, sans hauteur minimale ni défilement ; la racine repasse en flux normal et se découpe en pages A4 ;
 *  - repli (navigateurs sans `:has()`) : tout est invisible sauf la racine, placée en absolu en haut de la page.
 * Thème clair forcé (jetons du thème redéfinis) et couleurs de fond imprimées (`print-color-adjust: exact`) : sans cela
 * les navigateurs retirent les fonds (jauge, pastilles, barres de répartition illisibles).
 * C'est une page imprimable, pas un vrai PDF : le PDF est produit par le navigateur (« Enregistrer au format PDF »).
 */
export const SYNTHESE_ROOT_ATTR = "data-synthese-root";

const R = `[${SYNTHESE_ROOT_ATTR}]`;

export const PRINT_CSS = `
@media print {
  @page { size: A4; margin: 12mm; }
  html, body { background: #fff !important; height: auto !important; min-height: 0 !important; overflow: visible !important; }
  ${R}, ${R} * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  body * { visibility: hidden !important; }
  ${R}, ${R} * { visibility: visible !important; }
  ${R} {
    position: absolute !important; top: 0 !important; left: 0 !important; right: auto !important; bottom: auto !important;
    width: 100% !important; height: auto !important; min-height: 0 !important; overflow: visible !important;
    margin: 0 !important; padding: 0 !important;
    color-scheme: light;
    --background: oklch(1 0 0); --foreground: oklch(0.145 0 0); --card: oklch(1 0 0); --card-foreground: oklch(0.145 0 0);
    --muted: oklch(0.97 0 0); --muted-foreground: oklch(0.45 0 0); --border: oklch(0.85 0 0);
    --urgent: oklch(0.577 0.245 27.325); --high: oklch(0.646 0.16 55); --ok: oklch(0.6 0.15 150); --info: oklch(0.55 0.16 255);
    --primary: oklch(0.45 0.2 270); --primary-foreground: oklch(1 0 0); --success: oklch(0.5 0.14 150); --warning: oklch(0.52 0.13 60);
    background: #fff !important; color: #111 !important;
    break-before: avoid !important;
  }
  @supports selector(:has(*)) {
    body * { visibility: visible !important; }
    body *:not(:has(${R})):not(${R}):not(${R} *) { display: none !important; }
    body, body :has(${R}) {
      display: block !important; position: static !important; height: auto !important; min-height: 0 !important;
      margin: 0 !important; padding: 0 !important; border: 0 !important; overflow: visible !important;
      transform: none !important; background: #fff !important;
    }
    ${R} { position: static !important; inset: auto !important; z-index: auto !important; }
  }
}
`;

/** Balise <style> à placer dans la racine de la synthèse. */
export function PrintStyles() {
  return <style>{PRINT_CSS}</style>;
}
