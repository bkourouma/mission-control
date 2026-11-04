# Feuille de route

État consolidé du 4 novembre 2026 : le module SEO, le superviseur et l'autopilote sont développés. La mise en service se suit dans [la recette d'exploitation](superviseur/RECETTE.md) et [les contrats des sites](superviseur/sites.json). Les cases décrivent l'implémentation, pas une certification du fonctionnement de chaque intégration en production.

Légende : ✅ livré et testé · 🟡 livré mais à valider avec tes vrais comptes · ⬜ à faire — effort **S** (≤ ½ j) · **M** (1-2 j) · **L** (3 j+).

## Ce qui existe déjà

### Phase 0 — Fondations ✅
- Next.js 16 + Tailwind 4 + shadcn/ui (thème sombre), Prisma 7 + SQLite (WAL), migrations, `.env` validé.
- Chiffrement AES-256-GCM des secrets, mot de passe du dashboard, protection CSRF, jeton des webhooks.
- 100+ tests automatiques, dont les connecteurs IMAP et SMTP contre de vrais serveurs locaux (`npm test`).

### Phase 1 — Hub emails multi-comptes
| | |
|---|---|
| ✅ | N comptes : Gmail (OAuth2) + IMAP/SMTP, test de connexion avant enregistrement, présélections (Gmail, Outlook, Yahoo, iCloud, Zoho, Infomaniak) |
| ✅ | Boîte globale : tous comptes mélangés, filtres compte / priorité / statut (Lu · Non lu · Nécessite action · En attente), recherche plein texte, tri récents / urgents d'abord, pagination infinie |
| ✅ | Badge d'urgence + score expliqué (« pourquoi ? »), résumé d'une ligne, VIP configurables (`VIP_SENDERS`) |
| ✅ | Actions : lu/non lu, archiver (répercutés sur Gmail/IMAP), « nécessite action », « en attente » ; raccourcis clavier `j k u e` |
| ✅ | Worker : sondage + **IMAP IDLE** (nouveau mail en ~2 s), Gmail incrémental (historyId), verrou anti-doublon, backoff, « reconnexion requise » |
| ✅ | Compteurs de non-lus par compte (valeur du serveur), rafraîchis toutes les 15 s |
| 🟡 | **Gmail OAuth réel** : le code est testé contre une fausse API Gmail, mais il n'a pas pu être exercé avec un vrai compte Google (il faut tes identifiants Google Cloud — [GMAIL_SETUP.md](GMAIL_SETUP.md)) |

### Phase 2 — Écran d'accueil
| | |
|---|---|
| ✅ | 4 blocs : bandeau de statut, emails importants (10 derniers), journal OpenClaw & VPS, projets + WhatsApp |
| ✅ | Webhooks `POST /api/ingest/openclaw` (tâches + battement de cœur) et `/api/ingest/whatsapp` |
| ⬜ S | **Brancher OpenClaw pour de vrai** : script/cron côté VPS qui envoie un battement de cœur toutes les minutes et rapporte chaque tâche (exemples `curl` dans le README) |
| ⬜ S | Brancher ta passerelle WhatsApp (Evolution API / Baileys / Twilio) sur le webhook |

## Étapes pour démarrer la Phase 1 en conditions réelles

