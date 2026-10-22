/** Politique de réessai des envois WhatsApp, partagée par le moteur d'alertes et la collecte SEO (module pur). */
/** Délai minimal entre deux essais d'un même envoi. */
export const RETRY_DELAY_MS = 5 * 60_000;
/** Nombre d'essais au plus par envoi. */
export const MAX_ATTEMPTS = 3;
