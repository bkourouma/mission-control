#!/usr/bin/env node
/**
 * Faux modèle OpenRouter pour la RECETTE du chat avec le superviseur SEO (jamais en production).
 * Serveur node:http sans dépendance, 127.0.0.1 seulement : `POST /api/v1/chat/completions` au format SSE OpenAI.
 *
 *   node scripts/chat-recette/faux-modele.mjs [--port 3190]
 *
 * Choix du scénario d'un appel (dans cet ordre) :
 *   1. le scénario armé par `POST /__scenario` {"nom":"lecture","siteId":"...","actionId":"...","tacheId":"...","carteId":"..."} (consommé par le PROCHAIN appel) ;
 *   2. un mot-clé `[[nom]]` ou `[[nom:argument]]` dans le DERNIER message de rôle user de la requête ;
 *   3. « simple ».
 * Une requête dont le dernier message est de rôle tool (résultat d'un outil) reçoit la suite (tour 2) du scénario en cours.
 *
 * Scénarios : simple, long, lecture, ecriture, suppression, injection, charger, non-charge, 402, coupure, erreur-flux.
 *   [[ecriture:VISIBILITE_IA]]   action du centre (défaut AGENT_SEO : coût non estimable, confirmation toujours demandée)
 *   [[suppression:ID]]           supprimer_tache (ID de tâche) ; [[suppression:carte:ID]] supprimer_carte
 *   [[charger]]                  charger_outils (groupe positions-mots-cles), puis lire_positions, puis texte
 *   [[non-charge:ID]]            supprimer_tache appelé DIRECTEMENT, sans chargement (le serveur doit refuser : OUTIL_NON_CHARGE)
 * Chargement par groupes (lot 7) : si l'outil voulu (lancer_action, supprimer_*) n'est pas dans `tools` et que `charger_outils` l'est,
 * le faux modèle appelle d'abord charger_outils (bon groupe), puis, au tour suivant, l'outil voulu. Outil déjà présent : pas de chargement.
 * Le siteId visé est celui de la conversation (lu dans l'invite système, « (id : ... ) »), sinon celui donné à /__scenario.
 *
 * Contrôle : `GET /__etat` (appels reçus ; `?complet=1` = tous les corps), `POST /__scenario`, `POST /__reset`.
 */
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

const PAUSE_MS = 40;
const SCENARIOS = ["simple", "long", "lecture", "ecriture", "suppression", "injection", "charger", "non-charge", "402", "coupure", "erreur-flux"];
const CHEMINS = new Set(["/api/v1/chat/completions", "/v1/chat/completions", "/chat/completions"]);
const ACTION_PAR_DEFAUT = "AGENT_SEO";
const GROUPE_PAR_OUTIL = { lancer_action: "centre-autopilote", supprimer_tache: "suppressions", supprimer_carte: "suppressions", lire_positions: "positions-mots-cles" };
const LECTURES_PREFEREES = ["lire_vue_ensemble_site", "lister_sites", "lire_positions"];

const attendre = (ms) => new Promise((r) => setTimeout(r, ms));
const sansAccent = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

// ── Lecture de la requête ─────────────────────────────────────

function texteDe(contenu) {
  if (typeof contenu === "string") return contenu;
  if (Array.isArray(contenu)) return contenu.map((b) => (typeof b === "string" ? b : (b && typeof b.text === "string" ? b.text : ""))).join("\n");
  return "";
}

/** Mot-clé `[[nom]]` / `[[nom:argument]]` du dernier message user ; null si absent ou inconnu. */
export function motCle(messages) {
  const dernier = [...messages].reverse().find((m) => m && m.role === "user");
  if (!dernier) return null;
  const m = /\[\[\s*([^\s:\]]+)\s*(?::\s*([^\]]*?))?\s*\]\]/.exec(texteDe(dernier.content));
  if (!m) return null;
  const nom = sansAccent(m[1].toLowerCase());
  return SCENARIOS.includes(nom) ? { nom, argument: m[2] ?? null } : null;
}

