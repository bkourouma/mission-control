# Authentification de l'IA : clé API, abonnement et bascule

Ce document explique comment Claude s'authentifie quand l'autopilote SEO travaille, pourquoi il y a **deux modes**, qui choisit entre les deux, et ce qui se passe quand un plafond est atteint. Pour les gestes à faire (créer la clé, préparer le jeton, saisir les secrets), suis `docs/superviseur/installation.md`, étapes 5, 6 et 14.

## 1. En deux phrases

- **Jusqu'au 16/11/2026**, Claude travaille avec une **clé API Anthropic** (facturée à l'usage, couverte par un crédit offert de 200 $ par mois qui expire à cette date).
- **À partir du 16/11/2026**, il travaille avec **ton abonnement Claude**, par un jeton longue durée. Rien n'est facturé à l'usage dans ce mode, mais un plafond de sécurité compte quand même la dépense « au tarif API ».

Le **dashboard** décide du mode pour chaque run. Le conteneur du superviseur n'expose à Claude qu'**un seul** des deux secrets à la fois.

## 2. Pourquoi deux modes

| | Mode API | Mode abonnement |
|---|---|---|
| Secret | `ANTHROPIC_API_KEY` | `CLAUDE_CODE_OAUTH_TOKEN` (obtenu avec `claude setup-token`) |
| Facturation | À l'usage, sur la console Anthropic | Comprise dans l'abonnement |
| Quand | Maintenant, jusqu'au 16/11/2026 | Après la bascule |
| Plafond du mois (garde-fou du dashboard) | 150 $ par défaut | 300 $ par défaut, comptés « au tarif API » : rien n'est facturé |

La raison de cette organisation : le crédit offert de 200 $ par mois permet de lancer l'autopilote tout de suite sans toucher à l'abonnement, puis l'abonnement prend le relais quand ce crédit expire. Les deux secrets sont donc dans le conteneur, mais jamais utilisés en même temps.

## 3. Qui décide, et comment c'est transmis

1. Quand le relais du conteneur **prend un run** dans la file du dashboard (appel `claim`), le dashboard choisit le mode (`API` ou `SUBSCRIPTION`), l'écrit dans le run (`authMode`) et le renvoie au relais dans le champ **`auth`** de sa réponse. Cela vaut pour **tous** les types de run.
2. Le relais transmet ce choix au lanceur de Claude par la variable **`MC_CLAUDE_AUTH`** (valeurs `API` ou `SUBSCRIPTION`).
3. Le lanceur, `claude-wrapper.sh`, ne lit que **le secret correspondant** et n'exporte que cette variable.

**Important : la transmission de `MC_CLAUDE_AUTH` (point 2) arrive avec le relais à jour.** Tant que l'ancien relais tourne, la variable est absente ; le wrapper n'accepte alors que le cas sans ambiguïté (un seul secret) et refuse quand les deux sont présents.

Ce que fait exactement le wrapper (`deploy/superviseur/bin/claude-wrapper.sh`) :

- au démarrage du conteneur, `entrypoint.sh` écrit chaque secret dans **son propre fichier de session**, en mémoire seulement : `~/.claude-env-api` et `~/.claude-env-abonnement`. Ils disparaissent à chaque redémarrage et ne sont jamais dans un volume ni dans l'image ;
- le wrapper commence par **effacer** toute variable d'authentification héritée de l'environnement ;
- avec `MC_CLAUDE_AUTH=API`, il lit **seulement** le fichier de la clé API et exporte `ANTHROPIC_API_KEY` ; le jeton d'abonnement n'est jamais chargé ;
- avec `MC_CLAUDE_AUTH=SUBSCRIPTION`, il lit **seulement** le fichier du jeton et exporte `CLAUDE_CODE_OAUTH_TOKEN` ; la clé API n'est jamais chargée ;
- **jamais les deux à la fois** pour le processus Claude : il ne peut donc jamais hésiter sur ce qui est facturé. Précision honnête : les deux fichiers de session restent lisibles par tout programme du conteneur (y compris le code des sites testés) ; le cloisonnement des lectures de l'agent vérificateur est traité côté relais ;
- **pas de repli de l'un sur l'autre** : si le mode API est demandé et que la clé est vide, il s'arrête avec une erreur (il ne bascule pas en douce sur l'abonnement, ce qui serait une dépense non prévue) ;
- si `MC_CLAUDE_AUTH` est absent ou invalide : il n'accepte que le cas sans ambiguïté (un seul secret disponible). Avec **les deux** secrets présents, il **refuse** de lancer Claude.

