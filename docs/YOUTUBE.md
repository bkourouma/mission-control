# Tableau de bord YouTube

Page **YouTube** du dashboard : tes chaînes (statistiques complètes), une veille de chaînes concurrentes (chiffres publics), une réserve d'idées de vidéos, et des alertes WhatsApp.

## Ce que tu obtiens

| Où | Quoi |
|---|---|
| `/youtube` | Tes chaînes (abonnés, +30 jours, rythme de publication), la veille concurrents, les meilleures idées |
| `/youtube/<chaîne>` | Abonnés nets, vues, heures, **impressions et taux de clic**, courbe jour par jour, Shorts / vidéos longues / lives, **jauge vers la monétisation**, prochains paliers d'abonnés, toutes les vidéos avec leur **score « outlier »** (×2 = deux fois les vues habituelles), provenance des vues (sources, recherches YouTube, vidéos qui te recommandent, pays, appareils, âge), public des langues doublées, toi face à ta veille, questions sans réponse |
| `/youtube/videos/<id>` | **Diagnostic** (miniature → accroche → contenu → sujet → abonnement), **courbe de lancement** comparée à tes 10 vidéos précédentes, **rétention avec les décrochages reliés à tes paroles** (sous-titres SRT de Descript), taux de clic jour par jour, doublage, **titres et descriptions traduits EN / ES / HI** publiés sur YouTube |
| `/youtube/ideas` | Idées venues des concurrents (vidéos à ×3 et plus), des recherches YouTube qui t'amènent déjà des vues, des questions populaires des commentaires ; envoi en un clic dans le Kanban |
| WhatsApp | Une de tes vidéos décolle ou cale (1 h, 6 h, 24 h, 48 h) ; une vidéo d'un concurrent explose ; le **point YouTube du lundi** (réglages dans `/alerts`) |

Pour voir la page avec de fausses données : `npm run db:seed-youtube` (retrait : `npm run db:seed-youtube -- --clear`).

## Mise en route (une fois)

1. **Google Cloud Console**, projet du client OAuth déjà utilisé pour Gmail (`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`) :
   - APIs et services → Bibliothèque → activer **YouTube Data API v3**, **YouTube Analytics API** et **YouTube Reporting API** ;
   - Identifiants → le client OAuth « Application Web » → **URI de redirection autorisés** : ajouter `<APP_URL>/api/oauth/youtube/callback` (ex. `https://dashboard.exemple.com/api/oauth/youtube/callback`, et `http://localhost:3000/api/oauth/youtube/callback` en local) ;
   - Écran de consentement OAuth → ajouter les champs d'application `youtube.readonly` et `yt-analytics.readonly` (et `youtube.force-ssl` si tu veux publier des traductions).
   - ⚠ Si l'application OAuth est en mode **« Test »**, Google fait expirer l'autorisation au bout de **7 jours** : la chaîne passe alors « à reconnecter ». Passe l'application « En production » (pas besoin de validation Google pour un usage personnel avec moins de 100 utilisateurs ; un avertissement s'affiche simplement à la connexion).
2. Dans le dashboard : **YouTube → Relier une chaîne**, choisis le compte (ou le compte de marque) qui possède la chaîne, coche toutes les cases. Une connexion = une chaîne : recommence pour chaque chaîne.
3. Facultatif : `YOUTUBE_API_KEY` dans `.env` (clé d'API du même projet, restreinte à YouTube Data API v3) pour lire les concurrents sans passer par le jeton de ta chaîne.
4. Le **worker** (`npm run worker`, 2ᵉ processus pm2) fait la synchronisation : toutes les heures pour les chiffres publics et les nouvelles vidéos, toutes les 6 h pour YouTube Analytics, toutes les 12 h pour les impressions.

## Bon à savoir

- **Délais** : YouTube Analytics livre ses chiffres avec 2 à 3 jours de retard ; les impressions (Reporting API) arrivent sous 48 h après la connexion, avec seulement **30 jours d'historique** — le dashboard les conserve ensuite lui-même (Google les efface après 60 jours).
- **Lancement** : la courbe des premières heures se construit à partir des relevés horaires faits par le worker. Il faut donc 3 vidéos publiées *après* la connexion pour que la comparaison (« ta normale ») et les alertes démarrent.
- **Concurrents** : uniquement des chiffres publics ; YouTube arrondit leurs abonnés (3 chiffres significatifs). Leur taux de clic et leur rétention restent invisibles.
- **Quota** : ~5 unités par chaîne et par heure sur les 10 000 offertes chaque jour par l'API Data ; la recherche (100 unités) n'est jamais utilisée.
- **Hors API** (seulement dans YouTube Studio) : « Tester et comparer » (A/B test des miniatures et titres), l'onglet Inspiration, « quand tes spectateurs sont en ligne », les pistes audio par langue.
- **Écriture** : le dashboard ne modifie YouTube que pour publier des titres / descriptions traduits, sur ton clic et après confirmation, avec l'autorisation « Autoriser la publication ». Aucun commentaire n'est publié.
- **Transcription** : dans Descript, *Exporter → Sous-titres → SRT*, puis « Ajouter un fichier SRT » sur la page de la vidéo.
