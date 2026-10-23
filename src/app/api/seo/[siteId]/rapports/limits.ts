/** Plafond du corps d'un rapport (création ou modification) : jusqu'à 3 images de 300 Ko en base64 et 40 blocs. */
export const REPORT_BODY_MAX_BYTES = 1_600_000;

/** Plafond des autres corps (période, résumé) : 16 Ko. */
export const SMALL_BODY_MAX_BYTES = 16 * 1024;
