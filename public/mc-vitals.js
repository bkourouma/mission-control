/*!
 * mc-vitals.js : mesure de la vitesse réelle chez les visiteurs (Web Vitals de terrain) pour le tableau de bord.
 * Autonome, sans dépendance, ES5. Aucun cookie lu ou écrit, aucune donnée personnelle envoyée.
 *
 * Balise : <script src="https://<tableau de bord>/mc-vitals.js" data-key="<clé>" data-sample="1" defer></script>
 *   data-key    : clé publique du site (32 caractères [A-Za-z0-9_-]) ; sans clé valide, rien n'est mesuré ni envoyé.
 *   data-sample : part des visites mesurées, de 0 à 1 (défaut 1) ; tirage au sort une fois par page.
 *
 * Mesures : LCP (dernier « largest-contentful-paint » avant la première action du visiteur), INP (voir plus bas), CLS (plus
 * grande « fenêtre de session » de décalages : écarts < 1 s, fenêtre ≤ 5 s, décalages suivant une action exclus), FCP
 * (« first-contentful-paint »), TTFB (responseStart de la navigation). Si la page était masquée au chargement, LCP et FCP sont
 * ignorés (ils ne reflètent pas ce que le visiteur a vu). Valeurs hors bornes écartées (mêmes bornes que le serveur).
 *
 * INP (approximation sans bibliothèque) : entrées « event » du PerformanceObserver avec durationThreshold 40 ms, plus
 * « first-input » ; regroupées par interactionId (durée maximale par interaction) ; on garde les 10 plus longues. Valeur
 * retenue : la plus longue, en écartant une interaction sur 50 (rang min(⌊n/50⌋, 9) des plus longues, n = nombre
 * d'interactions, performance.interactionCount s'il existe, sinon interactions vues). Les interactions de moins de 40 ms ne sont
 * pas vues, sauf la première (« first-input ») : sans interaction, pas d'INP.
 *
 * Envoi : UNE fois, au premier passage de la page en arrière-plan (visibilitychange → hidden) ou à sa fermeture (pagehide),
 * par navigator.sendBeacon vers l'origine de cette balise, corps JSON en Blob text/plain (requête simple, sans pré-vol) :
 *   {"v":1,"p":"/chemin","d":"desktop|mobile|tablet","m":{"LCP":2140,"INP":96,"CLS":0.031,"FCP":1210,"TTFB":380}}
 * Le type d'appareil est déduit localement (agent utilisateur, écran tactile, taille d'écran) ; seul le type est envoyé.
 * Le script n'interrompt jamais la page hôte : tout est protégé par try/catch.
 */
