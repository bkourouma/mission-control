/** Formes échangées entre l'API IndexNow du tableau de bord et l'écran (aucune dépendance serveur). */

export interface IndexNowSubmissionDto {
  id: number;
  createdAt: string;
  urlCount: number;
  /** Échantillon des premières URL envoyées (20 au plus). */
  urlsSample: string[];
  /** Code HTTP de la réponse ; null = aucune réponse. */
  httpStatus: number | null;
  ok: boolean;
  /** Motif en français, sans secret. */
  error: string | null;
}

export interface IndexNowStateDto {
  siteId: string;
  domain: string;
  archived: boolean;
  /** Clé publique du site ; null = IndexNow non configuré. */
  key: string | null;
  /** Nom du fichier à déposer à la racine (« {clé}.txt »). */
  keyFileName: string | null;
  /** Adresse où le fichier doit être joignable. */
  keyFileUrl: string | null;
  /** Contenu exact du fichier : la clé seule. */
  keyFileContent: string | null;
  /** Nombre maximal d'adresses par envoi depuis l'écran. */
  maxUrlsPerSend: number;
  history: IndexNowSubmissionDto[];
}

export type IndexNowVerifyStatus = "ok" | "different" | "not_found" | "unreachable";

export interface IndexNowVerifyResult {
  status: IndexNowVerifyStatus;
  /** Code HTTP obtenu, s'il y en a un. */
  httpStatus: number | null;
  /** Phrase en français prête à afficher. */
  message: string;
  url: string;
}

export interface IndexNowSendResult {
  id: number;
  ok: boolean;
  httpStatus: number | null;
  urlCount: number;
  message: string;
}
