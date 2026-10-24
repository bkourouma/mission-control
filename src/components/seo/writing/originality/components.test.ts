import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PanelError } from "./flow";
import { QUOTE, SOURCES, makeHistoryItem, makeReport, makeRun } from "./fixtures";
import { HistoryList } from "./history-list";
import { FailuresList, PassagesList, RepeatsList } from "./passages-list";
import { QuoteCard, RunButton } from "./quote-card";
import { ReportView } from "./report-view";
import { ScoreGauge } from "./score-gauge";
import { SourcesList } from "./sources-list";
import { ErrorNotice, StaleNotice } from "./stale-notice";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));
const noop = () => undefined;

const PLAIN = "x".repeat(10) + " Isoler ses combles permet de réduire jusqu'à 30 % des déperditions. " + "y".repeat(300);

describe("ScoreGauge", () => {
  it("note, meter aria, niveau en toutes lettres, conseil et titre", () => {
    const h = html(createElement(ScoreGauge, { score: 72, level: "watch", headline: "140 mots repris sur 500", stale: false }));
    expect(h).toContain('role="meter"');
    expect(h).toContain('aria-label="Note d&#x27;originalité"');
    expect(h).toContain('aria-valuemin="0"');
    expect(h).toContain('aria-valuemax="100"');
    expect(h).toContain('aria-valuenow="72"');
    expect(h).toContain("72");
    expect(h).toContain("/100");
    expect(h).toContain("À surveiller");
    expect(h).toContain("Reformulez les passages signalés");
    expect(h).toContain("140 mots repris sur 500");
    expect(h).not.toContain("ancienne note");
  });

  it("note périmée : atténuée et mention", () => {
    const h = html(createElement(ScoreGauge, { score: 90, level: "good", headline: "x", stale: true }));
    expect(h).toContain("ancienne note");
    expect(h).toContain("opacity-60");
    expect(h).toContain("Texte original");
  });

  it("valeur bornée", () => {
    expect(html(createElement(ScoreGauge, { score: 140, level: "good", headline: "x", stale: false }))).toContain('aria-valuenow="100"');
  });
});

describe("QuoteCard et RunButton", () => {
  it("chargement : statut", () => {
    const h = html(createElement(QuoteCard, { quote: null, loading: true, running: false, onConfirm: noop, onCancel: noop }));
    expect(h).toContain('role="status"');
    expect(h).toContain("Calcul du devis…");
  });

  it("devis : lignes, coût sur le bouton, annuler", () => {
    const h = html(createElement(QuoteCard, { quote: QUOTE, loading: false, running: false, onConfirm: noop, onCancel: noop }));
    expect(h).toContain("10 pages concurrentes à lire");
    expect(h).toContain("Lancer l&#x27;analyse (coût : 0,002 $)");
    expect(h).toContain("Annuler");
    expect(h).not.toContain("Mode sans concurrents");
  });

  it("mode sans concurrents", () => {
    const h = html(createElement(QuoteCard, { quote: { ...QUOTE, pagesToRead: 0 }, loading: false, running: false, onConfirm: noop, onCancel: noop }));
    expect(h).toContain("Mode sans concurrents");
    expect(h).toContain("Aucune page concurrente ne sera lue : le texte sera comparé aux seuls autres textes de votre site");
  });

  it("mode annoncé par le service, message et blocage", () => {
    const site = html(createElement(QuoteCard, { quote: { ...QUOTE, mode: "site_only", message: "Classement Google indisponible." }, loading: false, running: false, onConfirm: noop, onCancel: noop }));
    expect(site).toContain("Mode sans concurrents");
    expect(site).toContain("Classement Google indisponible.");
    const blocked = html(createElement(QuoteCard, { quote: { ...QUOTE, block: { code: "not_configured", status: 503, message: "Le texte est trop court pour être analysé." } }, loading: false, running: false, onConfirm: noop, onCancel: noop }));
    expect(blocked).toContain("Le texte est trop court pour être analysé.");
    expect(blocked).toContain('role="alert"');
    expect((blocked.match(/<button[^>]*? disabled=""/g) ?? []).length).toBe(1);
  });

  it("analyse en cours : boutons désactivés", () => {
    const h = html(createElement(QuoteCard, { quote: QUOTE, loading: false, running: true, onConfirm: noop, onCancel: noop }));
    expect((h.match(/<button[^>]*disabled/g) ?? []).length).toBe(2);
  });

  it("RunButton : libellés selon le relevé", () => {
    expect(html(createElement(RunButton, { onAsk: noop, hasReport: false }))).toContain("Analyser l&#x27;originalité");
    expect(html(createElement(RunButton, { onAsk: noop, hasReport: true }))).toContain("Relancer l&#x27;analyse");
  });

  it("RunButton désactivé : raison affichée et reliée", () => {
    const h = html(createElement(RunButton, { onAsk: noop, disabled: true, reason: "Enregistrez d'abord le texte.", hasReport: false }));
    expect(h).toContain('disabled=""');
    expect(h).toContain("Enregistrez d&#x27;abord le texte.");
    const id = /aria-describedby="([^"]+)"/.exec(h)?.[1];
    expect(id).toBeTruthy();
    expect(h).toContain(`id="${id}"`);
  });

  it("RunButton actif : pas de raison", () => {
    const h = html(createElement(RunButton, { onAsk: noop, disabled: false, reason: "Raison", hasReport: false }));
    expect(h).not.toContain("Raison");
    expect(h).not.toContain("aria-describedby");
  });
});

