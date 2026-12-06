import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import {
  ARTICLE_INCOMPLETE_STATUS,
  canStartGeneration,
  cleanGeneratedHtml,
  confirmView,
  costChangedGenerationQuote,
  costChangedMessage,
  createProgressEmitter,
  describeGenerationError,
  finishLabel,
  isShortArticle,
  SHORT_ARTICLE_RATIO,
  formatMaxUsd,
  generateButtonLabel,
  generationCostChangedMessage,
  generationDisabledReason,
  isCostChangedError,
  parseGenerationQuote,
  progressLabel,
  replaceWarning,
  watchCostChanged,
  type GenerationQuote,
} from "./generation-logic";
import { GenerationConfirm, GenerationState } from "./generation-panel";

const norm = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");

describe("activation", () => {
  it("brief prêt et pas en cours", () => {
    expect(canStartGeneration({ briefReady: true, running: false })).toBe(true);
    expect(canStartGeneration({ briefReady: false, running: false })).toBe(false);
    expect(canStartGeneration({ briefReady: true, running: true })).toBe(false);
  });
  it("explication quand le brief n'est pas prêt", () => {
    expect(generationDisabledReason({ briefReady: false })).toBe("Validez d'abord le brief");
    expect(generationDisabledReason({ briefReady: true })).toBeNull();
  });
});

describe("textes", () => {
  it("libellé du bouton", () => {
    expect(generateButtonLabel(false)).toBe("Générer l'article");
    expect(generateButtonLabel(true)).toBe("Régénérer l'article");
  });
  it("avertissement avant remplacement", () => {
    expect(replaceWarning().message).toContain("Une version de votre texte actuel est conservée dans l'historique");
  });
  it("état de progression", () => {
    expect(progressLabel("")).toBe("Rédaction en cours…");
    expect(progressLabel("<p>un deux trois</p>")).toBe("Rédaction en cours… 3 mots");
    expect(progressLabel("<p>un</p>")).toBe("Rédaction en cours… 1 mot");
    expect(finishLabel("done", "<p>un deux</p>")).toBe("Article généré : 2 mots.");
    expect(finishLabel("stopped", "<p>un deux</p>")).toBe("Génération arrêtée : 2 mots conservés.");
  });
});

describe("finishLabel : jamais de succès pour un texte vide", () => {
  it("cas normal", () => expect(finishLabel("done", "<h2>Titre</h2><p>un deux trois</p>")).toBe("Article généré : 4 mots."));
  it("cas vide : échec lisible, pas « Article généré : 0 mot »", () => {
    for (const html of ["", "<p> </p>", "<h2></h2>"]) {
      const label = finishLabel("done", html);
      expect(label).not.toContain("Article généré");
      expect(label).not.toContain("0 mot");
      expect(label).toBe("Échec de la génération : aucun texte reçu. Relancez la génération.");
    }
  });
  it("cas tronqué : article incomplet, limite de longueur", () => {
    expect(norm(finishLabel("truncated", `<p>${"mot ".repeat(1234)}</p>`))).toBe("Article incomplet : 1 234 mots reçus, la limite de longueur a été atteinte avant la fin.");
  });
  it("arrêt avant le premier mot", () => {
    expect(finishLabel("stopped", "")).toBe("Génération arrêtée avant le premier mot : rien n'a été conservé.");
  });
});

