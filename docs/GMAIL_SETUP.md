# Brancher Gmail (OAuth2)

Une seule fois, ~10 minutes. Google exige que **tu** crées une « application » pour que Mission Control puisse lire tes emails avec ton accord.
*(Alternative immédiate : ajouter Gmail comme compte **IMAP** avec un mot de passe d'application, sans rien configurer chez Google — voir le README.)*

## 1. Créer le projet et activer l'API

1. Ouvre <https://console.cloud.google.com/> avec le compte Google de ton choix (le projet est indépendant des boîtes que tu connecteras).
2. Crée un projet (ex. « Mission Control »).
3. **APIs et services → Bibliothèque** → cherche **Gmail API** → **Activer**.

## 2. Écran de consentement

**APIs et services → Écran de consentement OAuth** (ou *Google Auth Platform* selon l'interface) :

1. Type d'utilisateur : **Externe**.
2. Nom de l'application, ton email d'assistance et de contact.
3. **Accès aux données / Scopes** : ajoute `https://www.googleapis.com/auth/gmail.modify` **et** `https://www.googleapis.com/auth/gmail.send` (ce dernier permet de répondre depuis le dashboard).
4. **Utilisateurs tests** : ajoute chaque adresse Gmail que tu veux connecter (jusqu'à 100).

## 3. Créer les identifiants

**APIs et services → Identifiants → Créer des identifiants → ID client OAuth** :

- Type : **Application Web**
- **URI de redirection autorisés** :
  - en local : `http://localhost:3000/api/oauth/google/callback`
  - sur ton VPS : `https://ton-domaine/api/oauth/google/callback` (doit être identique à `APP_URL` + `/api/oauth/google/callback`)

Copie l'**ID client** et le **Code secret** dans `.env` :

```env
GOOGLE_CLIENT_ID=xxxxxxxx.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-xxxxxxxx
APP_URL=http://localhost:3000
```

Redémarre le site, puis **Comptes → Ajouter un compte → Gmail (OAuth) → Se connecter avec Google**.

## 4. ⚠️ Passer en production (sinon la connexion expire au bout de 7 jours)

Tant que l'application est en statut **« Test »**, Google révoque les jetons de longue durée après **7 jours** : le compte passerait en *Reconnexion requise* chaque semaine.

Dans l'écran de consentement, clique **Publier l'application** (statut *En production*). Comme tu es le seul utilisateur, tu n'as pas besoin de passer la vérification Google : tu verras simplement l'avertissement « Google n'a pas validé cette application » au moment du consentement (**Avancé → Accéder à Mission Control**). *(C'est le fonctionnement décrit par Google à la date de rédaction ; en cas de doute, vérifie dans la console que le compte reste connecté après une semaine.)*

## Dépannage

| Message | Cause |
|---|---|
| `redirect_uri_mismatch` | L'URI enregistrée chez Google diffère de `APP_URL` + `/api/oauth/google/callback` (http/https, port, slash final…). |
| `access_denied` / « application en test » | L'adresse n'est pas dans les *utilisateurs tests* (étape 2.4). |
| « Google n'a pas fourni de jeton de longue durée » | Le compte avait déjà autorisé l'app. Retire l'accès sur <https://myaccount.google.com/permissions> puis recommence. |
| « L'autorisation Google a expiré ou a été révoquée » | Accès retiré, ou statut *Test* > 7 jours : utilise *Reconnecter*. |

## Ce que Mission Control fait avec l'accès

Permission `gmail.modify` : **lire** les messages de la boîte de réception, les **marquer lus/non lus** et les **archiver** (retirer le label INBOX). Permission `gmail.send` : **envoyer** les réponses que tu rédiges toi-même dans le dashboard (jamais de message automatique). Aucune suppression définitive. Tu peux révoquer l'accès à tout moment sur <https://myaccount.google.com/permissions>.

> **Compte déjà connecté avant l'ajout de la réponse ?** Il n'a pas encore l'autorisation d'envoi : dans *Comptes*, ouvre ⚙ *Réglages* du compte et clique *reconnecter avec Google*.
