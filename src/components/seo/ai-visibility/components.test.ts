import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { VisibilityResultDetailDto } from "@/lib/seo/ai-visibility/api-types";
import { AnswerDetail, ANSWER_WARNING } from "./answer-detail";
import { createDemoVisibilityApi, DEMO_SITE_DOMAIN, demoActiveRun, demoOverview, demoResultDetail } from "./demo";
import { ExportButton } from "./export-button";
import { HistoryChart } from "./history-chart";
import { MatrixTable } from "./matrix-table";
import { BrandInsights } from "./brand-insights";
import { CitedDomains } from "./cited-domains";
import { PromptSuggestions } from "./prompt-suggestions";
import { PromptsPanel } from "./prompts-panel";
import { RunPanel } from "./run-panel";
import { ScoreCards } from "./score-cards";
import { ShareOfVoice } from "./share-of-voice";
import { VisibilityScreen } from "./visibility-screen";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/[  ]/g, " ");
const api = createDemoVisibilityApi();
const o = demoOverview();

describe("VisibilityScreen", () => {
  it("avec un aperçu initial : toutes les sections, sans chargement", () => {
    const h = html(createElement(VisibilityScreen, { siteId: "s", initialOverview: o, api }));
    for (const text of ["Visibilité IA", "Relevé de visibilité", "Score global", "Évolution du score", "Réponses par question et par modèle", "Part de voix", "Questions", "Exporter en CSV", "peuvent être inexactes"]) {
      expect(h).toContain(text);
    }
    // L'écran principal n'est pas en chargement ; seuls les panneaux autonomes (planification, AI Overviews, visites IA),
    // qui chargent leurs propres données, s'annoncent en chargement.
    expect(h).not.toContain("Chargement de la visibilité IA");
    expect(h.match(/aria-busy="true"/g)?.length ?? 0).toBeLessThanOrEqual(3);
  });

  it("sans aperçu : état de chargement accessible", () => {
    const h = html(createElement(VisibilityScreen, { siteId: "s", api }));
    expect(h).toContain("Chargement de la visibilité IA");
    expect(h).toContain('aria-busy="true"');
  });

  it("aucun relevé : message d'accueil, pas de scores, export désactivé", () => {
    const h = html(createElement(VisibilityScreen, { siteId: "s", api, initialOverview: demoOverview({ run: null, previousRun: null, overall: { total: 0, cited: 0, percent: null } }) }));
    expect(h).toContain("Aucun relevé pour le moment");
    expect(h).not.toContain("Score global");
    expect(h).toContain('aria-disabled="true"');
  });
});

describe("ScoreCards", () => {
  it("score global en phrase, un score par modèle, tendance en texte", () => {
    const h = html(createElement(ScoreCards, o));
    expect(h).toContain("des réponses citent votre site");
    for (const m of o.models) expect(h).toContain(m.label);
    expect(h).toContain("vs relevé du");
    expect(h).toContain("en hausse de");
    expect(h).toContain(`${o.overall.percent} %`);
  });
  it("sans relevé précédent : pas de variation", () => {
    const h = html(createElement(ScoreCards, { ...o, previousRun: null, trend: { delta: null, direction: null } }));
    expect(h).not.toContain("vs relevé du");
  });
});

describe("HistoryChart", () => {
  it("5 points : graphique", () => {
    expect(html(createElement(HistoryChart, { history: o.history }))).toContain("<svg");
  });
  it("le pas est « par relevé », jamais « par jour »", () => {
    const h = html(createElement(HistoryChart, { history: o.history }));
    expect(h).toContain("par relevé");
    expect(h).not.toContain("par jour");
  });
  it("un seul point : message à la place", () => {
    expect(html(createElement(HistoryChart, { history: o.history.slice(0, 1) }))).toContain("au moins deux relevés");
  });
});