describe("finishLabel : article nettement sous la longueur visée", () => {
  const article = (n: number) => `<p>${"mot ".repeat(n)}</p>`;
  it("seuil à 85 %", () => expect(SHORT_ARTICLE_RATIO).toBe(0.85));
  it("sous le seuil : succès avec une note, boutons réels de l'assistant cités", () => {
    const label = norm(finishLabel("done", article(1642), 2100));
    expect(label).toBe("Article généré : 1 642 mots, sous la longueur visée (2 100 mots). Sélectionnez un passage et utilisez « Développer la sélection », ou « Rédiger la suite », pour le compléter.");
  });
  it("au seuil exact (85 % de 2 000 = 1 700) et au-dessus : message inchangé", () => {
    expect(norm(finishLabel("done", article(1700), 2000))).toBe("Article généré : 1 700 mots.");
    expect(norm(finishLabel("done", article(2100), 2000))).toBe("Article généré : 2 100 mots.");
    expect(norm(finishLabel("done", article(1699), 2000))).toContain("sous la longueur visée");
  });
  it("sans cible valide : aucun avertissement", () => {
    for (const target of [undefined, null, 0, -5, Number.NaN]) expect(norm(finishLabel("done", article(10), target))).toBe("Article généré : 10 mots.");
    expect(isShortArticle(10, undefined)).toBe(false);
  });
  it("arrêt, troncature et texte vide gardent leurs messages", () => {
    expect(norm(finishLabel("stopped", article(10), 2100))).toBe("Génération arrêtée : 10 mots conservés.");
    expect(norm(finishLabel("truncated", article(10), 2100))).toBe("Article incomplet : 10 mots reçus, la limite de longueur a été atteinte avant la fin.");
    expect(finishLabel("done", "", 2100)).toBe("Échec de la génération : aucun texte reçu. Relancez la génération.");
  });
  it("le panneau affiche la note", () => {
    const h = norm(renderToStaticMarkup(createElement(GenerationState, { phase: "done", html: article(1642), error: null, siteId: "s", targetWords: 2100, canRegenerate: true, onRegenerate: () => undefined })));
    expect(h).toContain("sous la longueur visée (2 100 mots)");
  });
});

describe("describeGenerationError", () => {
  it("statut 413 du flux : article incomplet, message du serveur repris", () => {
    const view = describeGenerationError(new ApiError(ARTICLE_INCOMPLETE_STATUS, "L'article est incomplet : …"));
    expect(view).toEqual({ kind: "incomplete", title: "Article incomplet", message: "L'article est incomplet : …" });
    expect(describeGenerationError(new ApiError(413, "  "))?.message).toContain("limite de longueur");
  });
  it("autres erreurs : encart ordinaire (nul)", () => {
    expect(describeGenerationError(new ApiError(502, "L'IA n'a produit aucun texte"))).toBeNull();
    expect(describeGenerationError(new ApiError(402, "Plafond"))).toBeNull();
    expect(describeGenerationError(new Error("x"))).toBeNull();
  });
});

describe("devis", () => {
  const quote = (over: Partial<GenerationQuote> = {}): GenerationQuote => ({ maxCostUsd: 0.0186, firstAttemptMaxCostUsd: 0.0093, remainingUsd: 29.5, blocked: null, ...over });

  it("lecture de la réponse { quote }", () => {
    expect(parseGenerationQuote({ quote: { maxCostUsd: 0.02, firstAttemptMaxCostUsd: 0.01, remainingUsd: 3, blocked: null, model: "m" } })).toEqual({
      maxCostUsd: 0.02,
      firstAttemptMaxCostUsd: 0.01,
      remainingUsd: 3,
      blocked: null,
    });
    expect(parseGenerationQuote({ quote: { maxCostUsd: 0.02, blocked: "  Refus.  " } })).toEqual({ maxCostUsd: 0.02, firstAttemptMaxCostUsd: 0.02, remainingUsd: null, blocked: "Refus." });
    for (const bad of [null, {}, { quote: null }, { quote: { maxCostUsd: -1 } }, { quote: { maxCostUsd: "0,02" } }]) expect(parseGenerationQuote(bad)).toBeNull();
  });

  it("« au plus » arrondi au centime supérieur, jamais en dessous de l'estimation", () => {
    expect(norm(formatMaxUsd(0.0186))).toBe("0,02 $");
    expect(norm(formatMaxUsd(0.011))).toBe("0,02 $");
    expect(norm(formatMaxUsd(0.0004))).toBe("0,01 $");
    expect(norm(formatMaxUsd(0.05))).toBe("0,05 $");
    expect(norm(formatMaxUsd(0))).toBe("0,00 $");
  });

  it("devis prêt : coût au plus, reste du plafond, bouton « Confirmer et lancer (X au plus) »", () => {
    const v = confirmView({ hasContent: false, quote: { status: "ready", quote: quote() } });
    expect(v.title).toBe("Générer l'article ?");
    expect(norm(v.costLine)).toContain("Coût estimé : au plus 0,02 $");
    expect(norm(v.costLine)).toContain("0,01 $ au plus pour le premier appel");
    expect(norm(v.remainingLine ?? "")).toBe("Reste du plafond : 29,50 $ ce mois-ci.");
    expect(norm(v.confirmLabel)).toBe("Confirmer et lancer (0,02 $ au plus)");
    expect(v.confirmDisabled).toBe(false);
    expect(v.blockedMessage).toBeNull();
  });

  it("texte existant : avertissement de remplacement et devis", () => {
    const v = confirmView({ hasContent: true, quote: { status: "ready", quote: quote({ maxCostUsd: 0.01, firstAttemptMaxCostUsd: 0.01 }) } });
    expect(v.title).toBe("Remplacer le texte actuel ?");
    expect(v.message).toContain("conservée dans l'historique");
    expect(norm(v.costLine)).toBe("Coût estimé : au plus 0,01 $.");
    expect(norm(v.confirmLabel)).toBe("Remplacer et générer (0,01 $ au plus)");
  });

  it("plafond insuffisant : refus affiché, bouton désactivé", () => {
    const v = confirmView({ hasContent: false, quote: { status: "ready", quote: quote({ blocked: "Le plafond mensuel d'IA ne permet pas cette génération." }) } });
    expect(v.blockedMessage).toContain("plafond mensuel");
    expect(v.confirmDisabled).toBe(true);
  });

  it("calcul en cours : bouton désactivé ; devis indisponible : lancement possible, plafond toujours contrôlé ; démonstration", () => {
    const loading = confirmView({ hasContent: false, quote: { status: "loading" } });
    expect(loading.confirmDisabled).toBe(true);
    expect(loading.costLine).toBe("Calcul du coût estimé…");
    const unavailable = confirmView({ hasContent: false, quote: { status: "unavailable", message: "réseau coupé" } });
    expect(unavailable.confirmDisabled).toBe(false);
    expect(unavailable.costLine).toContain("Coût estimé indisponible (réseau coupé)");
    expect(unavailable.costLine).toContain("plafond mensuel reste contrôlé");
    expect(unavailable.confirmLabel).toBe("Confirmer et lancer");
    const demo = confirmView({ hasContent: false, quote: { status: "demo" } });
    expect(demo.costLine).toBe("Démonstration : aucun appel payant.");
    expect(demo.confirmDisabled).toBe(false);
  });
});

