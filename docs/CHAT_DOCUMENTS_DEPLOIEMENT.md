# Chat superviseur : pièces jointes et documents — note de déploiement

Branche `feat/chat-documents` (non fusionnée : fusionner sur `master` déclenche le déploiement automatique sur le VPS).

## Ce que ça ajoute
- **Chat** : bouton « Joindre un fichier » (et glisser-déposer) dans la saisie, pastilles avec l'état de lecture, retrait avant envoi, pastilles dans le message envoyé.
- **Outils du superviseur** (groupe « documents », chargé par `charger_outils`) : `lister_fichiers_joints`, `lire_fichier_joint` (pages de 8 000 caractères), `creer_document`, `lire_document_complet`, `modifier_document`, `exporter_document` ; `supprimer_fichier_joint` dans le groupe « suppressions » (toujours confirmé). Aucun appel IA payant.
- **Carte « document »** dans le fil avec lien vers l'écran Rédaction.
- **Écran Rédaction** : bouton « Markdown » (éditeur + aperçu, enregistre une NOUVELLE version, import .md/.txt/.docx comme nouvelle version), exports PDF et Markdown en plus de Word/HTML.

## Migration
`prisma/migrations/20261217090000_chat_pieces_jointes` : crée `SeoChatAttachment` (additive, aucune donnée existante touchée). SQL de retour en commentaire dans le fichier. Appliquée par `prisma migrate deploy` au démarrage habituel.

## Variables d'environnement (toutes facultatives)
| Variable | Défaut | Rôle |
|---|---|---|
| `CHAT_ATTACH_DIR` | `data/chat-pieces-jointes` | Dossier de stockage (hors webroot). Sur le VPS : sous le volume `mission-control-data:/app/data`, donc conservé entre déploiements |
| `CHAT_ATTACH_MAX_MB` | 10 (plafond 50) | Taille maximale par fichier |
| `CHAT_ATTACH_MAX_FILES` | 5 (plafond 20) | Fichiers par message |
| `CHAT_ATTACH_SITE_MONTH_QUOTA_MB` | 200 | Quota de stockage par site et par mois |
| `CHAT_ATTACH_CLAMAV_HOST` / `_PORT` | absent / 3310 | Antivirus clamd. Si l'hôte est défini mais injoignable, le dépôt est refusé (échec fermé) |
| `CHAT_ATTACH_OCR` | `on` | Réserve pour l'OCR des images (non implémenté : les images sont stockées, statut « contenu non lu ») |
| `CHAT_ATTACH_EXTRACT_MAX_CHARS` | 200000 (plafond 1 000 000) | Plafond de texte extrait par fichier |
| `CHAT_ATTACH_EXTRACT_MAX_PAGES` | 200 | Pages PDF lues au plus |
| `CHAT_ATTACH_EXTRACT_TIMEOUT_S` | 30 | Délai d'extraction |

## Stockage
Fichiers sous `AAAA-MM/<48 hex aléatoires>` (aucun nom d'origine sur le disque), droits 0600, jamais servis comme fichiers statiques : téléchargement uniquement par la route authentifiée (`attachment`, `nosniff`, CSP sandbox) et seulement pour la conversation de l'URL. Le worker (entretien du chat) reprend les extractions bloquées > 5 min et purge les pièces jamais envoyées après 24 h.

## Sécurité
- Type vérifié sur le CONTENU (signatures), accord avec l'extension ; refusés : PDF/Office chiffrés ou protégés, anciens formats OLE, macros (`vbaProject`), archives piégées, exécutables.
- Texte extrait : caractères de contrôle retirés, secrets et e-mails masqués (`[e-mail masqué]`), puis encadré « DONNÉES NON FIABLES [repère] » pour le modèle.
- **Un fichier ne déclenche jamais d'écriture** : si `lire_fichier_joint` a réussi dans le tour en cours, `creer_document` / `modifier_document` demandent une confirmation à l'écran (sinon ils s'exécutent sans confirmation, comme demandé). Écart assumé avec « sans confirmation » pour ce seul cas.
- Journal : chaque appel d'outil est dans `SeoChatToolCall`.

## Limites connues
- Le contenu CRM n'est pas détectable dans un fichier : seuls secrets et e-mails sont masqués.
- Export PDF : dépend de Chromium (`AUDIT_CHROMIUM_PATH`) ; sans lui la route répond 503 `pdf_unavailable` avec un message clair.
- Entrées d'outil documentaire jusqu'à 60 000 caractères (autres outils : 16 000) : un gros document est rejoué dans l'historique du chat, donc coûte des jetons aux tours suivants.
- Le bouton « joindre » exige une conversation ouverte (créer d'abord « Nouvelle discussion »).
- Le lien de la carte « document » n'apparaît que si l'appel a réussi sans confirmation ; après confirmation, le lien est donné dans le texte de la réponse.
- Dépendances ajoutées : `pdf-parse`, `mammoth`, `exceljs`, `marked` (déclarées `serverExternalPackages` dans `next.config.ts`). Le lockfile a été corrigé à la main (entrées `@emnapi`) : surveiller que `npm ci` passe sous Linux au CI.

## Non vérifié
Rien n'a été exécuté sur Linux/VPS : droits 0600, extraction dans le build de production, `npm ci` Linux, PDF via Chromium, ClamAV réel. Vérifié en local : tests (extraction PDF/DOCX/XLSX réels, routes avec base SQLite), `tsc`, `eslint`, `next build`, et à l'écran (dépôt d'un fichier + pastille « Prêt », éditeur Markdown + aperçu + nouvelle version). Pas d'essai avec une vraie clé Anthropic (envoi d'un message avec fichier et outils).
