/**
 * Superviseur SEO : boîte de réception unique des recommandations (voir docs/ARCHITECTURE.md, « Superviseur SEO »).
 * Point d'entrée du module ; le worker importe directement `config`, `passage` et `suivi-pr`.
 */
export * from "./config";
export * from "./empreinte";
export * from "./github";
export * from "./journal";
export * from "./masque";
export * from "./passage";
export * from "./pr-status";
export * from "./statuts";
export * from "./store";
export * from "./suivi-pr";
export * from "./types";