describe("devis dépassé au lancement (409 cost_changed)", () => {
  const fresh = { maxCostUsd: 0.06, firstAttemptMaxCostUsd: 0.03, remainingUsd: 10, blocked: null, model: "m" };
  const costChanged = (body?: Record<string, unknown>) => new ApiError(409, "Le coût estimé a changé : …", "cost_changed", body);

  it("reconnaissance : 409 avec le code cost_changed seulement", () => {
    expect(isCostChangedError(costChanged())).toBe(true);
    expect(isCostChangedError(new ApiError(409, "Une génération est déjà en cours pour ce document."))).toBe(false);
    expect(isCostChangedError(new ApiError(402, "x", "cost_changed"))).toBe(false);
    expect(isCostChangedError(new Error("x"))).toBe(false);
  });

  it("devis à jour joint à la réponse ; absent ou illisible : nul (il sera relu)", () => {
    expect(costChangedGenerationQuote(costChanged({ error: "x", code: "cost_changed", quote: fresh }))).toEqual({ maxCostUsd: 0.06, firstAttemptMaxCostUsd: 0.03, remainingUsd: 10, blocked: null });
    expect(costChangedGenerationQuote(costChanged())).toBeNull();
    expect(costChangedGenerationQuote(costChanged({ quote: { maxCostUsd: "x" } }))).toBeNull();
    expect(costChangedGenerationQuote(new ApiError(502, "x"))).toBeNull();
  });

  it("message « Le coût estimé a changé : … » avec les montants du premier appel", () => {
    expect(norm(generationCostChangedMessage({ maxCostUsd: 0.06, firstAttemptMaxCostUsd: 0.03, remainingUsd: 10, blocked: null }, 0.0093))).toBe(
      "Le coût estimé a changé : 0,03 $ au plus au lieu de 0,01 $. Rien n'a été lancé ni facturé : relisez le devis puis confirmez à nouveau.",
    );
    expect(generationCostChangedMessage(null, 0.01)).toBe("Le coût estimé a changé depuis le devis. Rien n'a été lancé ni facturé : relisez le devis puis confirmez à nouveau.");
    expect(costChangedMessage("0,02 $", "0,02 $")).toMatch(/^Le coût estimé a changé : 0,02 \$ au plus, légèrement au-dessus du montant confirmé\./);
  });

  it("le flux enveloppé signale le 409 puis se termine en erreur ; un flux normal passe tel quel", async () => {
    const onCostChanged = vi.fn();
    const error = costChanged({ quote: fresh });
    const failing = (async function* () {
      throw error;
    })();
    await expect(
      (async () => {
        for await (const chunk of watchCostChanged(failing, onCostChanged)) void chunk;
      })(),
    ).rejects.toBe(error);
    expect(onCostChanged).toHaveBeenCalledWith(error);

    const other = vi.fn();
    const chunks: string[] = [];
    for await (const chunk of watchCostChanged((async function* () { yield "<p>a</p>"; yield "<p>b</p>"; })(), other)) chunks.push(chunk);
    expect(chunks).toEqual(["<p>a</p>", "<p>b</p>"]);
    expect(other).not.toHaveBeenCalled();
  });

  it("devis rechargé : le message s'affiche dans la confirmation, qui reste possible", () => {
    const v = confirmView({ hasContent: false, quote: { status: "ready", quote: { maxCostUsd: 0.06, firstAttemptMaxCostUsd: 0.03, remainingUsd: 10, blocked: null }, notice: "Le coût estimé a changé : 0,03 $ au plus au lieu de 0,01 $." } });
    expect(v.noticeMessage).toBe("Le coût estimé a changé : 0,03 $ au plus au lieu de 0,01 $.");
    expect(v.confirmDisabled).toBe(false);
    expect(confirmView({ hasContent: false, quote: { status: "ready", quote: { maxCostUsd: 0.06, firstAttemptMaxCostUsd: 0.03, remainingUsd: 10, blocked: null } } }).noticeMessage).toBeNull();
  });
});