describe("HistoryChart : rupture de méthode des invites", () => {
  const point = (date: string) => ({ runId: date, date: `${date}T10:00:00.000Z`, percent: 50 });
  const render = (...dates: string[]) => html(createElement(HistoryChart, { history: dates.map(point) }));
  it("relevés de part et d'autre : mention et repère sur la courbe", () => {
    const h = render("2026-12-20", "2026-12-31", "2027-01-07");
    expect(h.split("Méthode modifiée le 31/12/2026").length - 1).toBeGreaterThanOrEqual(2);
    expect(h).toContain("stroke-dasharray");
  });
  it("seulement des relevés récents : ni mention ni repère", () => {
    expect(render("2027-01-07", "2027-01-14")).not.toContain("Méthode modifiée");
  });
});

describe("MatrixTable", () => {
  const h = html(createElement(MatrixTable, { rows: o.matrix, models: o.models, onOpen: () => undefined }));
  it("tableau dans un conteneur défilant, avec légende et en-têtes de lignes", () => {
    expect(h).toContain("overflow-x-auto");
    expect(h).toContain("<caption");
    expect(h).toContain('scope="row"');
    expect(h).toContain('scope="col"');
  });
  it("cellules : texte et non couleur seule, bouton pour celles qui ont un détail", () => {
    for (const text of ["Cité · source", "Cité · texte", "Cité · sources + texte", "Non cité", "Échec", "En attente"]) expect(h).toContain(text);
    expect(h).toContain("Voir le détail de la réponse");
    expect(h).toContain("Désactivée");
  });
  it("aucune ligne : message", () => {
    expect(html(createElement(MatrixTable, { rows: [], models: o.models, onOpen: () => undefined }))).toContain("Aucune question pour le moment");
  });
});

describe("AnswerDetail", () => {
  const detail = demoResultDetail(o.matrix[0]!.cells[0]!.resultId as string) as VisibilityResultDetailDto;

  it("invite, modèle, où le site est cité, avertissement, sources et concurrents", () => {
    const h = html(createElement(AnswerDetail, { detail, models: o.models, siteDomain: DEMO_SITE_DOMAIN }));
    expect(h).toContain(detail.result.promptText);
    expect(h).toContain("Cité dans les sources");
    expect(h).toContain(`(source n° ${detail.result.sourceRank})`);
    expect(h).toContain(ANSWER_WARNING.replaceAll("'", "&#x27;"));
    expect(h).toContain("Sources citées");
    expect(h).toContain("Concurrents cités");
    expect(h).toContain("Votre site");
    expect(h).toContain('rel="noopener noreferrer nofollow"');
    expect(h).toContain('target="_blank"');
  });

  it("réponse d'un modèle : toujours du texte, jamais du HTML ; liens non http(s) sans lien", () => {
    const evil: VisibilityResultDetailDto = {
      runDate: "2026-10-20T08:00:00.000Z",
      result: {
        ...detail.result,
        excerpt: '<img src=x onerror="alert(1)"> **gras** <script>alert(2)</script>',
        sources: [
          { url: "javascript:alert(3)", host: "evil.test", title: "<b>Piège</b>", rank: 1 },
          { url: "https://ok.example.com/a", host: "ok.example.com", title: "Page sûre", rank: 2 },
        ],
      },
    };
    const h = html(createElement(AnswerDetail, { detail: evil, models: o.models, siteDomain: DEMO_SITE_DOMAIN }));
    expect(h).not.toContain("<img");
    expect(h).not.toContain("<script");
    expect(h).not.toContain("<b>");
    expect(h).toContain("&lt;img src=x");
    expect(h).toContain("**gras**");
    expect(h).not.toContain('href="javascript:');
    expect(h.match(/<a /g)).toHaveLength(1);
    expect(h).toContain('href="https://ok.example.com/a"');
    expect(h).toContain("line-clamp-5");
  });

  it("réponse en échec : message d'erreur, pas d'extrait", () => {
    const failedCell = o.matrix.flatMap((r) => r.cells).find((c) => c.state === "failed")!;
    const h = html(createElement(AnswerDetail, { detail: demoResultDetail(failedCell.resultId as string)!, models: o.models, siteDomain: DEMO_SITE_DOMAIN }));
    expect(h).toContain("Échec");
    expect(h).toContain('role="alert"');
    expect(h).not.toContain("Sources citées");
  });
});