/* eslint-disable @typescript-eslint/no-unused-vars -- « catch (e) » obligatoire en ES5 (le « catch » sans paramètre date d'ES2019) */
(function () {
  "use strict";
  var BOUNDS = { LCP: 120000, INP: 60000, CLS: 10, FCP: 120000, TTFB: 120000 };
  var MAX_PATH = 200;

  try {
    var w = window;
    var d = document;
    var nav = navigator;
    var script = d.currentScript;
    if (!script || !script.getAttribute) return;
    var key = script.getAttribute("data-key");
    if (!key || !/^[A-Za-z0-9_-]{32}$/.test(key)) return;
    var sample = parseFloat(script.getAttribute("data-sample"));
    if (!(sample >= 0 && sample <= 1)) sample = 1;
    if (!(Math.random() < sample)) return;
    var origin = /^https?:\/\/[^\/?#]+/i.exec(script.src || "");
    if (!origin) return;
    if (!nav.sendBeacon || typeof w.PerformanceObserver !== "function" || typeof w.Blob !== "function") return;

    var endpoint = origin[0] + "/api/ingest/web-vitals/" + key;
    var values = {};
    var observers = [];
    var sent = false;
    var hiddenAtLoad = d.visibilityState === "hidden";
    var perf = w.performance;

    var navEntry = function () {
      try {
        return perf && perf.getEntriesByType ? perf.getEntriesByType("navigation")[0] : null;
      } catch (e) {
        return null;
      }
    };
    var activationStart = function () {
      var n = navEntry();
      return (n && n.activationStart) || 0;
    };

    var run = function (handler, entries) {
      try {
        for (var i = 0; i < entries.length; i++) handler(entries[i]);
      } catch (e) {
        /* jamais d'exception dans la page hôte */
      }
    };

    var observe = function (type, handler, extra) {
      try {
        var supported = w.PerformanceObserver.supportedEntryTypes;
        if (supported && supported.indexOf(type) < 0) return null;
        var po = new w.PerformanceObserver(function (list) {
          run(handler, list.getEntries());
        });
        var opts = { type: type, buffered: true };
        if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) opts[k] = extra[k];
        po.observe(opts);
        var o = { po: po, handler: handler };
        observers.push(o);
        return o;
      } catch (e) {
        return null;
      }
    };

    var flush = function (o) {
      try {
        if (o && o.po.takeRecords) run(o.handler, o.po.takeRecords());
      } catch (e) {
        /* ignoré */
      }
    };

    // FCP
    observe("paint", function (e) {
      if (!hiddenAtLoad && e.name === "first-contentful-paint") values.FCP = Math.max(e.startTime - activationStart(), 0);
    });

    // LCP : figé à la première action du visiteur.
    var lcpStopped = false;
    var lcpHandler = function (e) {
      if (!hiddenAtLoad && !lcpStopped) values.LCP = Math.max(e.startTime - activationStart(), 0);
    };
    var lcpObs = observe("largest-contentful-paint", lcpHandler);
    var stopLcp = function () {
      if (lcpStopped) return;
      flush(lcpObs);
      lcpStopped = true;
    };

    // CLS : fenêtres de session.
    var cls = { max: 0, session: 0, first: 0, last: 0 };
    var clsObs = observe("layout-shift", function (e) {
      if (e.hadRecentInput) return;
      if (cls.session && e.startTime - cls.last < 1000 && e.startTime - cls.first < 5000) {
        cls.session += e.value;
      } else {
        cls.session = e.value;
        cls.first = e.startTime;
      }
      cls.last = e.startTime;
      if (cls.session > cls.max) cls.max = cls.session;
    });

    // INP (approximation documentée en tête de fichier).
    var inpTop = [];
    var inpSeen = {};
    var inpCount = 0;
    var onEvent = function (e) {
      var id = e.interactionId || (e.entryType === "first-input" ? "first" : 0);
      if (!id) return;
      if (!inpSeen[id] && inpCount < 10000) {
        inpSeen[id] = true;
        inpCount++;
      }
      for (var i = 0; i < inpTop.length; i++) {
        if (inpTop[i].id === id) {
          if (e.duration > inpTop[i].d) inpTop[i].d = e.duration;
          inpTop.sort(function (a, b) {
            return b.d - a.d;
          });
          return;
        }
      }
      inpTop.push({ id: id, d: e.duration });
      inpTop.sort(function (a, b) {
        return b.d - a.d;
      });
      if (inpTop.length > 10) inpTop.length = 10;
    };
    observe("event", onEvent, { durationThreshold: 40 });
    observe("first-input", onEvent);

    var computeInp = function () {
      if (!inpTop.length) return;
      var n = (perf && perf.interactionCount) || inpCount;
      values.INP = inpTop[Math.min(inpTop.length - 1, Math.floor(n / 50))].d;
    };

    var computeTtfb = function () {
      var n = navEntry();
      var v = -1;
      if (n && typeof n.responseStart === "number" && n.responseStart > 0) v = n.responseStart - (n.activationStart || 0);
      else if (perf && perf.timing && perf.timing.responseStart) v = perf.timing.responseStart - perf.timing.navigationStart;
      if (v >= 0) values.TTFB = v;
    };

    var device = function () {
      try {
        var ua = nav.userAgent || "";
        if (/iPad|Tablet|PlayBook|Silk|Kindle/i.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1)) return "tablet";
        if (nav.userAgentData && nav.userAgentData.mobile) return "mobile";
        if (/Mobi|iPhone|iPod|Android.+Mobile|Windows Phone/i.test(ua)) return "mobile";
        if (/Android/i.test(ua)) return "tablet";
        if (w.matchMedia && w.matchMedia("(pointer: coarse)").matches && w.screen) {
          return Math.min(w.screen.width, w.screen.height) < 600 ? "mobile" : "tablet";
        }
      } catch (e) {
        /* repli ordinateur */
      }
      return "desktop";
    };

    // Même normalisation que le serveur (src/lib/seo/web-vitals/payload.ts).
    var pagePath = function () {
      var p = String((w.location && w.location.pathname) || "/");
      p = p.split("?")[0].split("#")[0];
      if (p.charAt(0) !== "/") p = "/" + p;
      p = p.replace(/[^\x21-\x7e]|["<>\\^`{|}]/g, function (c) {
        try {
          return encodeURIComponent(c);
        } catch (e) {
          return "";
        }
      });
      p = p.replace(/\/{2,}/g, "/");
      if (p.length > MAX_PATH) p = p.slice(0, MAX_PATH).replace(/%[0-9A-Fa-f]?$/, "");
      if (p.length > 1) p = p.replace(/\/+$/, "") || "/";
      return p;
    };

    var send = function () {
      if (sent) return;
      for (var i = 0; i < observers.length; i++) flush(observers[i]);
      computeInp();
      if (clsObs) values.CLS = cls.max;
      computeTtfb();
      var m = {};
      var count = 0;
      for (var k in BOUNDS) {
        if (!Object.prototype.hasOwnProperty.call(BOUNDS, k) || !Object.prototype.hasOwnProperty.call(values, k)) continue;
        var v = values[k];
        if (typeof v !== "number" || !isFinite(v) || v < 0 || v > BOUNDS[k]) continue;
        m[k] = k === "CLS" ? Math.round(v * 10000) / 10000 : Math.round(v);
        count++;
      }
      if (!count) return;
      sent = true;
      var body = JSON.stringify({ v: 1, p: pagePath(), d: device(), m: m });
      nav.sendBeacon(endpoint, new w.Blob([body], { type: "text/plain" }));
    };

    var safeSend = function () {
      try {
        send();
      } catch (e) {
        sent = true;
      }
    };

    var listen = function (target, type, fn) {
      try {
        target.addEventListener(type, fn, true);
      } catch (e) {
        /* ignoré */
      }
    };
    listen(d, "visibilitychange", function () {
      if (d.visibilityState === "hidden") safeSend();
    });
    listen(w, "pagehide", safeSend);
    listen(w, "keydown", function () {
      try {
        stopLcp();
      } catch (e) {
        /* ignoré */
      }
    });
    listen(w, "click", function () {
      try {
        stopLcp();
      } catch (e) {
        /* ignoré */
      }
    });
  } catch (e) {
    /* jamais d'exception dans la page hôte */
  }
})();