describe("cleanGeneratedHtml", () => {
  it("laisse un HTML propre intact", () => expect(cleanGeneratedHtml("<h2>T</h2><p>a</p>")).toBe("<h2>T</h2><p>a</p>"));
  it("retire un bloc ```html complet", () => {
    expect(cleanGeneratedHtml("```html\n<p>a</p>\n```")).toBe("<p>a</p>");
    expect(cleanGeneratedHtml("\n```\n<p>a</p>\n```\n")).toBe("<p>a</p>");
  });
  it("gère un flux à moitié reçu", () => {
    expect(cleanGeneratedHtml("`")).toBe("");
    expect(cleanGeneratedHtml("```ht")).toBe("");
    expect(cleanGeneratedHtml("```html\n<p>a")).toBe("<p>a");
    expect(cleanGeneratedHtml("```html\n<p>a</p>\n``")).toBe("<p>a</p>");
  });
  it("chaîne vide", () => expect(cleanGeneratedHtml("")).toBe(""));
});

describe("createProgressEmitter", () => {
  it("limite la cadence et garde le dernier texte pour flush", () => {
    let t = 0;
    const seen: string[] = [];
    const e = createProgressEmitter((h) => seen.push(h), 250, () => t);
    e.push("a");
    t = 100;
    e.push("ab");
    t = 200;
    e.push("abc");
    expect(seen).toEqual(["a"]);
    t = 300;
    e.push("abcd");
    expect(seen).toEqual(["a", "abcd"]);
    t = 310;
    e.push("abcde");
    e.flush();
    expect(seen).toEqual(["a", "abcd", "abcde"]);
    e.flush();
    expect(seen).toHaveLength(3);
  });
});