1. **Regarder** : `npm run dev:all`, ouvre <http://localhost:3000> — les données de démonstration montrent le résultat attendu (`npm run db:unseed` pour les retirer).
2. **Premier vrai compte, sans configuration** : Comptes → *IMAP / SMTP* → ton fournisseur (Gmail avec un *mot de passe d'application*). Vérifie que les non-lus correspondent à ta boîte.
3. **Gmail en OAuth** : suis [GMAIL_SETUP.md](GMAIL_SETUP.md) (10 min), publie l'app Google (sinon reconnexion tous les 7 jours), reconnecte le compte.
4. **Régler l'urgence** : laisse tourner 2-3 jours, note les faux positifs/négatifs, ajoute tes contacts clés dans `VIP_SENDERS`, ajuste les mots-clés dans `src/lib/email/analyze.ts` (les tests `analyze.test.ts` protègent contre les régressions).
5. **Mettre en ligne** (optionnel) : VPS + HTTPS + `DASHBOARD_PASSWORD` + pm2 (voir README) — jamais sans mot de passe.

## Prochaines étapes

### Phase 1.5 — Confort quotidien
| | Effort | Détail |
|---|---|---|
| ✅ | M | **Répondre depuis le dashboard** avec **signature par compte** (SMTP pour l'IMAP, API Gmail pour Gmail, fil de conversation, copie dans « Envoyés ») |
| ✅ | M | **Corps HTML lisible et sûr** : nettoyage + `<iframe sandbox>` sans scripts, images distantes bloquées par défaut |
| ⬜ | M | **Triage au doigt** : balayage pour archiver / marquer sur mobile (actuellement les actions sont dans le volet de lecture), et annulation d'un archivage |
| ✅ | S | Pièces jointes : liste + téléchargement à la demande (jamais stockées) |
| ⬜ | S | Brouillons de réponse enregistrés, réponse rapide par modèles, images intégrées (`cid:`), Cc d'origine conservés |
| ⬜ | S | Désarchiver, corbeille, spam ; compteur total « N messages » selon les filtres |
| ✅ | M | **Alertes WhatsApp** : emails urgents, tâches bloquées / en retard, échecs OpenClaw, VPS hors ligne (regroupées, heures calmes, sans doublon) |
| ⬜ | S | Alertes : répondre « OK » sur WhatsApp pour marquer traité, alertes par projet ou par compte ; le résumé quotidien du matin est déjà développé |
| ⬜ | L | **Analyse par IA (Claude)** : implémenter `EmailAnalyzer` avec l'API Anthropic (résumé + priorité plus fins), en option et avec plafond de coût ; l'heuristique reste le repli gratuit |

### Phase 1.6 — Couverture des fournisseurs
| | Effort | Détail |
|---|---|---|
| ⬜ | L | **Microsoft 365 / Outlook en OAuth2** (XOAUTH2 sur IMAP) : nécessaire car Microsoft coupe l'accès par mot de passe |
| ⬜ | M | **Gmail temps réel** : `users.watch` + Pub/Sub (URL publique HTTPS requise) au lieu du sondage à 60 s |
| ⬜ | M | Dossiers IMAP multiples (Envoyés, dossiers personnalisés), fils de conversation |

### Phase 3.5 — Visites des sites marketing
| | Effort | Détail |
|---|---|---|
| ✅ | M | **Trafic Umami (ex-page « Sites », devenue l'onglet Trafic organique du module SEO, reprise en 2026-10)** : visiteurs, pages vues, évolution vs période précédente de même durée, courbe (24 h · 7 · 30 · 90 jours), pages les plus vues, origines, pays, appareils, navigateurs, visiteurs en ce moment ; Umami + PostgreSQL dans `docker-compose.yml`, mot de passe par défaut remplacé au déploiement, sauvegarde quotidienne. Mise en route : [ANALYTICS.md](ANALYTICS.md) |
| 🟡 | S | **Configuration par site à vérifier** : adresse HTTPS Umami, domaine et script de suivi. Le service est présent et sain sur le VPS au contrôle du 04/11 ; cela ne prouve pas la collecte de chaque site |
| ✅ | M | **Mots-clés et positions Google** : section « Recherche Google » de la page d'un site (API Search Console, compte de service) — clics, affichages, CTR, position moyenne et leur évolution, mots-clés et pages les plus trouvés (tri), position d'un mot-clé jour après jour. Propriété retrouvée d'après le domaine du site dans Umami. Mise en route : [ANALYTICS.md](ANALYTICS.md) §8 |
| 🟡 | S | **À faire par toi** : projet Google Cloud + API activée, compte de service + clé JSON, l'ajouter dans Search Console pour chaque site, `GSC_CREDENTIALS` dans le `.env` du VPS. Fait le 2026-10-02 : projet `mission-control-510307`, compte de service ajouté (« Restreint ») à `allianceconsultants.net` et `immotopia.cloud`, lecture réelle vérifiée en local (propriétés trouvées, vraies données). Clé installée sur le VPS et lecture vérifiée depuis le serveur (2026-10-02). Reste : créer les sites dans Umami (domaines exacts) pour que la section apparaisse |
| ✅ | S | Module SEO récent : dimensions Search Console, filtres, comparaisons et exploitation des requêtes ; configuration et couverture réelle à vérifier par site |
| ⬜ | S | Relier un site Umami à un projet du Kanban (carte « visites » dans la page projet) |
| ⬜ | S | Alertes WhatsApp : trafic en chute (≥ 50 % sous la semaine précédente), site qui ne reçoit plus rien, résumé hebdomadaire des visites |
| ⬜ | M | Conversions : clics « Contact » / WhatsApp, envois de formulaire (événements Umami `data-umami-event`) et taux par origine |

### Phase 3 — Projets & OpenClaw approfondi
| | Effort | Détail |
|---|---|---|
| ✅ | L | **Kanban** : projets et tâches, glisser-déposer accessible, bloqueurs, échéances, avancement automatique |
| ✅ | M | Lier emails ⇄ projets (« Créer une tâche » depuis un message, lien retour depuis la carte) |
| ✅ | S | **Suivi du code — étape 1** : dépôts GitHub reliés aux projets (plusieurs par projet), état (dernier commit, commits 7 j, PR, CI) affiché sur la vue d'ensemble et la page projet, webhook `GET/POST /api/ingest/repos`, import `db:seed-repos` |
| ✅ | S | **Suivi du code — étape 2** : relevé automatique `scripts/collect-github.mjs` (CLI `gh`, décomptes exacts paginés, cron 30 min) |
| ✅ | M | **Suivi du code — étape 3** : API agent `/api/agent/*` (jeton dédié, aucune suppression) + skill OpenClaw `docs/openclaw/skills/mission-control` ; reste à vérifier `allowFrom` côté OpenClaw |
| ✅ | M | **Suivi du code — étape 4** : alertes CI en échec / projet inactif / veille d'échéance, résumé du matin, envoi via OpenClaw (file d'attente + relais) |
| ✅ | S | Déploiement Docker sur le VPS (`deploy/deploy.sh`), sauvegarde quotidienne de la base |
| ✅ | M | **Claude sur les dépôts — étape 1 (dashboard)** : « Confier à Claude » (issue existante ou nouvelle) depuis la page projet, file d'attente, page de suivi en direct `/runs/:id` (chaque message, outil, fichier modifié, coût, lien de la PR), bouton Arrêter, secrets masqués. Contrat du relais : [ARCHITECTURE.md](ARCHITECTURE.md#claude-sur-les-dépôts) |
| ✅ | M | **Claude sur les dépôts — relais VPS** : file de runs, événements, branches et PR. Le relais est installé dans le conteneur isolé `superviseur-seo`, sain et vérifié le 04/11/2026 ; aucun second relais OpenClaw actif. Voir [installation](superviseur/installation.md) et [recette](superviseur/RECETTE.md) |
| ⬜ | S | **Claude — étape 3** : premier essai réel sur `bkourouma/abracodabra` ; puis liste des issues du dépôt dans le dashboard, relance d'un run, alerte WhatsApp en fin de run |
| ⬜ | S | Réponses du type « OK » sur WhatsApp pour acquitter une alerte ; modifier le statut / les dépôts d'un projet depuis l'agent |
| ⬜ | S | Historique de l'activité par dépôt (graphique de commits par semaine) |
| ⬜ | M | Kanban avancé : sous-tâches, checklists, assignation, commentaires, étiquettes, vue calendrier des échéances |
| ✅ | S | Rappel WhatsApp la veille de l'échéance d'une tâche, en plus de l'alerte de retard ; vérifier destinataire, horaires et passerelle lors de la recette |
| ⬜ | M | Page OpenClaw dédiée : historique complet, logs (`logTail`), filtres, relance d'une tâche |
| ⬜ | S | Graphiques de ressources VPS (CPU/RAM/disque) à partir des battements de cœur déjà stockés |

### Phase 4 — Durcissement
| | Effort | Détail |
|---|---|---|
| ✅ | M | Vraie page de connexion (session signée, verrouillage après échecs) + double authentification TOTP et codes de secours — [ACCES_MOBILE.md](ACCES_MOBILE.md) |
| ⬜ | S | Passkey (WebAuthn) en plus du code à 6 chiffres ; écran « Sécurité » (régénérer les codes de secours, voir les sessions) |
| ⬜ | S | Limitation de débit sur `/api/*` et `/api/ingest/*` |
| 🟡 | S | **Sauvegarde automatique** : scripts développés pour SQLite et Umami, sauvegarde distincte du superviseur. Restauration isolée et procédure de **rotation de `ENCRYPTION_KEY`** restent à valider |
| ⬜ | M | Tests de bout en bout (Playwright) : ajout de compte, filtres, actions |
| ⬜ | M | Migration PostgreSQL si plusieurs utilisateurs / gros volumes (schéma compatible) |
| ⬜ | S | Journal d'audit (qui a archivé / supprimé quoi) et page « état du système » (dernier passage du worker, erreurs) |

## Décisions à prendre plus tard
- **Usage multi-utilisateur ?** Aujourd'hui : un seul propriétaire. Plusieurs personnes ⇒ modèle `User`, comptes rattachés, sessions (Phase 4).
- **IA sur le contenu des emails ?** Envoyer le texte des mails à un service externe est un choix de confidentialité : à activer compte par compte, jamais par défaut.