describe("ShareOfVoice", () => {
  it("barres avec valeur en texte et site repéré par une étiquette", () => {
    const h = html(createElement(ShareOfVoice, { rows: o.shareOfVoice }));
    expect(h).toContain("Votre site");
    for (const r of o.shareOfVoice) expect(h).toContain(r.domain);
    expect(h).toMatch(/\d+,\d %/);
  });
  it("sans concurrent : message", () => {
    expect(html(createElement(ShareOfVoice, { rows: o.shareOfVoice.slice(0, 1) }))).toContain("Aucun concurrent suivi");
  });
});

describe("PromptsPanel", () => {
  const props = { maxPrompts: 50, api, onChange: () => undefined };
  it("compteur n/50, invite désactivée signalée, boutons nommés", () => {
    const h = html(createElement(PromptsPanel, { ...props, prompts: o.prompts }));
    expect(h).toContain("8/50");
    expect(h).toContain("Désactivée");
    expect(h).toContain("Importer depuis les mots-clés suivis");
    expect(h).toContain("Supprimer la question");
    expect(h).toMatch(/<label[^>]*for="[^"]+-new"/);
  });
  it("limite atteinte : ajout et import désactivés avec explication", () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ ...o.prompts[0]!, id: `x${i}` }));
    const h = html(createElement(PromptsPanel, { ...props, prompts: many }));
    expect(h).toContain("50/50");
    expect(h).toContain("Limite atteinte");
    expect((h.match(/disabled=""/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
  it("site archivé : lecture seule", () => {
    const h = html(createElement(PromptsPanel, { ...props, prompts: o.prompts, archived: true }));
    expect(h).toContain("archivé");
    expect(h).not.toContain("Ajouter une question");
  });
});

describe("RunPanel", () => {
  const props = { api };
  it("au repos : bouton « Lancer un relevé » actif", () => {
    const h = html(createElement(RunPanel, { ...props, overview: o, onRunFinished: () => undefined }));
    expect(h).toContain("Lancer un relevé");
    expect(h).not.toMatch(/<button[^>]*disabled=""[^>]*>[^]*?Lancer un relevé/);
    expect(h).toContain("avant tout lancement");
  });
  it("IA non configurée : bouton désactivé et raison affichée", () => {
    const h = html(createElement(RunPanel, { ...props, overview: { ...o, ai: { configured: false, message: "Clé absente." } }, onRunFinished: () => undefined }));
    expect(h).toContain("Clé absente.");
    expect(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Lancer un relevé/s.test(h)).toBe(true);
  });
  it("relevé en cours : barre de progression accessible « 7 réponses sur 12 »", () => {
    const h = html(createElement(RunPanel, { ...props, overview: { ...o, activeRun: demoActiveRun("RUNNING") }, onRunFinished: () => undefined }));
    expect(h).toContain('role="progressbar"');
    expect(h).toContain('aria-valuenow="58"');
    expect(h).toContain("7 réponses sur 12");
    expect(h).not.toContain("Lancer un relevé");
  });
  it("relevé interrompu : message et bouton « Reprendre le relevé »", () => {
    const h = html(createElement(RunPanel, { ...props, overview: { ...o, activeRun: demoActiveRun("STOPPED") }, onRunFinished: () => undefined }));
    expect(h).toContain("Reprendre le relevé");
    expect(h).toContain("interrompu");
    expect(h).toContain("plafond d&#x27;IA est atteint");
  });
});

describe("relevé annulable, partiel et devis de reprise", () => {
  const props = { api, onRunFinished: () => undefined };
  it("bouton « Annuler le relevé » seulement si le relevé est annulable", () => {
    const yes = html(createElement(RunPanel, { ...props, overview: { ...o, activeRun: demoActiveRun("RUNNING") } }));
    expect(yes).toContain("Annuler le relevé");
    const no = html(createElement(RunPanel, { ...props, overview: { ...o, activeRun: { ...demoActiveRun("RUNNING"), cancellable: false } } }));
    expect(no).not.toContain("Annuler le relevé");
  });
  it("reprise : « Réponses manquantes : 5 · coût estimé au plus … » ; absent sans estimation", () => {
    const h = html(createElement(RunPanel, { ...props, overview: { ...o, activeRun: demoActiveRun("STOPPED") } }));
    expect(h).toContain("Réponses manquantes : 5 · coût estimé au plus 0,14");
    const none = html(createElement(RunPanel, { ...props, overview: { ...o, activeRun: { ...demoActiveRun("STOPPED"), resumeEstimateUsd: null } } }));
    expect(none).not.toContain("Réponses manquantes");
  });
  it("relevé affiché non terminé : pastille, phrase, aucune tendance", () => {
    const partial = { ...o.run!, state: "STOPPED" as const };
    const h = html(createElement(ScoreCards, { ...o, run: partial, previousRun: null, trend: { delta: null, direction: null } }));
    expect(h).toContain("Relevé partiel");
    expect(h).toContain("Reprenez le relevé pour le compléter");
    expect(h).toContain("(relevé partiel)");
    expect(h).not.toContain("vs relevé du");
    // même avec une tendance fournie par erreur, rien n'est affiché
    expect(html(createElement(ScoreCards, { ...o, run: partial }))).not.toContain("vs relevé du");
  });
  it("relevé terminé : pas de pastille", () => {
    expect(html(createElement(ScoreCards, o))).not.toContain("Relevé partiel");
  });
});

describe("ExportButton", () => {
  it("lien de téléchargement", () => {
    const h = html(createElement(ExportButton, { href: "/api/seo/s/visibilite-ia/export?releve=r1" }));
    expect(h).toContain('href="/api/seo/s/visibilite-ia/export?releve=r1"');
    expect(h).toContain("download");
    expect(h).toContain("Exporter en CSV");
  });
});

describe("rang de la marque et tonalité estimée", () => {
  it("matrice : rang et tonalité écrits en toutes lettres, jamais la couleur seule", () => {
    const h = html(createElement(MatrixTable, { rows: o.matrix, models: o.models, onOpen: () => undefined }));
    expect(h).toMatch(/Rang n° \d/);
    expect(h).toContain("tonalité estimée : ");
    expect(h).toContain("Filtrer par tonalité estimée");
    expect(h).toContain("Filtrer selon la citation de la marque dans le texte");
  });
  it("matrice : anciennes données sans rang ni tonalité, aucune ligne en trop", () => {
    const old = o.matrix.map((r) => ({ ...r, cells: r.cells.map((c) => ({ ...c, brandRank: null, sentiment: null })) }));
    const h = html(createElement(MatrixTable, { rows: old, models: o.models, onOpen: () => undefined }));
    expect(h).not.toContain("tonalité estimée : ");
    expect(h).not.toMatch(/Rang n°/);
  });
  it("détail d'une réponse : rang et tonalité estimée, ou mention explicite quand ils manquent", () => {
    const d = demoResultDetail("run-2-p1-m1")!;
    const withData = html(createElement(AnswerDetail, { detail: { ...d, result: { ...d.result, kind: "both", brandRank: 2, sentiment: "positive" } }, models: o.models, siteDomain: DEMO_SITE_DOMAIN }));
    expect(withData).toContain("Rang de la marque dans le texte");
    expect(withData).toContain("n° 2");
    expect(withData).toContain("Tonalité estimée");
    expect(withData).toContain("positive");
    const none = html(createElement(AnswerDetail, { detail: { ...d, result: { ...d.result, kind: "source", brandRank: null, sentiment: null } }, models: o.models, siteDomain: DEMO_SITE_DOMAIN }));
    expect(none).toContain("non nommée dans le texte");
    expect(none).toContain("non évaluée");
    expect(none).toContain("non évaluée (marque non nommée dans le texte)");
    // Marque nommée dans le texte mais rang non calculé : « non évaluée » tout court, comme « Rang : non évalué ».
    const textNoRank = html(createElement(AnswerDetail, { detail: { ...d, result: { ...d.result, kind: "text", brandRank: null, sentiment: "positive" } }, models: o.models, siteDomain: DEMO_SITE_DOMAIN }));
    expect(textNoRank).toContain("non évaluée");
    expect(textNoRank).not.toContain("marque non nommée dans le texte");
    expect(textNoRank).not.toContain("non nommée dans le texte");
  });
  it("BrandInsights : rang moyen et répartition par modèle ; message sans données", () => {
    const h = html(createElement(BrandInsights, { insights: o.brandInsights, models: o.models }));
    expect(h).toContain("Rang et tonalité estimée par modèle");
    expect(h).toContain("Rang moyen");
    for (const m of o.models) expect(h).toContain(m.label);
    const empty = html(createElement(BrandInsights, { insights: o.models.map((m) => ({ model: m.id, rankedAnswers: 0, averageRank: null, sentiments: { positive: 0, neutral: 0, negative: 0 }, unrated: 0 })), models: o.models }));
    expect(empty).toContain("Pas encore de rang ni de tonalité");
    expect(html(createElement(BrandInsights, { insights: [], models: [] }))).toContain("Pas encore de rang");
  });
});

describe("CitedDomains", () => {
  it("liste des sites cités : domaine, réponses, part, marqueurs", () => {
    const h = html(createElement(CitedDomains, { summary: o.citedDomains }));
    expect(h).toContain("Sites cités par les IA");
    expect(h).toContain("La liste des sites où obtenir une mention");
    expect(h).toContain("wikipedia.org");
    expect(h).toContain("Votre site");
    expect(h).toContain("Concurrent suivi");
    expect(h).toContain("<caption");
  });
  it("vide : message d'aide", () => {
    expect(html(createElement(CitedDomains, { summary: { rows: [], totalAnswers: 0, runs: 0 } }))).toContain("Aucune source citée pour le moment");
  });
});

describe("PromptSuggestions et profil", () => {
  it("bouton « Proposer des questions » et rappel qu'rien n'est ajouté sans accord", () => {
    const h = html(createElement(PromptSuggestions, { api, onAdded: () => undefined }));
    expect(h).toContain("Proposer des questions");
    expect(h).toContain("Rien n&#x27;est ajouté sans votre accord");
  });
  it("panneau des invites : champ de profil facultatif et profil affiché", () => {
    const h = html(createElement(PromptsPanel, { maxPrompts: 50, api, onChange: () => undefined, prompts: o.prompts }));
    expect(h).toContain("Profil de l&#x27;internaute (facultatif)");
    expect(h).toContain("un responsable de PME à Abidjan");
    expect(h).toContain("Proposer des questions");
  });
});

describe("VisibilityScreen : nouvelles sections", () => {
  it("rang/tonalité et sites cités affichés", () => {
    const h = html(createElement(VisibilityScreen, { siteId: "s", initialOverview: o, api }));
    expect(h).toContain("Rang et tonalité estimée par modèle");
    expect(h).toContain("Sites cités par les IA");
  });
  it("tables vides : l'écran reste correct (sans relevé, sans sites cités)", () => {
    const empty = demoOverview({ run: null, previousRun: null, overall: { total: 0, cited: 0, percent: null }, citedDomains: { rows: [], totalAnswers: 0, runs: 0 }, brandInsights: [] });
    const h = html(createElement(VisibilityScreen, { siteId: "s", initialOverview: empty, api }));
    expect(h).toContain("Aucun relevé pour le moment");
    expect(h).toContain("Aucune source citée pour le moment");
  });
  it("aperçu d'un ancien serveur sans les nouveaux champs : pas d'erreur", () => {
    const legacy = { ...o, citedDomains: undefined, brandInsights: undefined } as never;
    expect(() => html(createElement(VisibilityScreen, { siteId: "s", initialOverview: legacy, api }))).not.toThrow();
  });
});