/** Panneau : rendu statique des états (l'environnement de test n'a pas de DOM). */
describe("panneau : confirmation avec devis et états de fin", () => {
  const noop = () => undefined;
  const render = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el)).replace(/&#x27;/g, "'");
  const state = (phase: "done" | "stopped" | "error" | "streaming", html: string, error: unknown = null) =>
    render(createElement(GenerationState, { phase, html, error, siteId: "site-1", canRegenerate: true, onRegenerate: noop }));

  it("le devis s'affiche avant le lancement : coût « au plus », bouton de confirmation chiffré", () => {
    const view = confirmView({ hasContent: false, quote: { status: "ready", quote: { maxCostUsd: 0.0186, firstAttemptMaxCostUsd: 0.0093, remainingUsd: 12, blocked: null } } });
    const h = render(createElement(GenerationConfirm, { view, onCancel: noop, onConfirm: noop }));
    expect(h).toContain('role="alertdialog"');
    expect(h).toContain("Coût estimé : au plus 0,02 $");
    expect(h).toContain("Reste du plafond : 12,00 $ ce mois-ci.");
    expect(h).toContain("Confirmer et lancer (0,02 $ au plus)");
    expect(h).toContain("Annuler");
  });

  it("devis en cours de calcul : bouton désactivé ; plafond insuffisant : refus annoncé et bouton désactivé", () => {
    const loading = render(createElement(GenerationConfirm, { view: confirmView({ hasContent: true, quote: { status: "loading" } }), onCancel: noop, onConfirm: noop }));
    expect(loading).toContain("Calcul du coût estimé…");
    expect(loading).toMatch(/<button[^>]*disabled=""[^>]*>Calcul du coût…<\/button>/);
    const blocked = render(
      createElement(GenerationConfirm, {
        view: confirmView({ hasContent: false, quote: { status: "ready", quote: { maxCostUsd: 0.5, firstAttemptMaxCostUsd: 0.25, remainingUsd: 0.1, blocked: "Le plafond mensuel d'IA ne permet pas cette génération." } } }),
        onCancel: noop,
        onConfirm: noop,
      }),
    );
    expect(blocked).toContain('role="alert"');
    expect(blocked).toContain("ne permet pas cette génération");
    expect(blocked).toMatch(/<button[^>]*disabled=""[^>]*>Confirmer et lancer \(0,50 \$ au plus\)<\/button>/);
  });

  it("cas normal : « Article généré : N mots. », aucune alerte", () => {
    const h = state("done", "<p>Un texte complet ici.</p>");
    expect(h).toContain("Article généré : 4 mots.");
    expect(h).not.toContain('role="alert"');
  });

  it("cas vide : échec annoncé, jamais « Article généré : 0 mot »", () => {
    const h = state("done", "");
    expect(h).not.toContain("Article généré");
    expect(h).toContain("Échec de la génération : aucun texte reçu.");
    expect(h).toContain('role="alert"');
    expect(h).toContain("votre texte précédent est conservé");
  });

  it("cas vide signalé par le serveur (error 502) : encart d'erreur avec son message, pas de succès", () => {
    const h = state("error", "", new ApiError(502, "L'IA n'a produit aucun texte : elle a épuisé sa limite de longueur."));
    expect(h).toContain("L'IA n'a produit aucun texte");
    expect(h).not.toContain("Article généré");
    expect(h).not.toContain("Le texte déjà produit est conservé");
  });

  it("cas tronqué (error 413) : « Article incomplet », message du serveur, proposition de régénérer", () => {
    const message = "L'article est incomplet : l'IA a atteint sa limite de longueur avant la fin. Pour le terminer, sélectionnez le dernier paragraphe puis « Rédiger la suite », ou régénérez l'article.";
    const h = state("error", "<p>Début du texte reçu</p>", new ApiError(ARTICLE_INCOMPLETE_STATUS, message));
    expect(h).toContain("Article incomplet : 4 mots reçus, la limite de longueur a été atteinte avant la fin.");
    expect(h).toContain(">Article incomplet</p>");
    expect(h).toContain("Rédiger la suite");
    expect(h).toContain("Régénérer l'article");
    expect(h).not.toContain("Action impossible");
  });

  it("devis dépassé (409 cost_changed) : pas d'encart d'erreur, la confirmation le remplace ; elle affiche le message", () => {
    const h = state("error", "", new ApiError(409, "Le coût estimé a changé : …", "cost_changed"));
    expect(h).not.toContain("Action impossible");
    expect(h).not.toContain('role="alert"');
    const notice = "Le coût estimé a changé : 0,03 $ au plus au lieu de 0,01 $. Rien n'a été lancé ni facturé : relisez le devis puis confirmez à nouveau.";
    const view = confirmView({ hasContent: false, quote: { status: "ready", quote: { maxCostUsd: 0.06, firstAttemptMaxCostUsd: 0.03, remainingUsd: 10, blocked: null }, notice } });
    const confirm = render(createElement(GenerationConfirm, { view, onCancel: noop, onConfirm: noop }));
    expect(confirm).toContain(notice);
    expect(confirm).toContain("Confirmer et lancer (0,06 $ au plus)");
  });

  it("autre erreur avec texte : encart ordinaire et texte conservé", () => {
    const h = state("error", "<p>Premier paragraphe</p>", new ApiError(502, "Le service d'IA a rencontré une erreur."));
    expect(h).toContain("Action impossible");
    expect(h).toContain("Le texte déjà produit est conservé");
  });
});
