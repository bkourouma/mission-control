# Changer le domaine d'un site suivi

Notice écrite le 18 décembre 2026 pour le passage de CliniquePro et d'EcoleDigitale à leurs domaines `cliniquepro.cloud` et `ecoledigitale.cloud`. Elle vaut pour tout site suivi qui change de domaine.

## Ce qu'il ne faut pas faire

Ne changez pas le domaine dans l'écran « Paramètres » du site tant que le site reçoit des formulaires. La réception refuse toute demande dès que le domaine de la source de formulaires diffère de celui du site (`src/lib/crm/site-forms.ts`), et aucun écran ne modifie le domaine d'une source. Le formulaire du site répondrait alors par une erreur, et les demandes seraient perdues.

Le script `scripts/seo/changer-domaine-site.ts` change les deux dans la même transaction.

## Ordre des opérations

| Étape | Où | Ce qui est fait |
|---|---|---|
| 1 | Site | Le site répond sur le nouveau domaine, l'ancien y renvoie en 301. |
| 2 | Tableau de bord | La version qui connaît le nouveau domaine est en ligne (profil de blog). |
| 3 | Tableau de bord | Le script change le domaine du site : simulation, puis écriture. |
| 4 | Serveur des sites | Les journaux de robots consignent le nouveau domaine. |
| 5 | Search Console, Bing | Les nouvelles propriétés sont créées, puis renseignées dans le tableau de bord. |

L'étape 2 passe avant l'étape 3 : le blog automatique retrouve le dépôt d'un site par son domaine. Le script refuse d'écrire si le profil de blog du site ne connaît pas le nouveau domaine.

L'étape 2 passe aussi avant l'étape 4. Le transmetteur des journaux renvoie le même lot tant que le tableau de bord ne l'a pas accepté. Une version qui ne connaît pas le nouveau domaine refuse le lot, et le transmetteur reste alors arrêté pour tous les sites. Rien n'est perdu pendant ce temps : l'envoi reprend dès que le lot est accepté.

Entre l'étape 1 et l'étape 3, le tableau de bord interroge encore l'ancienne adresse, qui ne répond plus que par une redirection. Le contrôle fait après chaque mise en ligne refuse une redirection vers un autre domaine : il échoue pour ce site pendant cet intervalle, et les autres lectures de pages peuvent échouer aussi. Gardez l'intervalle court.

## Étape 2 : déclarer le nouveau domaine dans le profil de blog

Dans `src/lib/seo/superviseur/blog/site-profiles.ts`, mettez le nouveau domaine **en premier** dans `exactDomains` et dans `siteMatcher`, et gardez l'ancien à la suite. Le premier domaine de la liste est le domaine en vigueur ; les suivants sont des alias du même site. Grâce à eux :

- les positions relevées sous l'ancienne adresse restent reconnues comme celles du site ;
- une même page vue sous l'ancien puis sous le nouveau domaine n'est pas comptée comme un changement de page classée, ni signalée comme une cannibalisation.

## Étape 3 : changer le domaine

Sur le serveur du tableau de bord, depuis le dossier de l'application.

Faites d'abord une sauvegarde de la base :

```sh
bash deploy/backup.sh
```

Lancez la simulation. Elle n'écrit rien et décrit ce qui serait fait :

```sh
docker exec mission-control npx tsx scripts/seo/changer-domaine-site.ts --site=<id du site> --de=<ancien domaine> --vers=<nouveau domaine> --portee=DOMAIN
```

Lisez les lignes « à faire », « À savoir » et « REFUS ». S'il n'y a aucun refus, relancez la même commande suivie de `--execute`.

`--portee=DOMAIN` convient à un nouveau domaine entier (`exemple.com`). Sans cette option, la portée actuelle du site est gardée.

### Ce que le script change

- le domaine et la valeur de portée du site ;
- le domaine de sa source de formulaires ;
- le domaine recopié sur ses mots-clés ;
- les adresses de réglage encore écrites sous l'ancien domaine : page cible des mots-clés, pages clés contrôlées après une mise en ligne, pages surveillées.

Une page surveillée déjà présente sous le nouveau domaine fait doublon avec celle de l'ancien : la ligne de l'ancien domaine est retirée.

### Ce que le script ne change pas

- **L'historique.** Relevés de positions, données Search Console et Bing, audits, recommandations et backlinks gardent les adresses de leur époque.
- **La propriété Search Console.** Voir l'étape 5.
- **Les journaux de robots.** Voir l'étape 4.
- **Umami.** Le tableau de bord lit les visites par l'identifiant du site Umami, pas par le domaine.

### Retour arrière

Relancez le script en inversant `--de` et `--vers`. Les pages surveillées retirées comme doublons ne sont pas recréées par le retour arrière.

### Commandes pour CliniquePro et EcoleDigitale

```sh
docker exec mission-control npx tsx scripts/seo/changer-domaine-site.ts --site=cmvhona6x000f20n4dvwtrj2a --de=cliniquepro-web.allianceconsultants.net --vers=cliniquepro.cloud --portee=DOMAIN
```

