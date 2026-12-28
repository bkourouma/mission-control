/**
 * Garde <meta name="theme-color"> (barre du navigateur, barre d'état de l'appli installée) sur la couleur du thème CHOISI.
 * Exécuté avant l'affichage, puis à chaque changement de classe de <html> par next-themes (choix, système, autre onglet).
 * La couleur vient de --browser-chrome (globals.css) ; React ne gère pas cette balise, il ne peut donc pas la remettre à zéro.
 */
export const THEME_COLOR_SCRIPT = `(function(){var root=document.documentElement;function sync(){var color=getComputedStyle(root).getPropertyValue("--browser-chrome").trim();if(!color)return;var meta=document.querySelector('meta[name="theme-color"]');if(!meta){meta=document.createElement("meta");meta.name="theme-color";document.head.appendChild(meta)}meta.content=color}sync();new MutationObserver(sync).observe(root,{attributes:true,attributeFilter:["class"]})})()`;
