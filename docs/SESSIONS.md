# Sessions Claude : PC et cloud dans le dashboard

Page **Sessions Claude** (`/sessions`) : ce que Claude fait en ce moment, sur le PC et sur le web, rangé par projet.
Deux sources, deux niveaux de détail, volontairement différents.

| | Sessions du PC (Claude Desktop, Claude Code) | Sessions du web (claude.ai/code) |
|---|---|---|
| Comment on les voit | un agent sur le PC lit les fichiers de Claude | le relevé GitHub existant repère branches et PR |
| État | Travaille · Ouverte · Fermée · État inconnu | Activité récente · PR ouverte · Fusionnée · Fermée · Branche |
| Détail | **suivi en direct** : messages, outils, fichiers modifiés | titre, branche, lien vers la PR et vers la session |
| Fraîcheur | quelques secondes | 30 minutes (cron du relevé GitHub) |

Le dashboard ne dit **jamais** qu'une session web « tourne » : GitHub ne le sait pas. Il montre ce qu'il voit.

## Sessions du PC : l'agent

`scripts/sync-claude-sessions.mjs` (Node ≥ 20, aucune dépendance) :

1. **Repère les sessions ouvertes** : chaque session s'inscrit dans `~/.claude/sessions/<pid>.json` ; le processus doit être vivant *et* s'appeler `claude`/`node` (un numéro de processus réattribué après un redémarrage ne compte pas). Les sessions fermées depuis moins de 24 h restent suivies pour voir leur fin.
2. **Lit le transcript** `~/.claude/projects/<dossier>/<sessionId>.jsonl` à partir de l'octet où le dashboard en est (`GET /api/ingest/sessions`). Première vue d'une session déjà longue : seulement les 512 derniers Ko.
3. **Réduit chaque ligne sur le PC** puis envoie (`POST /api/ingest/sessions`).
4. **Déduit le dépôt** avec `git remote get-url origin` du dossier de travail → rattachement au projet (sinon : nom du dossier = nom d'un dépôt suivi, sinon « sans projet »).

### Ce qui part du PC, et ce qui n'en part pas

| Part | Ne part jamais |
|---|---|
| vos messages, les réponses de Claude | le contenu des fichiers lus ou écrits |
| une ligne par outil (`Edit src/menu.ts`, `bash: npm test`) | la sortie des commandes et des outils (seulement « Terminé » ou « Erreur : … » sur une ligne) |
| la commande `bash` complète (clip à 1 500 caractères) | les réflexions internes de Claude, les messages des sous-agents |

Les secrets courants (jetons GitHub, clés `sk-…`, `MOT_DE_PASSE=…`, clés privées) sont masqués **sur le PC**, puis une seconde fois par le serveur. Attention : une commande `bash` qui contient un fichier en entier (`cat > f <<EOF …`) l'emporte avec elle ; c'est la commande, pas une lecture.

### Installation

1. **Jeton** : celui de `INGEST_TOKEN` du dashboard visé (le `.env` du VPS pour la production).
2. **Où envoyer** : `DASHBOARD_URL` (défaut `http://127.0.0.1:3200` = tunnel SSH vers le VPS : `ssh -N -L 3200:127.0.0.1:3200 CGCI`). Le jour où `dashboard.allianceconsultants.net` est en ligne, mettre cette adresse.
3. **Configuration** : variables d'environnement, ou fichier `~/.mission-control-sessions.json` (les variables priment) :

   ```json
   { "url": "https://dashboard.allianceconsultants.net", "token": "…" }
   ```

   Sous Windows : `C:\Users\<vous>\.mission-control-sessions.json`. Le jeton reste ainsi hors des lignes de commande et des tâches planifiées.
4. **Essai à blanc** (n'envoie rien) : `node scripts/sync-claude-sessions.mjs --dry-run`
5. **En continu** : `node scripts/sync-claude-sessions.mjs --watch` (un relevé toutes les 5 s, `--interval N` pour changer).

### Démarrage automatique (Windows)

À lancer **une fois**, dans PowerShell (crée une tâche qui démarre l'agent à l'ouverture de session, sans fenêtre) :

```powershell
$node = (Get-Command node).Source
$action = New-ScheduledTaskAction -Execute $node -Argument '"D:\APP\ACC DashBoard\scripts\sync-claude-sessions.mjs" --watch' -WorkingDirectory 'D:\APP\ACC DashBoard'
$trigger = New-ScheduledTaskTrigger -AtLogOn
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName 'MissionControl-Sessions' -Action $action -Trigger $trigger -Settings $settings
Start-ScheduledTask -TaskName 'MissionControl-Sessions'
```

Pour l'arrêter : `Stop-ScheduledTask MissionControl-Sessions` ; pour la supprimer : `Unregister-ScheduledTask MissionControl-Sessions -Confirm:$false`.

### Quand l'agent s'arrête

Sans rapport depuis 90 s, la page l'écrit (« L'agent du PC ne répond plus ») et les sessions passent en **État inconnu** : jamais « Travaille » ou « Ouverte » sur un état périmé. Au redémarrage, l'agent reprend exactement où le serveur en était (aucun doublon, aucun trou).

## Sessions du web : le relevé GitHub

`scripts/collect-github.mjs` (le relevé qui tourne déjà toutes les 30 min sur le VPS) fait deux appels de plus par dépôt :

- les 30 dernières PR (`pulls?state=all&sort=updated`) ;
- les branches `claude/*` avec la date de leur dernier commit (GraphQL).

Est une session web : une PR dont le corps contient un lien `https://claude.ai/code/session_…` **ou** dont la branche commence par `claude/`, avec une activité dans les 14 derniers jours ; plus toute branche `claude/*` sans PR. Les branches `claude/issue-N` sont exclues : ce sont les runs lancés depuis le dashboard (voir « Claude sur les dépôts »). Seuls les dépôts reliés à un projet sont relevés.

Limite à connaître : le lien `claude.ai/code/session_…` figure aussi dans les PR de certaines sessions lancées depuis le bureau ; elles apparaissent donc ici aussi, avec le détail complet côté « Sur ce PC » quand l'agent tourne.

## Contrat d'API (jeton d'ingestion)

- `GET  /api/ingest/sessions` → `{ "cursors": { "<sessionId>": <octet>, … } }`
- `POST /api/ingest/sessions` → `{ "host", "sessions": [{ "sessionId", "cwd", "repo", "title", "branch", "entrypoint", "model", "live", "startedAt", "lastActivityAt", "fromCursor", "cursor", "reset"?, "events": [{ "kind", "tool", "toolUseId", "title", "detail", "isError", "at" }] }] }` → `{ "ok": true, "cursors": { … } }`
- `POST /api/ingest/repos` : champ facultatif `claudeSessions` par dépôt (voir la doc de la route).

Garanties : les événements ne sont acceptés que s'ils partent de l'octet où en est le serveur (`fromCursor`) : un envoi rejoué ne crée pas de doublon, et la réponse indique toujours l'octet du serveur. 200 événements par session et par envoi, 40 sessions par rapport, 20 000 événements conservés par session (les plus anciens sont supprimés).

## Fichiers

| | |
|---|---|
| `scripts/sync-claude-sessions.mjs` | l'agent du PC (+ `.test.mjs`) |
| `scripts/collect-github.mjs` | relevé GitHub, partie sessions web |
| `src/lib/claude-sessions.ts` | stockage, listes, rapprochement avec les projets |
| `src/lib/claude-session-state.ts` | états affichés (purs, partagés avec le navigateur) |
| `src/app/api/ingest/sessions/route.ts` | réception des rapports de l'agent |
| `src/app/api/sessions/…` | lecture par l'interface |
| `src/components/sessions/…`, `src/app/sessions/…` | pages `/sessions` et `/sessions/[id]` |