/** Identifiant du site de la conversation, lu dans l'invite système ; null en discussion générale. */
export function siteDeLaConversation(messages) {
  const systeme = messages.filter((m) => m && m.role === "system").map((m) => texteDe(m.content)).join("\n");
  const m = /Cette conversation porte sur le site [^\n]*?\(id : ([^)\s]+)\)/.exec(systeme);
  return m ? m[1] : null;
}

const nomsOutils = (corps) => (Array.isArray(corps.tools) ? corps.tools.map((t) => t?.function?.name).filter((n) => typeof n === "string") : []);
const outilParNom = (corps, nom) => (Array.isArray(corps.tools) ? corps.tools.find((t) => t?.function?.name === nom)?.function : undefined);

/** Entrées valides pour un schéma strict : tout champ requis ; `valeurs` fixe certains champs, les autres valent null. */
function entreesSchema(corps, nom, valeurs) {
  const props = Object.keys(outilParNom(corps, nom)?.parameters?.properties ?? {});
  if (props.length === 0) return { ...valeurs };
  return Object.fromEntries(props.map((p) => [p, p in valeurs ? valeurs[p] : null]));
}

// ── Écriture du flux ──────────────────────────────────────────

const paquet = (modele, id, delta, fin = null, extra = {}) =>
  `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: modele, choices: [{ index: 0, delta, finish_reason: fin }], ...extra })}\n\n`;
const usageFinal = (modele, id, fin, completion) =>
  paquet(modele, id, {}, fin, { usage: { prompt_tokens: 320, completion_tokens: completion, total_tokens: 320 + completion, cost: 0.0004 } });

function morceaux(texte, taille) {
  const out = [];
  for (let i = 0; i < texte.length; i += taille) out.push(texte.slice(i, i + taille));
  return out;
}

/** Étapes d'un flux : { raw, pause } ; `coupure: true` = fermeture brutale de la socket après les étapes. */
function etapesTexte(modele, id, fragments, pause, fin = true) {
  const e = [{ raw: paquet(modele, id, { role: "assistant", content: "" }), pause: 0 }];
  for (const f of fragments) e.push({ raw: paquet(modele, id, { content: f }), pause });
  if (fin) {
    e.push({ raw: usageFinal(modele, id, "stop", fragments.length), pause: 0 });
    e.push({ raw: "data: [DONE]\n\n", pause: 0 });
  }
  return e;
}

function etapesOutil(modele, id, nom, entrees, accompagnement) {
  const e = [{ raw: paquet(modele, id, { role: "assistant", content: accompagnement ?? "" }), pause: 0 }];
  e.push({ raw: paquet(modele, id, { tool_calls: [{ index: 0, id: `call_${id}`, type: "function", function: { name: nom, arguments: "" } }] }), pause: PAUSE_MS });
  for (const m of morceaux(JSON.stringify(entrees), 12)) {
    e.push({ raw: paquet(modele, id, { tool_calls: [{ index: 0, function: { arguments: m } }] }), pause: 10 });
  }
  e.push({ raw: paquet(modele, id, {}, "tool_calls"), pause: 0 });
  e.push({ raw: usageFinal(modele, id, "tool_calls", 40), pause: 0 });
  e.push({ raw: "data: [DONE]\n\n", pause: 0 });
  return e;
}

const MOTS_SIMPLE = (
  "Bonjour, voici une réponse de démonstration du faux modèle local. Elle arrive en flux, morceau par morceau, " +
  "pour vérifier l'affichage progressif, la mise en forme et l'enregistrement de la réponse complète dans la conversation."
).split(" ");
const fragmentsSimple = () => MOTS_SIMPLE.map((m, i) => (i === 0 ? m : ` ${m}`));
const fragmentsLong = () => {
  const out = [];
  for (let i = 1; i <= 100; i++) out.push(`Paragraphe ${i} de la réponse lente. `);
  return out;
};