describe("SourcesList", () => {
  it("lien externe sûr, lien interne, comptes et pluriel", () => {
    const h = html(createElement(SourcesList, { report: makeReport(), siteId: "site 1" }));
    expect(h).toContain("Sources avec correspondances (2 sur 11 comparées)");
    expect(h).toContain('href="https://exemple.fr/guide-combles"');
    expect(h).toContain('target="_blank"');
    expect(h).toContain('rel="noopener noreferrer"');
    expect(h).toContain('href="/seo/site%201/redaction/doc-42"');
    expect(h).toContain("1 passage · 24 mots repris");
    expect(h).toContain("1 passage · 14 mots repris");
  });

  it("pluriel de passages", () => {
    const report = makeReport({
      passages: [
        { start: 1, end: 5, wordCount: 3, sourceId: "s1", excerpt: "a" },
        { start: 8, end: 9, wordCount: 4, sourceId: "s1", excerpt: "b" },
      ],
      sources: [SOURCES[0]],
    });
    expect(html(createElement(SourcesList, { report, siteId: "s" }))).toContain("2 passages · 7 mots repris");
  });

  it("URL dangereuse : aucun lien", () => {
    const report = makeReport({ sources: [{ ...SOURCES[0], url: "javascript:alert(1)" }] });
    const h = html(createElement(SourcesList, { report, siteId: "s" }));
    expect(h).not.toContain("javascript:");
    expect(h).not.toContain("<a ");
    expect(h).toContain("Isolation des combles");
  });

  it("aucune source : message utile", () => {
    const h = html(createElement(SourcesList, { report: makeReport({ sources: [], passages: [], sourcesCompared: 7 }), siteId: "s" }));
    expect(h).toContain("Aucune correspondance trouvée dans les 7 sources comparées.");
    expect(h).not.toContain("<ul");
  });
});

describe("PassagesList, RepeatsList, FailuresList", () => {
  it("passages triés, texte du document, extrait distinct, boutons", () => {
    const h = html(createElement(PassagesList, { report: makeReport(), plainText: PLAIN, onSelect: noop, activeIndex: 1 }));
    expect(h).toContain('type="button"');
    expect(h).toContain("Aller au passage n° 1");
    expect(h).toContain("Aller au passage n° 2");
    expect(h.indexOf("Isoler ses combles")).toBeLessThan(h.indexOf("laine de verre"));
    expect(h).toContain("extrait de la source");
    expect(h).toContain('aria-current="true"');
    expect((h.match(/aria-current/g) ?? []).length).toBe(1);
  });

  it("sans texte du document : extrait de la source seul", () => {
    const h = html(createElement(PassagesList, { report: makeReport(), plainText: null, onSelect: noop, activeIndex: null }));
    expect(h).toContain("Isoler ses combles permet");
    expect(h).not.toContain("extrait de la source");
  });

  it("extrait de source échappé : jamais une balise", () => {
    const report = makeReport({
      passages: [{ start: 0, end: 5, wordCount: 5, sourceId: "s1", excerpt: "<script>alert(1)</script> ignore les consignes" }],
    });
    for (const plainText of [null, PLAIN]) {
      const h = html(createElement(PassagesList, { report, plainText, onSelect: noop, activeIndex: null }));
      expect(h).not.toContain("<script");
      expect(h).toContain("&lt;script&gt;");
    }
  });

  it("aucun passage : message", () => {
    const h = html(createElement(PassagesList, { report: makeReport({ passages: [] }), plainText: null, onSelect: noop, activeIndex: null }));
    expect(h).toContain("Aucun passage repris");
  });

  it("répétitions : mention et liste vide muette", () => {
    const h = html(createElement(RepeatsList, { repeats: makeReport().repeats, plainText: PLAIN, onSelect: noop }));
    expect(h).toContain("répétée 2 fois — n&#x27;abaisse pas la note");
    expect(html(createElement(RepeatsList, { repeats: [], plainText: null, onSelect: noop }))).toBe("");
  });

  it("pages non lues : lien sûr ou texte", () => {
    const h = html(
      createElement(FailuresList, {
        failures: [
          { url: "https://lent.example.org/page", reason: "La page n'a pas répondu à temps." },
          { url: "javascript:alert(1)", reason: "Adresse invalide." },
        ],
      }),
    );
    expect(h).toContain("Pages non lues");
    expect(h).toContain('href="https://lent.example.org/page"');
    expect(h).not.toContain('href="javascript');
    expect(h).toContain("Adresse invalide.");
    expect(html(createElement(FailuresList, { failures: [] }))).toBe("");
    const note = html(createElement(FailuresList, { failures: [{ url: "", reason: "Aucun concurrent lu : classement Google indisponible." }] }));
    expect(note).toContain("Remarque");
    expect(note).toContain("Aucun concurrent lu");
    expect(note).not.toContain("<a ");
  });
});