## 4. Les trois réglages possibles et la bascule

Le dashboard connaît trois réglages du mode (`authMode`) :

| Réglage | Effet |
|---|---|
| `API_THEN_SUBSCRIPTION` (**défaut**) | Clé API d'abord, abonnement ensuite (bascule automatique) |
| `API` | Toujours la clé API |
| `SUBSCRIPTION` | Toujours l'abonnement |

Avec le réglage par défaut, le dashboard utilise la **clé API** tant que ces deux conditions sont vraies :
- la date de bascule `apiUntil` n'est pas atteinte (**2026-11-16 à 00:00 UTC**) ;
- la dépense API du mois est **sous le plafond API** (150 $ par défaut).

Dès que l'une des deux cesse d'être vraie, le dashboard passe à l'**abonnement**. Les deux causes de bascule :

1. **La date.** À partir du 16/11/2026, 00:00 UTC.
2. **Le plafond.** Si la dépense API du mois atteint le plafond avant la date. Dans ce cas la bascule est donc **anticipée** : elle est notée avec une gravité d'avertissement.

Le changement de réglage (API seul, abonnement seul, nouvelle date, nouveaux plafonds) se fera depuis l'écran des réglages de l'autopilote : **réglage disponible quand l'écran des réglages de l'autopilote sera livré**.

## 5. Les plafonds et la façon dont la dépense est comptée

| Plafond | Valeur par défaut | Sens |
|---|---|---|
| Mode API (par mois) | 150 $ | Dépassé : bascule sur l'abonnement (avec le réglage par défaut) |
| Mode abonnement (par mois) | 300 $ « au tarif API » | Garde-fou : rien n'est facturé, mais on compte quand même pour éviter un emballement |
| Budget IA par site (par mois) | selon la politique du site | Contrôlé à l'approbation et à l'exécution |

La **dépense** est la somme des coûts (`costUsd`) des runs du **mois en cours, en UTC** (le mois commence le 1er à 00:00 UTC, donc à l'heure d'Abidjan aussi, UTC+0). Elle est comptée **séparément par mode** :

- un run en mode API compte pour l'API ;
- un run en mode abonnement compte pour l'abonnement ;
- les runs plus anciens, sans mode enregistré, comptent comme **API** ;
- un run en cours est compté avec le coût déjà mesuré.

**Réservation avant de lancer une tâche automatique en mode API.** Une tâche en cours peut encore dépenser jusqu'au plafond de son run. Avant de lancer une nouvelle tâche automatique, le dashboard additionne donc : la dépense du mois, ce que les tâches automatiques déjà en cours peuvent encore dépenser jusqu'à leur plafond, et le plafond de la nouvelle tâche (5 $ par run, 1 $ par vérification, sauf si vous avez posé `MC_CLAUDE_MAX_BUDGET_USD` et `MC_VERIFIER_MAX_BUDGET_USD` dans le `.env` du dashboard). Si le total dépasse le plafond mensuel de la clé API, la tâche n'est pas lancée en API : avec le réglage par défaut et l'abonnement prêt, elle part en abonnement ; sinon elle attend la fin des tâches en cours (ou le mois suivant). Les tâches lancées à la main ne sont jamais retenues. Cette réservation est une protection de plus : **la limite de dépense réglée dans la console Anthropic reste le filet ultime**, posez-la.

