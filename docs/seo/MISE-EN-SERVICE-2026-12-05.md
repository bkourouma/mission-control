# Mise en service : chantier « rivaliser » (première passe, 2026-12-05)

Ce document dit ce qui change au prochain déploiement du tableau de bord, ce qui reste éteint tant qu'on ne fait rien, et les gestes facultatifs pour tout allumer. Il couvre les lots 0 à 9 (fondations, audit, positions, Search Console et contenus, concurrents, rédaction et publication, IA et terrain, pilotage, câblage) et les changements d'exploitation des lots 10 à 13 (sections 4 à 7).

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

## 4. Audit

- **Après fusion** : rien à faire. Les nouvelles colonnes de la migration restent vides sur les audits déjà faits ; elles se remplissent au prochain audit de chaque site. Lancez ou attendez un audit pour voir le score d'optimisation et les 10 nouveaux contrôles (sécurité, images, canoniques en chaîne, quasi-doublons, pages connues de Google non explorées).
- **Score d'optimisation** : second score, à côté du score de santé qui ne change pas. Il compte aussi les avertissements (poids 0,3) et les remarques (poids 0,05) en plus des erreurs (poids 1), rapportés au nombre de pages explorées. Il reste vide si aucune page n'est comptée, et plafonné à 99,9 tant qu'il existe un problème.
- **Tri par impact** : les problèmes sont triés par impact (impressions et clics Search Console des 28 derniers jours disponibles, sur les pages touchées) seulement si le site a des données Search Console assez récentes (au plus 10 jours de retard sur la date de l'audit). C'est alors le tri par défaut, et un sélecteur « Trier par : Impact / Gravité » permet de revenir au tri par gravité. Sans données récentes, le sélecteur n'apparaît pas et la liste est triée par gravité ; si les données existent mais sont trop anciennes, l'écran affiche « Données Search Console trop anciennes (dernier jour : …) ». Relier Search Console au site suffit, aucun réglage.
- **Tâche depuis un problème** : le bouton « Créer une tâche » crée une tâche dans le plan d'actions. Une seule tâche non faite existe par contrôle, pas par page : un deuxième clic renvoie la tâche existante. Rien à configurer.

## 5. Search Console et contenus

- **Termes de marque** : à saisir une fois par site, dans les Paramètres du site, section « Termes de marque », ou depuis le panneau du même nom de l'écran Search Console. Ils sont enregistrés en minuscules ; la comparaison ignore accents, espaces, tirets et apostrophes. Le nom du site et le premier libellé de son domaine sont proposés par défaut. Tant qu'aucun terme n'est saisi, aucune recherche n'est classée « marque » et le panneau reste ouvert.
- **Modes Marque / Hors marque** : la bascule Tout / Marque / Hors marque filtre les tableaux de l'écran. Elle ne sert à rien tant que les termes ne sont pas saisis ; dans ce cas, elle renvoie vers la section « Termes de marque » des Paramètres du site.
- **Mention « Données jusqu'au … »** : quand Google a du retard, elle s'affiche sous la période des écrans Search Console, Trafic organique et Vue d'ensemble. Rien à faire.
- **Contenus en déclin** : onglet de l'écran Search Console, à côté de « À portée de main » et « Cannibalisation ». Une page décline si elle avait au moins 20 clics sur la période précédente et en perd au moins 10 et au moins 30 %. Rien à régler, ces seuils sont dans le code (`src/lib/seo/gsc-decline-rule.ts`).
- **Inventaire des contenus** : écran « Contenus » (entrée de menu placée après « Trafic organique »), avec export CSV (`/api/seo/<site>/contenus?format=csv`, 20 000 lignes au plus). Il croise le dernier audit réussi, Search Console et GA4. Sans audit ou sans Search Console relié, les pages concernées sont « non évaluées » et l'écran l'indique. Rien à configurer.

## 6. Rédaction et publication

- **Liens internes** : calculés sans IA à partir de l'index des pages du dernier audit réussi du site (onglet « Liens » de l'éditeur). Sans audit, il n'y a rien à proposer. Rien à configurer.
- **JSON-LD, auteur et sources** : le JSON-LD (Article, plus FAQPage si une vraie FAQ est détectée) est généré à partir du texte. L'auteur par défaut se règle dans Rédaction, onglet « Fiche du site », panneau « Auteur par défaut » (il est copié dans chaque nouveau document) ; l'auteur et les sources de chaque texte se règlent dans l'onglet « Publication » de l'éditeur. Sans auteur renseigné, aucun auteur n'est écrit dans le JSON-LD : c'est voulu, l'audit signale un avertissement. Aucun `datePublished` n'est émis.
- **WordPress** : rien n'est activé par défaut. Il faut connecter chaque site (adresse, identifiant, mot de passe d'application) ; aucune variable d'environnement n'est nécessaire. Les envois sont toujours des brouillons. Le titre SEO et la méta-description ne partent vers Yoast SEO ou Rank Math que sur l'envoi manuel, si l'extension est détectée ; l'envoi automatique ne les écrit pas. Le JSON-LD n'est ajouté au contenu que si la case « Inclure les données structurées » est cochée (décochée par défaut).
- **Publication automatique** (capacité « WORDPRESS_PUBLISH », éteinte par défaut, à activer site par site) : elle compare le brouillon au texte validé. Elle refuse donc un brouillon qui se termine par un bloc JSON-LD (erreur 409 « Ce brouillon contient des données structurées »). Quand elle est active sur un site, l'envoi manuel avec la case « Inclure les données structurées » est lui-même refusé. Pour un site en publication automatique : ne pas inclure les données structurées, ou publier à la main.

## 7. Changements récents utiles à l'exploitation

- **Purge des données de terrain à 13 mois** : fonction `pruneSeoFieldData` (`src/lib/seo/field-retention.ts`), appelée par le worker au démarrage puis toutes les 24 heures. Elle supprime par lots de 5 000 les jours de vitesse réelle (`SeoWebVitalDay`) et de passages des robots (`SeoBotVisitDay`) plus anciens que le même quantième 13 mois plus tôt. Aucun réglage. Le worker écrit une ligne dans son journal seulement s'il a supprimé quelque chose. Elle ne touche à aucune autre table.
- **Relevé du site avec ses concurrents** : quand `SEO_COMPETITOR_HISTORY_AUTO=1`, le relevé mensuel ajoute le domaine du site lui-même à ses concurrents suivis (il compte pour un domaine de plus dans le plafond de 1 $ par passage). Un site sans concurrent suivi n'a rien à relever et ne coûte rien. Sans la variable, rien ne change (voir section 2).
- **Jour en cours masqué dans Robots** : les totaux et la courbe des passages des robots portent sur des jours pleins (UTC), jusqu'à hier. Le jour en cours, incomplet, n'y est pas compté ; seule la colonne « Dernier passage » le prend en compte. Les chiffres du jour apparaissent donc le lendemain. Rien à faire.
- **Pages regroupées dans Robots** : au-delà de 200 pages distinctes par jour, les passages sont regroupés sous « (autres pages) ». Quand c'est arrivé sur la période affichée, l'écran l'indique sous « Pages importantes jamais lues », avec le nombre de jours concernés : une page de cette liste a pu être lue ces jours-là. Rien à faire.
