# Statistiques de visites (Umami) et mots-clés Google (Search Console)

L'onglet **Trafic organique** du module **SEO** du dashboard (il a remplacé l'ancienne page « Sites ») affiche le trafic de tes sites marketing : visiteurs, pages vues, évolution, pages les plus vues, origines (Google, LinkedIn, accès direct…), pays, appareils, navigateurs, et les visiteurs présents en ce moment. Les chiffres viennent d'**[Umami](https://umami.is)**, un outil libre que tu héberges toi-même sur le VPS : sans cookie, sans bandeau de consentement, et tes données restent chez toi.

Sous ces chiffres, la section **Recherche Google** montre les mots-clés qui amènent des visiteurs et ta position dans Google, grâce à l'API **Google Search Console** → [section 8](#8-mots-clés-et-positions-google-search-console).

```
  Site marketing (Next.js)                    VPS
  ┌──────────────────────┐   HTTPS    ┌──────────────────────────────────────────┐
  │ <Script src=…/script.js│ ────────▶ │ nginx ─▶ Umami (3300) ─▶ PostgreSQL        │
  │   data-website-id=…>  │  (visites)  │              ▲                            │
  └──────────────────────┘            │              │ http://umami:3000 (interne) │
                                       │      Mission Control (module SEO)          │
                                       └──────────────────────────────────────────┘
```

Deux points à retenir :
- **Les sites envoient** leurs visites à Umami → Umami doit avoir une **adresse publique en HTTPS**.
- **Le dashboard lit** Umami **en interne** (jamais par Internet) avec un compte dédié ; ce mot de passe ne quitte pas le serveur.

---

## 1. Mettre Umami en route sur le VPS

```bash
bash deploy/deploy.sh
```

Le script démarre Umami et sa base PostgreSQL à côté du dashboard, **remplace le mot de passe par défaut** (`admin` / `umami`, connu de tout le monde) par un mot de passe généré, et l'enregistre dans le `.env` du VPS (`UMAMI_URL`, `UMAMI_USERNAME`, `UMAMI_PASSWORD`). Rien à saisir. S'il ne parvient pas à démarrer Umami, il le dit mais déploie quand même le dashboard.

Vérifier :

```bash
ssh CGCI "docker ps --filter name=umami --format '{{.Names}}  {{.Status}}'"
```

Ouvrir l'interface d'Umami (pour créer les sites, voir ses propres rapports) par un tunnel SSH, comme le dashboard :

```bash
ssh -N -L 3300:127.0.0.1:3300 CGCI      # puis http://localhost:3300
ssh CGCI "grep UMAMI_PASSWORD /home/deployer/mission-control/.env"      # identifiant : admin
```

## 2. Donner une adresse publique à Umami

Sans cela, les sites ne peuvent pas lui envoyer leurs visites.

Adresse choisie : **`analytics.allianceconsultants.net`**, enregistrement DNS `A` → **`82.29.174.93`** (le VPS « CGCI », celui qui héberge le dashboard et Umami ; le DNS se gère dans le panneau Hostinger). **Installé et vérifié le 2026-10-02.**