Ne sont **pas** comptés ici : la dépense de rédaction du module SEO et celle de DataForSEO, qui ont leurs propres plafonds (elles figurent dans les résumés).

À ne pas confondre avec `MC_CLAUDE_MAX_BUDGET_USD` (5 $ par défaut), qui limite **un seul run**, et `MC_VERIFIER_MAX_BUDGET_USD` (1 $), qui limite **une seule vérification** par le second agent. Ce sont des réglages du conteneur (`.env.superviseur`).

## 6. Quand un plafond est atteint

| Situation | Runs lancés par l'autopilote | Runs lancés à la main |
|---|---|---|
| Plafond du mode courant atteint | **Refusés** : ils restent en file jusqu'au mois suivant. Une ligne « Budget atteint » est écrite **une fois par mois** | **Jamais bloqués** par un plafond |
| Plafond API atteint, réglage par défaut | Le dashboard bascule sur l'abonnement : les runs continuent dans ce mode | Idem |
| Plafond abonnement atteint | Refusés jusqu'au mois suivant (pas de retour automatique à la clé API) | Jamais bloqués |
| Abonnement requis mais non configuré (voir ci-dessous) | **Aucun run** | **Aucun run non plus** |

Un run refusé n'est pas perdu : il reste dans la file et sera pris quand la situation change (nouveau mois, plafond relevé, abonnement prêt).

## 7. Le cas « abonnement non configuré »

Le dashboard ne voit pas les secrets du conteneur. Il sait que l'abonnement est prêt uniquement grâce à une variable de **son** environnement : **`MC_CLAUDE_SUBSCRIPTION_READY=1`** (valeurs « vraies » comme `1`, `true`, `oui`). Absente ou vide, l'abonnement est considéré comme **non configuré**.

Si le mode abonnement est requis (date atteinte ou plafond API atteint) et que cette variable n'est pas posée :

- **aucun run n'est lancé**, y compris les runs manuels : le dashboard préfère ne rien faire que de repasser en douce sur la clé API et dépasser son plafond ;
- une **alerte critique** est écrite dans le journal des actions (type « Mode d'authentification changé », gravité critique ; le texte de l'entrée commence par « Mode d'authentification de l'IA changé » quand il s'agit d'une vraie bascule), **une fois par jour** ;
- les runs **restent en file**, rien n'est perdu.

**Que faire :**
1. Générer le jeton sur ton PC : `claude setup-token`.
2. Le saisir sur le VPS : `./saisir-secret.sh CLAUDE_CODE_OAUTH_TOKEN` (dans `deploy/superviseur`), puis `./install.sh`.
3. Le tester : `docker exec -e MC_CLAUDE_AUTH=SUBSCRIPTION superviseur-seo /opt/superviseur/bin/claude-wrapper.sh -p "Réponds uniquement par le mot OK"`.
4. Poser `MC_CLAUDE_SUBSCRIPTION_READY=1` dans le `.env` du **dashboard** et recréer son conteneur.

Le pas à pas complet, avec les commandes, est à l'étape 14 de `installation.md`. **À faire avant le 16/11/2026.**

Cette variable n'a pas sa place dans `.env.superviseur` : `install.sh` la refuse.

## 8. Voir le mode actif et les bascules

Tout passe par le **journal des actions** du dashboard (page `/seo/autopilote`) : **page disponible quand l'écran du journal des actions sera livré**. Les événements sont déjà enregistrés en base. Tu y trouveras :