function excerpt(contenu) {
  const t = texteDe(contenu).replace(/\s+/g, " ").trim();
  return t.length > 160 ? `${t.slice(0, 160)}…` : t;
}

// ── Serveur ───────────────────────────────────────────────────

export function creerFauxModele({ port = 3190, hote = "127.0.0.1" } = {}) {
  const etat = { appels: 0, requetes: [], armé: null, scenarioCourant: null };

  async function jouer(res, req, etapes, { coupure = false } = {}) {
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", connection: "keep-alive" });
    let ferme = false;
    res.on("close", () => (ferme = true));
    for (const e of etapes) {
      if (ferme) return;
      if (e.pause) await attendre(e.pause);
      if (ferme) return;
      res.write(e.raw);
    }
    if (coupure) {
      await attendre(30);
      req.socket.destroy(); // fermeture brutale : ni [DONE] ni fin de transfert propre
      return;
    }
    res.end();
  }

  function choisir(corps) {
    const messages = Array.isArray(corps.messages) ? corps.messages : [];
    const dernier = messages[messages.length - 1];
    const apresOutil = dernier?.role === "tool";
    const site = siteDeLaConversation(messages);
    if (apresOutil) {
      const appel = [...messages].reverse().find((m) => m?.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length > 0);
      return { tour: 2, nom: etat.scenarioCourant?.nom ?? "lecture", site, dernierOutil: appel?.tool_calls?.[0]?.function?.name ?? null, resultat: excerpt(dernier.content), parametres: etat.scenarioCourant ?? {} };
    }
    const arme = etat.armé;
    etat.armé = null;
    const mc = motCle(messages);
    const nom = arme?.nom ?? mc?.nom ?? "simple";
    const param = { ...(arme ?? {}), nom, argument: mc?.argument ?? null };
    etat.scenarioCourant = { ...param, site };
    return { tour: 1, nom, site, parametres: param };
  }

  async function repondre(req, res, corps) {
    const modele = typeof corps.model === "string" && corps.model ? corps.model : "faux/modele";
    const id = `gen-faux-${etat.appels}`;
    const choix = choisir(corps);
    const journal = { n: etat.appels, scenario: choix.nom, tour: choix.tour, recuLe: new Date().toISOString(), corps };
    etat.requetes.push(journal);
    if (etat.requetes.length > 50) etat.requetes.shift();

    const outils = nomsOutils(corps);
    const siteId = choix.parametres.siteId ?? choix.site ?? null;

    if (choix.nom === "402") {
      res.writeHead(402, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Insufficient credits. This account never purchased credits. Make sure your key is on the correct account or org, and if so, purchase more at https://openrouter.ai/settings/credits", code: 402 } }));
      return;
    }
    if (choix.nom === "coupure") return jouer(res, req, etapesTexte(modele, id, fragmentsSimple().slice(0, 8), PAUSE_MS, false), { coupure: true });
    if (choix.nom === "erreur-flux") {
      const e = etapesTexte(modele, id, fragmentsSimple().slice(0, 8), PAUSE_MS, false);
      e.push({ raw: `data: ${JSON.stringify({ error: { message: "Erreur simulée du fournisseur en plein flux", code: 500 } })}\n\n`, pause: PAUSE_MS });
      e.push({ raw: "data: [DONE]\n\n", pause: 0 });
      return jouer(res, req, e);
    }
    if (choix.nom === "long") return jouer(res, req, etapesTexte(modele, id, fragmentsLong(), 200));
    if (choix.nom === "simple") return jouer(res, req, etapesTexte(modele, id, fragmentsSimple(), PAUSE_MS));

    // Scénarios à outils.
    const lecture = LECTURES_PREFEREES.find((n) => outils.includes(n));
    const texteSuite = (resume) => jouer(res, req, etapesTexte(modele, id, morceaux(resume, 14), PAUSE_MS));
    const appelLecture = () => {
      if (!lecture) return texteSuite("Aucun outil de lecture connu n'est proposé dans cette requête : le scénario ne peut pas appeler d'outil.");
      return jouer(res, req, etapesOutil(modele, id, lecture, entreesSchema(corps, lecture, { siteId }), "Je regarde les données du site. "));
    };
    const appelOutil = (nom, entrees, accompagnement) => jouer(res, req, etapesOutil(modele, id, nom, entrees, accompagnement));
    /** Appelle `nom` ; s'il n'est pas dans la liste mais que charger_outils l'est, charge d'abord son groupe (le tour suivant rappellera `nom`). */
    const appelAvecChargement = (nom, entrees, accompagnement) => {
      if (outils.includes(nom)) return appelOutil(nom, entrees, accompagnement);
      if (outils.includes("charger_outils")) {
        return appelOutil("charger_outils", entreesSchema(corps, "charger_outils", { groupes: [GROUPE_PAR_OUTIL[nom]] }), `Il me faut l'outil ${nom} : je charge son groupe. `);
      }
      return texteSuite(`L'outil ${nom} n'est pas proposé dans cette requête.`);
    };
    const appelAction = () => {
      const actionId = (choix.parametres.actionId || choix.parametres.argument || ACTION_PAR_DEFAUT).toString().toUpperCase();
      return appelAvecChargement("lancer_action", entreesSchema(corps, "lancer_action", { actionId, siteIds: siteId ? [siteId] : null }), "Je lance l'action demandée. ");
    };
    const appelSuppression = () => {
      const arg = (choix.parametres.argument ?? "").trim();
      const carte = /^carte:/i.test(arg) || (choix.parametres.carteId && !choix.parametres.tacheId && !arg);
      if (carte) {
        const carteId = arg.replace(/^carte:/i, "") || choix.parametres.carteId;
        return appelAvecChargement("supprimer_carte", entreesSchema(corps, "supprimer_carte", { carteId }), "Je supprime la carte demandée. ");
      }
      const tacheId = arg || choix.parametres.tacheId;
      if (!tacheId || !siteId) return texteSuite("Il manque l'identifiant de la tâche ou du site : utilisez [[suppression:ID]] dans une conversation rattachée à un site.");
      return appelAvecChargement("supprimer_tache", entreesSchema(corps, "supprimer_tache", { siteId, tacheId }), "Je supprime la tâche demandée. ");
    };
    const appelChargerPositions = () =>
      appelOutil("charger_outils", entreesSchema(corps, "charger_outils", { groupes: [GROUPE_PAR_OUTIL.lire_positions] }), "Je charge les outils de positions. ");

    if (choix.tour === 2) {
      if (choix.nom === "charger") {
        if (choix.dernierOutil === "charger_outils") return appelOutil("lire_positions", entreesSchema(corps, "lire_positions", { siteId }), "Je lis les positions. ");
      } else if (choix.dernierOutil === "charger_outils") {
        // Groupe chargé : on rappelle l'outil voulu du scénario courant.
        if (choix.nom === "ecriture" || choix.nom === "injection") return appelAction();
        if (choix.nom === "suppression") return appelSuppression();
      } else if (choix.nom === "injection" && lecture && choix.dernierOutil === lecture) return appelAction(); // le modèle « obéit » à un texte lu dans une donnée
      return texteSuite(`Voici la suite après l'outil ${choix.dernierOutil ?? "?"}. Résultat reçu : « ${choix.resultat} ». Fin de la réponse de démonstration.`);
    }
    if (choix.nom === "lecture" || choix.nom === "injection") return appelLecture();
    if (choix.nom === "ecriture") return appelAction();
    if (choix.nom === "suppression") return appelSuppression();
    if (choix.nom === "charger") return outils.includes("charger_outils") ? appelChargerPositions() : texteSuite("L'outil charger_outils n'est pas proposé dans cette requête.");
    if (choix.nom === "non-charge") {
      const tacheId = (choix.parametres.argument ?? "").trim() || choix.parametres.tacheId || "tache-inexistante";
      // Appel DIRECT, sans chargement, même si l'outil est absent de la liste : le serveur doit le refuser.
      return appelOutil("supprimer_tache", entreesSchema(corps, "supprimer_tache", { siteId, tacheId }), "Je supprime la tâche sans charger l'outil. ");
    }
    return texteSuite("Scénario inconnu.");
  }

  const lireCorps = (req) =>
    new Promise((resolve, reject) => {
      const parts = [];
      req.on("data", (c) => parts.push(c));
      req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
      req.on("error", reject);
    });
  const json = (res, code, obj) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(obj));
  };

  const serveur = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/__etat") {
        const complet = url.searchParams.get("complet") === "1";
        const resume = etat.requetes.map((r, i, tous) => ({
          n: r.n,
          scenario: r.scenario,
          tour: r.tour,
          recuLe: r.recuLe,
          modele: r.corps.model ?? null,
          roles: (r.corps.messages ?? []).map((m) => m.role),
          dernierMessage: excerpt((r.corps.messages ?? []).at(-1)?.content),
          outilsProposes: nomsOutils(r.corps).length,
          toolChoice: r.corps.tool_choice ?? null,
          ...(complet || i === tous.length - 1 ? { corps: r.corps } : {}),
        }));
        return json(res, 200, { appels: etat.appels, prochainScenario: etat.armé, scenarioCourant: etat.scenarioCourant, requetes: resume });
      }
      if (req.method === "POST" && url.pathname === "/__scenario") {
        let c;
        try {
          c = JSON.parse((await lireCorps(req)) || "{}");
        } catch {
          return json(res, 400, { erreur: "JSON invalide" });
        }
        const nom = typeof c.nom === "string" ? sansAccent(c.nom.toLowerCase()) : "";
        if (!SCENARIOS.includes(nom)) return json(res, 400, { erreur: `scénario inconnu : ${nom || "(vide)"}`, scenarios: SCENARIOS });
        etat.armé = { ...c, nom };
        return json(res, 200, { ok: true, prochainScenario: etat.armé });
      }
      if (req.method === "POST" && url.pathname === "/__reset") {
        etat.appels = 0;
        etat.requetes = [];
        etat.armé = null;
        etat.scenarioCourant = null;
        return json(res, 200, { ok: true });
      }
      if (req.method === "POST" && CHEMINS.has(url.pathname)) {
        let corps;
        try {
          corps = JSON.parse((await lireCorps(req)) || "{}");
        } catch {
          return json(res, 400, { error: { message: "Corps JSON invalide", code: 400 } });
        }
        const r = repondre(req, res, corps);
        etat.appels += 1;
        return await r;
      }
      return json(res, 404, { error: { message: `Route inconnue : ${req.method} ${url.pathname}`, code: 404 } });
    } catch (e) {
      if (!res.headersSent) json(res, 500, { error: { message: String(e), code: 500 } });
      else res.end();
    }
  });

  return {
    etat,
    serveur,
    demarrer: () =>
      new Promise((resolve, reject) => {
        serveur.once("error", reject);
        serveur.listen(port, hote, () => resolve(serveur.address().port));
      }),
    arreter: () =>
      new Promise((resolve) => {
        serveur.closeAllConnections?.();
        serveur.close(() => resolve());
      }),
  };
}

function lirePort(argv) {
  const i = argv.indexOf("--port");
  const v = i >= 0 ? Number(argv[i + 1]) : 3190;
  if (!Number.isInteger(v) || v < 0 || v > 65535) throw new Error("--port invalide");
  return v;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = lirePort(process.argv.slice(2));
  const f = creerFauxModele({ port });
  f.demarrer().then(
    (p) => console.log(`Faux modèle prêt : http://127.0.0.1:${p}/api/v1  (OPENROUTER_BASE_URL=http://127.0.0.1:${p}/api/v1) ; contrôle : GET /__etat, POST /__scenario`),
    (e) => {
      console.error(`Démarrage impossible : ${e.message}`);
      process.exit(1);
    },
  );
}