1. **nginx** : le fichier [`deploy/nginx-umami.conf`](../deploy/nginx-umami.conf) n'expose que ce dont les sites ont besoin (le script et le point de collecte, avec une limite de débit). L'interface d'Umami, sa connexion et son API de lecture restent **privées** (tunnel SSH). Les commandes d'installation sont en tête du fichier.
2. **HTTPS** : `sudo certbot --nginx -d analytics.allianceconsultants.net` (ajoute le certificat et la redirection).
3. **Teste** : `curl -I https://analytics.allianceconsultants.net/script.js` doit répondre `200`, et `https://analytics.allianceconsultants.net/api/auth/login` doit répondre `404` (la connexion n'est pas publique).

> Vérifié en production : script `200`, interface / connexion / API de lecture `404`, `http` → `https` en `301`, collecte `400` sur un envoi vide. Certificat Let's Encrypt renouvelé automatiquement par certbot (échéance 2026-12-31 pour la première émission). Vérifie toujours avec `sudo nginx -t` avant de recharger nginx.
>
> Après un changement de DNS, ton propre ordinateur peut garder l'ancienne adresse jusqu'à 3 h (cache de ton fournisseur) : le site te répondra alors « certificat invalide ». Ce n'est pas un problème du serveur ; pour tester tout de suite : `curl.exe --resolve analytics.allianceconsultants.net:443:82.29.174.93 https://analytics.allianceconsultants.net/script.js`.

## 3. Brancher un site

1. Dans Umami (tunnel) : **Settings → Websites → Add website**. Nom : « Immotopia », domaine : `immotopia.com`. Copie l'**identifiant du site** (un UUID).
2. Dans le site Next.js, `app/layout.tsx`, à l'intérieur de `<body>` :

   ```tsx
   import Script from "next/script";

   <Script
     src="https://analytics.allianceconsultants.net/script.js"
     data-website-id="L'IDENTIFIANT COPIÉ"
     data-domains="immotopia.com"
     strategy="afterInteractive"
   />
   ```

   `data-domains` limite le comptage au vrai domaine : tes tests en local et les aperçus de déploiement ne gonflent pas les chiffres.
3. Redéploie le site, ouvre-le, puis regarde l'onglet **Trafic organique** du module SEO : ta visite apparaît en « en ce moment » en quelques secondes.

Un site par domaine (ou par projet) : chacun a sa carte dans le dashboard.

## 4. Essayer en local (sans VPS)

```bash
# 1. Secrets d'Umami (fichier ignoré par git)
DBPW=$(openssl rand -hex 24)
cat > .env.umami <<EOF
POSTGRES_USER=umami
POSTGRES_DB=umami
POSTGRES_PASSWORD=$DBPW
DATABASE_URL=postgresql://umami:$DBPW@umami-db:5432/umami
APP_SECRET=$(openssl rand -hex 32)
TWO_FACTOR_ENCRYPTION_KEY=$(openssl rand -hex 32)
EOF

# 2. Démarrer Umami seul, puis remplacer son mot de passe par défaut et l'inscrire dans .env
docker compose up -d umami umami-db
bash deploy/umami-bootstrap.sh .env
```

Puis dans `.env`, remplace `UMAMI_URL=http://umami:3000` par `UMAMI_URL=http://localhost:3300` (le dashboard tourne ici hors Docker), et relance `npm run dev`.

## 5. Ce que la page affiche (et ce qu'elle ne dit pas)

| Chiffre | Sens |
|---|---|
| **Visiteurs** | Personnes distinctes sur la période. Umami les reconnaît sans cookie, avec une empreinte anonyme qui se renouvelle régulièrement : une même personne peut donc être comptée de nouveau quelques jours plus tard. C'est le prix de l'absence de cookie et de suivi individuel. |
| **Pages vues** | Chaque affichage d'une page. |
| **Évolution** | Comparaison avec la période **juste avant, de même durée**. « nouveau » = rien avant. |
| **Taux de rebond** | Part des visites d'une seule page. |
| **Durée moyenne** | Par visite ; « — » tant qu'Umami n'a pas de visite à plusieurs pages à mesurer. |
| **Direct / inconnu** | Visiteurs sans site d'origine : adresse tapée, favori, lien dans WhatsApp / email / appli. |
| **En ce moment** | Visiteurs actifs sur les dernières minutes. |

Les périodes sont alignées sur des **jours entiers** (« 7 jours » = les 6 jours précédents + aujourd'hui depuis minuit, heure du serveur). Aujourd'hui est donc partiel : la dernière journée de la courbe est normalement plus basse.

## 6. Si quelque chose ne va pas

| Message sur l'onglet Trafic organique | Cause probable |
|---|---|
| « Umami n'est pas encore relié au dashboard » | `UMAMI_URL`, `UMAMI_USERNAME` ou `UMAMI_PASSWORD` manque dans `.env` (puis redémarrer le dashboard). |
| « Umami est injoignable » | Le conteneur est arrêté (`docker ps`, `docker logs umami`) ou `UMAMI_URL` est fausse. |
| « Umami a refusé l'identifiant ou le mot de passe » | Le mot de passe a été changé dans Umami sans mettre à jour `UMAMI_PASSWORD`. |
| « Aucun site dans Umami » | Crée-en un (étape 3). |
| La carte du site reste à 0 | Le script n'est pas chargé : ouvre le site, onglet *Réseau* du navigateur, cherche `script.js` et `api/send` ; un bloqueur de publicités peut les bloquer (surtout un sous-domaine nommé `analytics`). |

## 7. Sauvegarde

`deploy/backup.sh` (cron, tous les jours à 03:17) exporte aussi la base d'Umami : `~/backups/umami-AAAA-MM-JJ.sql.gz`, 14 jours conservés. Pour restaurer :

```bash
gunzip -c umami-2026-10-01.sql.gz | docker exec -i umami-db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

## 8. Search Console et GA4 (mots-clés, positions, trafic organique)

Umami ne peut pas donner les mots-clés (Google les cache aux outils de mesure). Ils viennent de **Google Search Console**, et le trafic organique de **Google Analytics 4 (GA4)**. Ces deux sources ne sont plus lues à la demande : le **worker** les importe **chaque jour en base** (premier passage : reprise de 16 mois ; ensuite, réimport des 4 derniers jours, car Google révise ses chiffres), et le module SEO lit la base. Le worker doit donc tourner (`npm run worker`, déjà le cas sur le VPS).

- **Onglet Search Console** du site : clics, affichages, taux de clic, position moyenne (avec l'évolution), requêtes, pages, pays, appareils, et la position d'un mot-clé jour après jour. Un bandeau d'état indique la dernière collecte (en cours, réussie, échouée) et propose **Relancer la collecte** pour ne pas attendre le passage du worker.
- **Onglet Trafic organique** : sessions organiques et conversions (GA4) et pages d'atterrissage.
- **La propriété Search Console se choisit par site**, dans **Paramètres** du site (champ `gscProperty`) : elle n'est plus déduite du domaine Umami. L'identifiant GA4 se saisit au même endroit.
- **Changer de propriété Search Console** efface en arrière-plan les anciennes données du site, puis le worker reprend l'historique de la nouvelle propriété.

### Mise en route (une seule fois, ~15 min)

1. **Google Cloud** ([console.cloud.google.com](https://console.cloud.google.com)) : choisis un projet (celui de Gmail convient) → *APIs et services* → *Bibliothèque* → **Google Search Console API** → *Activer*.
2. **Compte de service** : *IAM et administration* → *Comptes de service* → *Créer* (nom : `mission-control`, aucun rôle nécessaire) → ouvre-le → *Clés* → *Ajouter une clé* → *JSON* : un fichier est téléchargé. **C'est un secret** : ne le mets ni dans git ni dans un message.
3. **Search Console** ([search.google.com/search-console](https://search.google.com/search-console)), **pour chaque site** : *Paramètres* → *Utilisateurs et autorisations* → *Ajouter un utilisateur* → colle l'adresse du compte de service (`mission-control@…iam.gserviceaccount.com`, dans le fichier JSON, champ `client_email`) → autorisation **Restreint** (lecture seule). Le site doit être *vérifié* (propriété « domaine » de préférence : une vérification DNS couvre aussi les sous-domaines).
4. **Donner la clé au dashboard** : encode le fichier en une seule ligne, puis ajoute-la au `.env` du VPS.

   ```powershell
   # Windows (PowerShell) — affiche l'encodage à copier
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\chemin\cle.json"))
   ```

   ```bash
   # sur le VPS, dans ~/mission-control : ajoute la ligne, puis recrée le conteneur du dashboard
   echo 'GSC_CREDENTIALS=<l'encodage copié>' >> .env
   docker compose up -d --force-recreate app
   ```

   (Le JSON tel quel est aussi accepté, mais sur une seule ligne ; l'encodage évite les soucis de guillemets.) Supprime ensuite le fichier téléchargé.

5. **Choisir la propriété du site** : dans le module SEO, ouvre le site → **Paramètres** → champ **Propriété Search Console**. Si le compte de service n'a accès à aucune propriété correspondante, la collecte échoue avec un message qui indique l'adresse à ajouter.

### Brancher GA4 (trafic organique)

Le même compte de service (celui de `GSC_CREDENTIALS`) sert à GA4 ; il n'y a **aucune nouvelle variable**.

1. **Activer l'API** : dans le projet Google Cloud du compte de service → *APIs et services* → *Bibliothèque* → **Google Analytics Data API** → *Activer*.
2. **Donner l'accès** : dans [Google Analytics](https://analytics.google.com), *Admin* → **Gestion des accès à la propriété** → ajoute l'adresse e-mail du compte de service (`client_email` du fichier JSON) avec le rôle **Lecteur**.
3. **Saisir l'identifiant** : dans **Paramètres** du site, renseigne l'**identifiant numérique de la propriété GA4** (*Admin* → *Détails de la propriété*), **sans « G- »** : `G-XXXX` est l'identifiant d'un flux de mesure, pas celui de la propriété.

Le trafic organique compte **tous les moteurs de recherche** (canal GA4 « Organic Search » : Google, Bing, DuckDuckGo…), pas seulement Google ; ses chiffres ne coïncident donc pas avec les clics de Search Console. La collecte suit le même rythme que Search Console (reprise puis import quotidien).

### À savoir

- **2 à 3 jours de retard** : Google ne donne que des journées entières et complète ses chiffres plus tard. La période affichée finit donc avant-hier, et « 24 heures » devient « 7 jours » dans cette section.
- **La position est une moyenne** sur tous les affichages de la période (appareils, pays et jours confondus), pas un classement exact. Un chiffre qui bouge de 0,1 n'a aucun sens ; une grosse variation, si.
- **Google masque les requêtes rares** (confidentialité) : la somme des lignes est donc inférieure au total des clics. Un mot-clé tapé par très peu de monde n'apparaît pas.
- **Évolution** : comparée à la période d'avant, de même durée. ▲ = places gagnées ; « nouveau » = le mot-clé n'apparaissait pas avant.
- Les chiffres affichés viennent de la base (import quotidien), pas d'un appel à Google à chaque affichage : juste après le branchement, attends la fin de la reprise (bandeau « Collecte en cours… ») ou relance la collecte depuis l'onglet.

### Si Google refuse

Les messages s'affichent dans le **bandeau d'état** de l'onglet **Search Console** (« La dernière collecte a échoué ») et de l'onglet **Trafic organique** (GA4).

| Message ou symptôme | Cause probable |
|---|---|
| « Google Search Console n'est pas encore relié » / collecte impossible | `GSC_CREDENTIALS` absent du `.env` (ou le conteneur n'a pas été recréé). |
| « GSC_CREDENTIALS est illisible » | La valeur n'est ni le JSON, ni son encodage base64 complet (copie tronquée ?). |
| « Google a refusé la clé du compte de service » | Clé supprimée dans Google Cloud, ou horloge du VPS décalée (`timedatectl`). Crée une nouvelle clé. |
| « L'API Google Search Console n'est pas activée » | Étape 1 non faite pour le projet qui contient le compte de service. |
| « Google refuse l'accès à cette propriété » (Search Console) | L'adresse du compte de service n'est pas ajoutée dans Search Console (étape 3), ou la propriété choisie dans Paramètres n'est pas la bonne. |
| Onglet Search Console : « Aucune collecte pour l'instant » | Aucune propriété choisie dans Paramètres, ou le worker ne tourne pas. Choisis la propriété puis clique sur **Relancer la collecte**. |
| Onglet Trafic organique : « Renseignez l'identifiant de propriété GA4 » | Le champ GA4 est vide dans Paramètres du site. |
| « L'API Google Analytics Data API n'est pas activée… » | Étape 1 de « Brancher GA4 » non faite pour le projet du compte de service. |
| « Google refuse l'accès à cette propriété GA4 » | Le compte de service n'est pas **Lecteur** de la propriété (Admin → Gestion des accès à la propriété). |
| « Identifiant de propriété GA4 invalide » ou « GA4 n'a pas accepté la demande » | L'identifiant n'est pas numérique (ou commence par « G- ») : prends celui de *Détails de la propriété*. |
| Chiffres vides juste après le branchement | Normal : la reprise de 16 mois est en cours ; le bandeau passe à « Dernière collecte réussie » à la fin. |
| Les données de l'ancienne propriété disparaissent après un changement | Normal : changer de propriété efface les anciennes données en arrière-plan avant la nouvelle reprise. |
| Création de la clé impossible (« stratégie de l'organisation ») | Ton organisation Google Workspace interdit les clés de compte de service : un administrateur doit lever la règle `iam.disableServiceAccountKeyCreation`. |

## 8 bis. Bing Webmaster Tools (onglet « Bing Webmaster » et « Bing (tous les sites) »)

Une seule clé d'API suffit pour tous les sites du compte Bing Webmaster Tools.

1. Sur https://www.bing.com/webmasters, vérifiez que chaque site est ajouté et vérifié (le plus simple : « Importer depuis Google Search Console »).
2. Paramètres (roue dentée) → **Accès API** → **Clé API** → Générer. Copiez la clé.
3. Sur le serveur, ajoutez dans `.env` : `BING_WEBMASTER_API_KEY=la-clé`, puis redémarrez l'application (web et worker).

Ensuite :
- le worker collecte chaque site **une fois par jour** (trafic par jour, requêtes et pages par semaine, exploration sur 6 mois, adresses en erreur, sitemaps, quota d'envoi d'URL) ; le bouton « Mettre à jour depuis Bing » collecte tout de suite ;
- le site Bing est reconnu tout seul à partir du domaine (avec ou sans « www. ») ; s'il manque, l'onglet affiche les sites visibles avec la clé ;
- le bloc « Optimisation pour Bing » liste ce qui freine le site : sitemap absent ou en erreur, IndexNow non activé (écran Robots), erreurs 5xx/4xx, échecs DNS, pages importantes bloquées par robots.txt, baisse de l'index, requêtes proches du haut, titres peu cliqués, part de Bing comparée à Google ;
- une clé régénérée dans Bing remplace l'ancienne : mettez la nouvelle dans `.env`.

## 9. Et ensuite

- Alertes WhatsApp « trafic en chute » et résumé hebdomadaire des visites (voir [la feuille de route](ROADMAP.md)).