```sh
docker exec mission-control npx tsx scripts/seo/changer-domaine-site.ts --site=cmvhona72000g20n4yo16hzha --de=ecoledigitale.allianceconsultants.net --vers=ecoledigitale.cloud --portee=DOMAIN
```

Après l'écriture pour CliniquePro, envoyez une demande de démonstration depuis `https://cliniquepro.cloud` et vérifiez qu'elle arrive dans la boîte de réception du tableau de bord. EcoleDigitale n'a pas de source de formulaires.

## Étape 4 : journaux de robots

Sur le serveur qui sert les sites, deux tables décident de ce qui est compté :

- `/etc/nginx/conf.d/mission-control-seo-robots.conf` : les hôtes que nginx consigne ;
- `/etc/mission-control/robot-logs.env` : le site auquel le transmetteur rattache chaque hôte.

Tant que le nouveau domaine n'y figure pas, les passages de Googlebot sur ce domaine ne sont pas comptés.

Laissez l'ancien domaine dans les deux tables. Le tableau de bord compte les passages sur le domaine en vigueur du site, que le site porte déjà ce domaine ou encore l'ancien. Il écarte les passages sur une ancienne adresse dès que le site porte le nouveau domaine : ce sont des redirections, pas des lectures du site.

Ne modifiez la table du transmetteur que si la dernière ligne de `/var/log/mission-control-robot-forwarder.log` dit `sent` ou `idle`. Si elle dit `refused` ou `ambiguous`, un lot attend d'être renvoyé à l'identique : changer la table à ce moment arrête le transmetteur (`PENDING_LOG_CHANGED`).

Le script `deploy/robot-logs-add-hosts.py` ajoute les hôtes aux deux tables. Il sauvegarde chaque fichier avant de le réécrire, ne fait rien si les hôtes y sont déjà, et s'arrête sans écrire si un fichier n'a pas la forme attendue. Il n'a pas besoin d'être copié sur le serveur : depuis un poste qui a le dépôt, passez-le par l'entrée standard.

```sh
ssh <serveur des sites> 'sudo python3 - transmetteur cliniquepro.cloud=cmvhona6x000f20n4dvwtrj2a ecoledigitale.cloud=cmvhona72000g20n4yo16hzha' < deploy/robot-logs-add-hosts.py
```

```sh
ssh <serveur des sites> 'sudo python3 - nginx cliniquepro.cloud=cmvhona6x000f20n4dvwtrj2a ecoledigitale.cloud=cmvhona72000g20n4yo16hzha' < deploy/robot-logs-add-hosts.py
```

```sh
ssh <serveur des sites> 'sudo nginx -t && sudo systemctl reload nginx'
```

Si `nginx -t` échoue, remettez la sauvegarde que le script a annoncée, puis relancez `nginx -t`.

Le transmetteur relit sa table à chaque passage : rien à redémarrer. La variante `www.` de chaque hôte est ajoutée d'office.

Contrôlez ensuite le journal du transmetteur : une ligne `sent` doit suivre le premier passage de Googlebot sur le nouveau domaine. Une ligne `refused` avec `"http":400` signale que le tableau de bord en ligne ne connaît pas encore ce domaine (étape 2).

## Étape 5 : Search Console et Bing

### Search Console

Le script laisse la propriété Search Console telle quelle. Tant qu'elle désigne l'ancienne adresse :

- les imports continuent depuis l'ancienne propriété, ce qui reste utile pendant que Google remplace les anciennes adresses ;
- les inspections automatiques d'indexation s'arrêtent ou échouent, parce que la propriété et le domaine du site ne correspondent plus.

Quand la propriété du nouveau domaine existe et que le compte de service du tableau de bord y a accès, renseignez-la dans « Paramètres » du site, section des sources.

**Ce changement efface l'historique Search Console déjà importé pour ce site** (clics, affichages, positions par requête et par page). L'historique reste consultable dans Search Console, sous l'ancienne propriété. Les imports reprennent ensuite depuis la nouvelle propriété, qui part de zéro.

### Bing

Le tableau de bord retrouve le site dans Bing Webmaster Tools par son domaine. Tant que le nouveau domaine n'y est pas ajouté, la collecte Bing de ce site répond qu'aucun site ne correspond. Rien n'est à régler dans le tableau de bord.

## Effets attendus après le changement

- **Courbes coupées en deux.** Les pages d'avant portent l'ancien domaine, celles d'après le nouveau. L'inventaire des contenus peut montrer une même page deux fois pendant la transition.
- **Recommandations Search Console.** Une recommandation déjà traitée ou rejetée peut réapparaître une fois : son identité contient l'adresse de la page, qui a changé.
- **Backlinks et concurrents.** Le premier relevé du nouveau domaine est un relevé payant, sans cache. Les liens qui pointent vers l'ancien domaine ne figurent plus dans « à récupérer ».
- **Mesure d'effet.** Les données Search Console d'avant le changement ne sont pas comparées aux pages mesurées après.

## Formulaires : scripts d'activation

Les scripts de `deploy/n8n/site-forms/` et le registre privé des clés gardent le domaine du jour de l'activation. Ils ne servent pas au fonctionnement courant de la réception. Voir la section « Changement de domaine d'un site » de `deploy/n8n/site-forms/README.md` avant de les relancer.