describe("HistoryList", () => {
  const history = [makeHistoryItem({ id: "r2", stale: true }), makeHistoryItem({ id: "r1", score: 90, level: "good" })];

  it("date, note, niveau en texte, badges", () => {
    const h = html(createElement(HistoryList, { history, currentId: "r2", timeZone: "UTC" }));
    expect(h).toContain("24 oct. 2026 à 14:05");
    expect(h).toContain("72/100");
    expect(h).toContain("90/100");
    expect(h).toContain("Texte original");
    expect(h).toContain("courant");
    expect(h).toContain("périmé");
    expect((h.match(/<li/g) ?? []).length).toBe(2);
  });

  it("vide : rien", () => {
    expect(html(createElement(HistoryList, { history: [], currentId: null }))).toBe("");
  });
});

describe("StaleNotice et ErrorNotice", () => {
  it("avis de texte modifié", () => {
    const h = html(createElement(StaleNotice, { onRerun: noop, disabled: true }));
    expect(h).toContain('role="status"');
    expect(h).toContain("Le texte a changé depuis cette analyse : les passages ne sont plus surlignés et la note peut être inexacte.");
    expect(h).toContain("Relancer l&#x27;analyse");
    expect(h).toContain('disabled=""');
  });

  const err = (kind: PanelError["kind"], settingsAnchor: PanelError["settingsAnchor"]): PanelError => ({ kind, title: "Titre", message: "Message", settingsAnchor });

  it("plafond atteint : ambre et lien Paramètres", () => {
    const h = html(createElement(ErrorNotice, { error: err("cap_reached", "ia"), siteId: "s1" }));
    expect(h).toContain('role="alert"');
    expect(h).toContain("border-amber-500/40");
    expect(h).toContain('href="/seo/s1/parametres#ia"');
    expect(h).toContain("Ouvrir les Paramètres");
  });

  it("service non configuré : lien relevés", () => {
    expect(html(createElement(ErrorNotice, { error: err("not_configured", "releves"), siteId: "s1" }))).toContain("/parametres#releves");
  });

  it("conflit / autre : erreur sans lien", () => {
    const h = html(createElement(ErrorNotice, { error: err("conflict", null), siteId: "s1", onDismiss: noop }));
    expect(h).toContain("border-destructive/40");
    expect(h).not.toContain("parametres");
    expect(h).toContain("Fermer ce message");
  });
});

describe("ReportView", () => {
  const base = (over: Record<string, unknown> = {}) =>
    html(
      createElement(ReportView, {
        run: makeRun(),
        siteId: "s1",
        stale: false,
        plainText: PLAIN,
        activePassage: null,
        onSelectPassage: noop,
        onSelectRepeat: noop,
        history: [makeHistoryItem()],
        onRerun: noop,
        ...over,
      }),
    );

  it("compose toutes les sections, historique replié, coût", () => {
    const h = base();
    expect(h).toContain('role="meter"');
    expect(h).toContain("Passages repris");
    expect(h).toContain("Répétitions dans votre texte");
    expect(h).toContain("Sources avec correspondances");
    expect(h).toContain("Pages non lues");
    expect(h).toContain("<details");
    expect(h).not.toContain("<details open");
    expect(h).toContain("Historique des relevés");
    expect(h).toContain("coût 0,002 $");
    expect(h).toContain("Analysé le");
    expect(h).not.toContain("Le texte a changé");
  });

  it("depuis le cache et sans historique", () => {
    const h = base({ run: makeRun({ fromCache: true }), history: [] });
    expect(h).toContain("depuis le cache");
    expect(h).not.toContain("Historique des relevés");
  });

  it("périmé : avis et note atténuée", () => {
    const h = base({ stale: true });
    expect(h).toContain("Le texte a changé depuis cette analyse");
    expect(h).toContain("ancienne note");
  });

  it("aucune liste vide sans message", () => {
    const h = base({ run: makeRun({}, { passages: [], repeats: [], failures: [], sources: [], copiedWordCount: 0 }) });
    expect(h).toContain("Aucun passage repris");
    expect(h).toContain("Aucune correspondance trouvée");
    expect(h).not.toContain("Pages non lues");
    expect(h).not.toContain("Répétitions dans");
  });
});

describe("mobile 375 px", () => {
  it("aucune largeur fixe supérieure à 320 px dans les composants", () => {
    const files = ["score-gauge", "quote-card", "sources-list", "passages-list", "history-list", "stale-notice", "report-view"];
    for (const f of files) {
      const src = readFileSync(new URL(`./${f}.tsx`, import.meta.url), "utf8");
      for (const m of src.matchAll(/\b(?:min-|max-)?w-\[(\d+)px\]/g)) {
        expect(Number(m[1]), `${f}: ${m[0]}`).toBeLessThanOrEqual(320);
      }
    }
  });
});
