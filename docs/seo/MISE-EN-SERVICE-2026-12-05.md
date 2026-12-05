# Mise en service : chantier « rivaliser » (première passe, 2026-12-05)

Ce document dit ce qui change au prochain déploiement du tableau de bord, ce qui reste éteint tant qu'on ne fait rien, et les gestes facultatifs pour tout allumer. Il couvre les lots 0, 2, 4, 6, 7, 8 et 9. Les lots 1 (audit), 3 (Search Console) et 5 (rédaction) auront leur propre complément.

## 1. Ce qui s'active tout seul après le déploiement

- **Base de données** : la migration `20261205090000_seo_rivaliser_fondations` est appliquée au démarrage du conteneur (`npx prisma migrate deploy`, déjà dans le `Dockerfile` ; hors Docker : `npm run db:deploy`). Elle ne fait qu'**ajouter** des tables et des colonnes : aucune donnée existante n'est modifiée ni supprimée.
- **Nouvelles tâches du worker** (elles démarrent avec le worker, sans réglage) :

| Tâche | Fréquence | Coût | Sans configuration |
|---|---|---|---|
| Courbes de taux de clic par site | une fois par jour et au démarrage, recalcul seulement pour les sites sans courbe et pour ceux dont une courbe a plus de 7 jours (un redémarrage ne recalcule rien pour les sites à jour) | gratuit (lecture de la base) | ne fait rien s'il n'y a pas de site |
| Nouvelles pages des concurrents (lecture de leurs sitemaps) | une fois par jour, seuls les concurrents vus il y a plus de 7 jours | gratuit | ne fait rien sans concurrent suivi |
| Relevés planifiés de la visibilité IA | toutes les 15 minutes | payant, mais seulement pour un site qui a une planification enregistrée avec un coût maximal ; le plafond mensuel IA s'applique | ne fait rien sans planification |
| Visites venues des assistants IA (ChatGPT, Perplexity…) | une fois par jour | gratuit (lecture d'Umami) | ne fait rien sans Umami ou sans site relié à Umami |
| Historique mensuel des concurrents | une fois par jour et à chaque démarrage du worker | **payant**, 1 $ au plus par passage | **désactivé** (voir plus bas) |
| Purge des mesures de terrain (vitesse réelle, passages des robots) | une fois par jour et au démarrage | gratuit | supprime les jours de plus de 13 mois ; ne fait rien s'il n'y en a pas |

- **Écrans** : entrée « Robots » dans le menu SEO (passages des robots et IndexNow), panneau « Vitesse réelle chez vos visiteurs » sous les mesures de l'écran Vitesse, section « Vitesse réelle » dans les Paramètres du site.

Le serveur et le worker redémarrent avec le conteneur (`npm run start:all`). Hors Docker (pm2), redémarrez les deux pour que les nouvelles tâches tournent.

## 2. Ce qui reste éteint tant qu'on ne fait rien

- **Vitesse réelle** : aucune mesure n'est reçue tant qu'on n'a pas cliqué sur « Activer la mesure » (Paramètres du site › Vitesse réelle) et collé la balise sur le site.
- **Relevés de visibilité IA automatiques** : aucun relevé ne part pour un site sans planification enregistrée (écran Visibilité IA).
- **Relevé mensuel automatique de l'historique des concurrents** : éteint par défaut, car payant (1 $ au plus par passage, une fois par jour et à chaque démarrage du worker). Sans lui, l'historique se remplit seulement quand on ouvre la vue d'un domaine. L'écran le dit.
- **E-mails d'alerte SEO** : désactivés pour chaque site tant qu'on ne les active pas dans les réglages des alertes du site (il faut une adresse et un compte e-mail expéditeur relié au tableau de bord).

## 3. Gestes facultatifs

### Variables d'environnement (fichier `.env` du serveur)

| Variable | Défaut | Effet | Après changement |
|---|---|---|---|
| `DATAFORSEO_MONTHLY_CAP_USD` | 50 | plafond mensuel DataForSEO en dollars (plus de 0 et au plus 1000) | redémarrer serveur et worker |
| `SEO_MAX_KEYWORDS_PER_SITE` | 500 | nombre maximal de mots-clés suivis par site (1 à 5000) | redémarrer serveur et worker |
| `SEO_COMPETITOR_HISTORY_AUTO` | absente = éteint | `1` allume le relevé mensuel automatique des concurrents (payant : 1 $ au plus par passage, une fois par jour et à chaque démarrage du worker, sous le plafond mensuel DataForSEO) | rien, lu à chaque passage |

Une valeur fausse ou hors bornes est ignorée : la valeur par défaut s'applique.

Détail du relevé mensuel des concurrents : seuls les domaines sans relevé du mois en cours sont examinés. Le cache est lu d'abord (gratuit). Un appel payant n'est lancé que si le total déjà dépensé au passage, plus l'estimation de cet appel, fait 1 $ au plus. Sinon le passage s'arrête et reprend au passage suivant. Il s'arrête aussi si DataForSEO n'est pas configuré ou si le plafond mensuel est atteint. Un seul démarrage du worker et un passage quotidien peuvent donc dépenser 1 $ chacun, jamais plus que le plafond mensuel.

### Purge des mesures de terrain

Les jours de vitesse réelle et de passages des robots de plus de 13 mois sont supprimés par le worker, au démarrage puis une fois par jour, par lots. Aucun réglage. Les lectures des écrans ne portent que sur 90 jours.

### Vitesse réelle sur un site client

1. Paramètres du site › Vitesse réelle › « Activer la mesure » : une clé propre au site est créée et la balise s'affiche.
2. Coller la balise (elle charge `https://<adresse du tableau de bord>/mc-vitals.js`) dans le `<head>` du site.
3. Si le site a une politique de sécurité (CSP), ajouter l'adresse du tableau de bord dans `script-src` et dans `connect-src`.
4. Recommandé côté nginx du tableau de bord, pour refuser les envois trop gros :

```nginx
location /api/ingest/web-vitals/ {
    client_max_body_size 1k;
    proxy_pass http://127.0.0.1:3000;   # même cible que le bloc principal
    # reprendre ici les mêmes en-têtes proxy_set_header que le bloc principal
}
```

Le tableau de bord accepte ces envois depuis le site client seulement sur cette adresse précise, avec une clé valide.

### Passages des robots (écran Robots)

Le script `scripts/ship-bot-logs.mjs` lit le journal d'accès nginx d'un site et envoie au tableau de bord un résumé des passages des robots (aucune adresse IP, aucun paramètre d'URL). Il n'est pas installé automatiquement.

- Essai sans rien envoyer : `cat /var/log/nginx/access.log.1 | node scripts/ship-bot-logs.mjs --dry-run`
- Variables : `MC_URL` (adresse du tableau de bord), `MC_SITE_ID` (identifiant du site), `INGEST_TOKEN` (jeton d'ingestion, déjà dans le `.env` du tableau de bord).
- Tâche planifiée conseillée, une fois par jour après la rotation du journal (chaque ligne ne doit être envoyée qu'une fois) :
  `15 0 * * *  cat /var/log/nginx/access.log.1 | node /opt/mission-control/scripts/ship-bot-logs.mjs`

### IndexNow (écran Robots)

Cliquer sur « Créer la clé » dans le panneau IndexNow de l'écran Robots, puis déposer le fichier de clé indiqué à la racine du site. Le panneau vérifie la présence du fichier avant tout envoi d'adresses.

### Données de démonstration

`npm run db:seed-seo` remplit une base locale avec des données SEO de démonstration ; `npm run db:unseed-seo` les retire. Le script refuse de tourner avec `NODE_ENV=production` ; `--clear` ne retire que ce qu'il a créé.