- **« Mode d'authentification changé »** (le texte de chaque entrée commence par « Mode d'authentification de l'IA changé ») : à chaque bascule (de la clé API vers l'abonnement, ou l'inverse), avec la raison (« Date de bascule atteinte : abonnement utilisé » ou « Plafond du mois atteint en mode API : abonnement utilisé »). Gravité normale pour la date, **avertissement** pour un plafond atteint. Le tout premier enregistrement du mode n'est pas une bascule et n'est pas journalisé. Le même type, en gravité **critique**, signale l'abonnement non configuré (une fois par jour) ;
- **« Budget atteint »** : le plafond du mode courant est atteint, les runs automatiques sont suspendus (une fois par mois).

Le conteneur, lui, garde dans `/work/logs/claude.log` (`docker exec superviseur-seo tail -n 50 /work/logs/claude.log`) la trace des runs, où devraient figurer les erreurs du wrapper (par exemple « mode API demandé mais ANTHROPIC_API_KEY est vide »).

## 9. Calendrier récapitulatif

| Période | Mode utilisé | À faire |
|---|---|---|
| **Aujourd'hui** | Clé API (réglage par défaut) | Clé API saisie dans le conteneur. Jeton d'abonnement à préparer sans attendre |
| **Avant le 16/11/2026** (idéalement une semaine avant) | Clé API | `claude setup-token` sur le PC, saisie du jeton avec `saisir-secret.sh`, `./install.sh`, test, puis `MC_CLAUDE_SUBSCRIPTION_READY=1` sur le dashboard |
| **Si le plafond API (150 $) est atteint avant** | Abonnement (bascule anticipée) | Idem : l'abonnement doit être prêt, sinon plus aucun run |
| **16/11/2026, 00:00 UTC** | Abonnement | Vérifier la ligne « Mode d'authentification de l'IA changé » dans le journal |
| **Après** | Abonnement, plafond 300 $ par mois | Surveiller « Budget atteint » ; relancer à la main si besoin (jamais bloqué) |

## 10. Dépannage

| Symptôme | Cause probable | Action |
|---|---|---|
| Plus aucun run ne démarre après la date de bascule, alerte critique dans le journal | `MC_CLAUDE_SUBSCRIPTION_READY` pas posée (abonnement « non configuré ») | Étapes du paragraphe 7 |
| Même symptôme, mais la variable est posée | Dashboard pas recréé après la modification du `.env` | `docker compose up -d --force-recreate app` dans `/home/deployer/mission-control` |
| Un run échoue avec « mode API demandé mais ANTHROPIC_API_KEY est vide » | Clé API non saisie dans le conteneur | `./saisir-secret.sh ANTHROPIC_API_KEY` puis `./install.sh` |
| Un run échoue avec « MC_CLAUDE_AUTH absent ou invalide » alors que les deux secrets sont présents | Le relais ne transmet pas le choix du dashboard | Mettre à jour le relais (voir la question ouverte de `installation.md`) |
| Message « aucun jeton d'abonnement fourni » dans les journaux, mode abonnement | Jeton d'abonnement absent du conteneur | `./saisir-secret.sh CLAUDE_CODE_OAUTH_TOKEN` puis `./install.sh` |
| `verifier.sh` affiche « authentification d'abonnement manquante » | Jeton d'abonnement non saisi | Idem ; à régler avant le 16/11/2026 |
| `verifier.sh` affiche « clé API manquante » | Clé API non saisie | `./saisir-secret.sh ANTHROPIC_API_KEY` puis `./install.sh` |
| Les runs automatiques restent en file, « Budget atteint » dans le journal | Plafond du mode courant atteint | Attendre le mois suivant, ou lancer les runs à la main (jamais bloqués) ; relever le plafond quand l'écran des réglages sera livré |
| La clé API est refusée (erreur d'authentification) | Clé révoquée, mal copiée, ou crédit épuisé | Vérifier la clé et le solde dans la console Anthropic, la ressaisir si besoin |
| `install.sh` refuse `GITHUB_MERGE_TOKEN` ou `MC_CLAUDE_SUBSCRIPTION_READY` | Ces variables sont dans `.env.superviseur` | Les retirer : elles appartiennent au `.env` du dashboard |
