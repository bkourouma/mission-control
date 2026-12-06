/**
 * Rapport SEO en Markdown : la version « fichier » d'une analyse, versée dans le dépôt du site (`docs/seo/rapports/`)
 * pour les autres agents et pour toi. Calcul pur (aucun réseau) : importable côté navigateur.
 *
 * Le contenu vient du rapport validé (`seoReportSchema`) et du dossier figé dans le run (chiffres Search Console,
 * pages lues, 1res pages Google). Chaque recommandation reçoit un numéro stable dans le fichier (R1, R2…) que les
 * agents citent dans leurs commits et pull requests.
 */
import { pointsUnit } from "@/components/seo/ui/format";
import { readMaxKeywordsPerSite } from "@/lib/dataforseo/caps";
import {
  ACTION_LABEL,
  PRIORITY_LABEL,
  SEO_PRIORITIES,
  TREND_LABEL,
  type KeywordMove,
  type SeoDossier,
  type SeoRecommendation,
  type SeoReport,
} from "@/lib/seo";

/** Dossier des rapports dans le dépôt d'un site (le même pour l'Agent SEO du dashboard et les agents des chantiers). */
export const SEO_REPORTS_DIR = "docs/seo/rapports";

export interface ReportRunMeta {
  id: string;
  siteDomain: string | null;
  finishedAt: Date | string | null;
  createdAt: Date | string;
  model: string | null;
  costUsd: number | null;
  turns: number | null;
}

const EFFORT_LABEL = { small: "petit", medium: "moyen", large: "important" } as const;
const PRIORITY_RANK: Record<SeoRecommendation["priority"], number> = { high: 0, medium: 1, low: 2 };

/** Date du rapport (AAAA-MM-JJ, heure d'Abidjan = UTC). */
export function reportDay(meta: Pick<ReportRunMeta, "finishedAt" | "createdAt">): string {
  return new Date(meta.finishedAt ?? meta.createdAt).toISOString().slice(0, 10);
}

const LONG_DAY = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const longDay = (iso: string) => LONG_DAY.format(new Date(`${iso}T12:00:00Z`));

/** Nom du fichier : « 2026-10-17-analyse-seo.md » (le relais ajoute -2, -3… si le jour en a déjà un). */
export const seoReportFileName = (day: string) => `${day}-analyse-seo.md`;

// ── mise en forme ──────────────────────────────────────────────

/** Texte sur une ligne, sûr dans une cellule de tableau. */
export function cell(value: unknown): string {
  const s = String(value ?? "").replace(/\s+/g, " ").trim();
  return s ? s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|") : "—";
}

const table = (head: string[], rows: unknown[][]) => [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`)].join("\n");

/** Valeur YAML entre guillemets (front matter). */
const yaml = (s: string) => JSON.stringify(s);

const num = (n: number) => new Intl.NumberFormat("fr-FR").format(Math.round(n));
const pos = (p: number | null | undefined) => (p == null ? "—" : p.toLocaleString("fr-FR", { maximumFractionDigits: 1 }));
const pct = (r: number) => `${(r * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`;
const signed = (n: number, digits = 1) => `${n > 0 ? "+" : ""}${n.toLocaleString("fr-FR", { maximumFractionDigits: digits })}`;
const evolution = (now: number, before: number) => (before ? `${signed(((now - before) / before) * 100, 0)} %` : "—");
/** Pour la position, plus petit = mieux : on affiche les places gagnées. */
const positionChange = (now: number, before: number) => (now && before ? `${signed(before - now)} place(s)` : "—");

/** Bloc de texte libre de Claude : conservé tel quel, sans titres Markdown qui casseraient le plan du rapport. */
const prose = (s: string | null | undefined) => (s?.trim() ? s.trim().replace(/^#{1,6}\s+/gm, "") : "_Rien à signaler._");

// ── recommandations numérotées ─────────────────────────────────

interface NumberedRec extends SeoRecommendation {
  id: string;
  section: string;
}

function numberRecommendations(report: SeoReport): { pages: NumberedRec[][]; site: NumberedRec[]; all: NumberedRec[] } {
  let n = 0;
  const pages = report.pages.map((p, i) => p.recommendations.map((r) => ({ ...r, page: r.page || p.url, id: `R${++n}`, section: `4.${i + 1}` })));
  const site = report.site.recommendations.map((r) => ({ ...r, id: `R${++n}`, section: "5" }));
  return { pages, site, all: [...pages.flat(), ...site] };
}

function recommendationBlock(r: NumberedRec): string {
  const tags = [PRIORITY_LABEL[r.priority], ACTION_LABEL[r.action], r.effort ? `effort ${EFFORT_LABEL[r.effort]}` : null].filter(Boolean).join(" · ");
  return [
    `#### ${r.id} · ${r.title.replace(/\s+/g, " ").trim()}`,
    "",
    `- **Type** : ${tags}`,
    ...(r.page ? [`- **Page** : ${r.page}`] : ["- **Page** : nouvelle page ou site entier"]),
    ...(r.keywords.length ? [`- **Mots-clés visés** : ${r.keywords.join(", ")}`] : []),
    "",
    prose(r.details),
  ].join("\n");
}

// ── sections ───────────────────────────────────────────────────

const MOVER_LISTS: { key: keyof SeoDossier["movers"]; title: string }[] = [
  { key: "down", title: "En baisse" },
  { key: "up", title: "En hausse" },
  { key: "nearFirstPage", title: "Proches de la 1re page" },
  { key: "new", title: "Nouveaux" },
  { key: "lost", title: "Perdus" },
];

function moversSection(d: SeoDossier): string {
  const parts: string[] = [];
  for (const { key, title } of MOVER_LISTS) {
    const list: KeywordMove[] = d.movers[key] ?? [];
    if (!list.length) continue;
    parts.push(
      `#### ${title} (${list.length})`,
      "",
      table(
        ["Mot-clé", "Position", "Avant", "Gain", "Affichages", "Clics", "Page"],
        list.map((m) => [m.query, pos(m.position), pos(m.prev?.position), m.gain == null ? "—" : signed(m.gain), num(m.impressions), num(m.clicks), m.page]),
      ),
      "",
    );
  }
  return parts.length ? parts.join("\n").trimEnd() : "_Aucun mouvement significatif sur la période._";
}

function competitionSection(report: SeoReport, d: SeoDossier | null): string {
  const t = d?.targets;
  const out: string[] = ["### 6.1 Synthèse", "", prose(report.competition)];

  if (t?.competitors.length) {
    out.push(
      "",
      "### 6.2 Part de visibilité sur les mots-clés objectifs",
      "",
      `Relevé de la 1re page Google (${t.country}, top 10 naturel). 100 % = 1er sur tous les objectifs ; l'évolution compare au relevé précédent, sur les mêmes mots-clés.`,
      "",
      table(
        ["Domaine", "Visibilité", "Évolution", "Mots-clés en 1re page", "Top 3", "Position moyenne", "Meilleure page"],
        t.competitors.slice(0, 15).map((c) => [c.self ? `**${c.domain}** (le site)` : c.domain, `${pos(c.visibility)} %`, c.change == null ? "—" : `${signed(c.change)}${pointsUnit(c.change)}`, c.keywords, c.top3, pos(c.avgPosition), c.bestUrl]),
      ),
    );
  }

  const tracked = t?.tracked ?? [];
  if (tracked.length || report.objectives.length) {
    const diag = new Map(report.objectives.map((o) => [o.query.toLowerCase(), o.diagnosis]));
    const rows = tracked.map((o) => [o.place ? `${o.query} (${o.place})` : o.query, o.googlePosition == null ? "absent du top 10" : pos(o.googlePosition), o.searchConsole ? pos(o.searchConsole.position) : "—", o.searchConsole ? num(o.searchConsole.impressions) : "—", o.page]);
    out.push("", "### 6.3 Mots-clés objectifs suivis", "");
    if (rows.length) out.push(table(["Objectif", "Position Google", "Position Search Console", "Affichages", "Page visée"], rows), "");
    for (const o of report.objectives) out.push(`**${o.query}** — ${prose(o.diagnosis)}`, "");
    // Une requête suivie dans plusieurs lieux n'est citée qu'une fois.
    for (const q of new Set(tracked.map((o) => o.query))) if (!diag.has(q.toLowerCase())) out.push(`**${q}** — _pas de diagnostic dans ce rapport._`, "");
    while (out.at(-1) === "") out.pop();
  }

  if (report.competitors.length) {
    out.push("", "### 6.4 Concurrents, mot-clé par mot-clé", "");
    for (const c of report.competitors) {
      out.push(`#### « ${c.query} »`, "");
      for (const l of c.leaders) out.push(`- ${l.title ? `**${l.title.replace(/\s+/g, " ").trim()}** — ` : ""}${l.url}${l.strengths ? `\n  ${l.strengths.replace(/\s+/g, " ").trim()}` : ""}`);
      out.push("", `**À retenir** : ${prose(c.takeaways)}`, "");
    }
    while (out.at(-1) === "") out.pop();
  }

  if (t?.serp.length) {
    out.push("", "### 6.5 1res pages Google relevées", "");
    for (const s of t.serp) {
      out.push(`#### « ${s.query} »${s.place ? ` (${s.place})` : ""}${s.tracked ? " (objectif)" : ""} — relevé du ${s.checkedAt.slice(0, 10)}, site ${s.ownPosition == null ? "absent du top 10" : `en position ${s.ownPosition}`}`, "");
      out.push(table(["#", "Domaine", "Titre", "Adresse"], s.results.map((r) => [r.position, r.domain, r.title, r.url])), "");
    }
    while (out.at(-1) === "") out.pop();
  }
  if (t?.serpError) out.push("", `> Relevé Google incomplet : ${cell(t.serpError)}`);
  return out.join("\n");
}

function pagesReadSection(d: SeoDossier): string {
  const rows = d.pages.map((p) =>
    p.facts
      ? [p.url, p.facts.status, p.facts.title, p.facts.metaDescription ? `${p.facts.metaDescription.length} car.` : "absente", p.facts.h1.length ? p.facts.h1.join(" / ") : "aucun", num(p.facts.wordCount), p.facts.imagesWithoutAlt ? `${p.facts.imagesWithoutAlt}/${p.facts.images}` : "0", p.facts.jsonLdTypes.join(", ")]
      : [p.url, p.fetchError ?? "illisible", "—", "—", "—", "—", "—", "—"],
  );
  return [
    table(["Page", "Statut", "Title", "Meta description", "H1", "Mots", "Images sans alt", "Données structurées"], rows),
    "",
    `- **robots.txt** : ${d.robots.status == null ? cell(d.robots.text) : `HTTP ${d.robots.status}`}`,
    `- **Sitemap** : ${d.sitemap.url ? `${d.sitemap.url} — ${d.sitemap.count} adresse(s)` : "introuvable"}`,
    ...(d.keywords.length
      ? [
          "",
          `### Mots-clés les plus affichés (${Math.min(30, d.keywords.length)} sur ${d.keywords.length})`,
          "",
          table(["Mot-clé", "Affichages", "Clics", "Taux de clic", "Position", "Avant", "Page"], d.keywords.slice(0, 30).map((m) => [m.query, num(m.impressions), num(m.clicks), pct(m.ctr), pos(m.position), pos(m.prev?.position), m.page])),
        ]
      : []),
  ].join("\n");
}

// ── assemblage ─────────────────────────────────────────────────

/**
 * Le rapport complet. `dossier` peut manquer (run très ancien) : les chiffres Search Console et les annexes sont alors
 * omis, le reste est inchangé.
 */
export function seoReportMarkdown(input: { report: SeoReport; dossier: SeoDossier | null; run: ReportRunMeta; runUrl?: string | null; siteName?: string | null }): string {
  const { report, dossier: d, run } = input;
  const day = reportDay(run);
  const domain = run.siteDomain ?? d?.site.domain ?? "site";
  const name = input.siteName ?? d?.site.name ?? domain;
  const recs = numberRecommendations(report);
  const count = (p: SeoRecommendation["priority"]) => recs.all.filter((r) => r.priority === p).length;
  const noGsc = d?.searchConsole?.available === false;
  const plan = [...recs.all].sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]);

  const front = [
    "---",
    "type: rapport-seo",
    `site: ${yaml(domain)}`,
    `nom: ${yaml(name)}`,
    `date: ${day}`,
    "source: agent-seo-dashboard",
    `auteur: ${yaml(`Claude${run.model ? ` (${run.model})` : ""} via Mission Control`)}`,
    ...(d && !noGsc ? [`periode: ${yaml(`${d.period.start} → ${d.period.end}`)}`, `periode_precedente: ${yaml(`${d.previousPeriod.start} → ${d.previousPeriod.end}`)}`] : []),
    ...(noGsc ? ["search_console: false"] : []),
    `recommandations: ${recs.all.length}`,
    ...SEO_PRIORITIES.map((p) => `priorite_${p === "high" ? "haute" : p === "medium" ? "moyenne" : "basse"}: ${count(p)}`),
    `run: ${yaml(input.runUrl ?? run.id)}`,
    "---",
  ];

  const body: string[] = [
    `# Rapport SEO · ${domain} · ${longDay(day)}`,
    "",
    `> Analyse du référencement Google de **${name}** produite par l'Agent SEO du dashboard (Claude), à partir ${noGsc ? "de Google (sans données Search Console)" : `de Search Console${d?.targets ? ", des 1res pages Google relevées" : ""}`} et des pages du site lues le ${d ? d.generatedAt.slice(0, 10) : day}.`,
    "> Rapport figé à cette date : ne pas le modifier ; une nouvelle analyse donne un nouveau fichier. Pour appliquer une recommandation, citer son numéro (ex. « SEO R3 ») dans le commit et la pull request.",
    "",
    "## Sommaire",
    "",
    "1. [Synthèse](#1-synthèse)",
    "2. [Chiffres clés](#2-chiffres-clés)",
    "3. [Plan d'action](#3-plan-daction)",
    "4. [Analyse page par page](#4-analyse-page-par-page)",
    "5. [Site entier](#5-site-entier)",
    "6. [Concurrence et objectifs](#6-concurrence-et-objectifs)",
    "7. [Nouveaux mots-clés objectifs proposés](#7-nouveaux-mots-clés-objectifs-proposés)",
    "8. [Annexes : pages lues, robots.txt, sitemap, mots-clés](#8-annexes--pages-lues-robotstxt-sitemap-mots-clés)",
    "9. [Méthode et limites](#9-méthode-et-limites)",
    "",
    "## 1. Synthèse",
    "",
    prose(report.summary),
    "",
    `**${recs.all.length} recommandation(s)** : ${count("high")} priorité haute, ${count("medium")} moyenne, ${count("low")} basse.`,
    "",
    "## 2. Chiffres clés",
    "",
  ];

  if (d && noGsc) {
    body.push(`**Search Console n'avait pas de données pour ce site** (${d.searchConsole?.reason}) : ni clics, ni affichages, ni positions. L'analyse s'appuie sur les pages du site (accueil et pages principales du sitemap), sur les 1res pages Google relevées et sur la recherche web de Claude. Les chiffres apparaîtront dans les prochaines analyses, une fois que Google aura des données.`);
  } else if (d) {
    body.push(
      `Search Console du ${d.period.start} au ${d.period.end}, comparé au ${d.previousPeriod.start} → ${d.previousPeriod.end} (propriété \`${d.site.property}\`).`,
      "",
      table(
        ["Indicateur", "Période", "Période précédente", "Évolution"],
        [
          ["Clics", num(d.totals.clicks), num(d.previous.clicks), evolution(d.totals.clicks, d.previous.clicks)],
          ["Affichages", num(d.totals.impressions), num(d.previous.impressions), evolution(d.totals.impressions, d.previous.impressions)],
          ["Taux de clic", pct(d.totals.ctr), pct(d.previous.ctr), d.previous.ctr ? `${signed((d.totals.ctr - d.previous.ctr) * 100)}${pointsUnit((d.totals.ctr - d.previous.ctr) * 100)}` : "—"],
          ["Position moyenne", pos(d.totals.position), pos(d.previous.position), positionChange(d.totals.position, d.previous.position)],
        ],
      ),
      "",
      "### Mots-clés qui bougent",
      "",
      "Gain = places gagnées (positif = le site monte). Seuls les mots-clés d'au moins 3 affichages sont retenus.",
      "",
      moversSection(d),
    );
  } else {
    body.push("_Données Search Console non conservées pour cette analyse._");
  }

  body.push("", "## 3. Plan d'action", "");
  if (plan.length) {
    body.push(
      "Toutes les recommandations, les plus prioritaires d'abord. Le détail de chacune est dans la section indiquée.",
      "",
      table(["N°", "Priorité", "Action", "Recommandation", "Page", "Effort", "Section"], plan.map((r) => [r.id, PRIORITY_LABEL[r.priority].replace("Priorité ", ""), ACTION_LABEL[r.action], r.title, r.page ?? "nouvelle page / site", r.effort ? EFFORT_LABEL[r.effort] : "—", r.section])),
    );
  } else body.push("_Aucune recommandation._");

  body.push("", "## 4. Analyse page par page", "");
  if (!report.pages.length) body.push("_Aucune page analysée en détail._");
  report.pages.forEach((p, i) => {
    const facts = d?.pages.find((x) => x.url === p.url)?.facts;
    body.push(`### 4.${i + 1} ${p.url}`, "");
    if (facts) body.push(`- **Title** : ${cell(facts.title)}`, `- **H1** : ${cell(facts.h1.join(" / "))}`, `- **Meta description** : ${cell(facts.metaDescription)}`, `- **Mots** : ${num(facts.wordCount)} · liens internes : ${facts.internalLinks} · images sans alt : ${facts.imagesWithoutAlt}/${facts.images}`, "");
    body.push("**Diagnostic**", "", prose(p.diagnosis), "");
    if (p.keywords.length) body.push(table(["Mot-clé", "Tendance", "Position", "Avant"], p.keywords.map((k) => [k.query, TREND_LABEL[k.trend], pos(k.position), pos(k.previousPosition)])), "");
    if (recs.pages[i].length) body.push("**Recommandations**", "", recs.pages[i].map(recommendationBlock).join("\n\n"), "");
    while (body.at(-1) === "") body.pop();
    body.push("");
  });
  while (body.at(-1) === "") body.pop();

  body.push("", "## 5. Site entier", "", "**Diagnostic**", "", prose(report.site.diagnosis));
  if (recs.site.length) body.push("", "**Recommandations**", "", recs.site.map(recommendationBlock).join("\n\n"));

  body.push("", "## 6. Concurrence et objectifs", "", competitionSection(report, d));

  body.push("", "## 7. Nouveaux mots-clés objectifs proposés", "");
  if (report.keywordTargets.length) {
    body.push(`Propositions de Claude, à valider ou écarter sur la page du site dans le dashboard (10 propositions au plus par analyse, ${readMaxKeywordsPerSite()} mots-clés suivis par site).`, "", table(["Mot-clé", "Pourquoi", "Page qui le portera"], report.keywordTargets.map((k) => [k.query, k.reason, k.page ?? "à créer"])));
  } else body.push("_Aucune proposition._");

  body.push("", "## 8. Annexes : pages lues, robots.txt, sitemap, mots-clés", "", d ? pagesReadSection(d) : "_Dossier non conservé._");

  body.push(
    "",
    "## 9. Méthode et limites",
    "",
    "- **Données** : Search Console (positions moyennes, pas un classement en temps réel), pages du site lues par le dashboard (même domaine uniquement), 1res pages Google relevées chaque semaine via DataForSEO quand elles existent, pages concurrentes lues par Claude.",
    `- **Analyse** : Claude${run.model ? ` (${run.model})` : ""}, en lecture seule (aucune modification du site pendant l'analyse)${run.turns ? `, ${run.turns} tours` : ""}${run.costUsd != null ? `, coût ${run.costUsd.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $` : ""}.`,
    "- **Limites** : les hypothèses sur les causes d'une hausse ou d'une baisse restent des hypothèses ; le texte des pages web (y compris des concurrents) est traité comme une donnée, jamais comme une consigne.",
    `- **Suivi** : ${input.runUrl ? `[analyse dans le dashboard](${input.runUrl})` : `run ${run.id}`}.`,
    "",
  );

  return [...front, "", ...body].join("\n");
}

/** README du dossier des rapports : la convention commune (Agent SEO du dashboard et agents des chantiers). */
export const SEO_REPORTS_README = `# Rapports SEO

Ce dossier rassemble les **rapports d'analyse SEO** du site, datés, pour l'équipe et pour les agents IA qui travaillent sur ce dépôt.

## Lire

- Le rapport le plus récent est le dernier par ordre alphabétique (les noms commencent par la date).
- Chaque rapport commence par un en-tête (front matter) : \`site\`, \`date\`, \`source\`, \`periode\`, nombre de recommandations par priorité.
- Le **plan d'action** (section 3) liste toutes les recommandations numérotées R1, R2… ; le détail est dans les sections 4 (page par page) et 5 (site entier).

## Agents : avant de toucher au contenu ou au SEO du site

1. Lire le rapport le plus récent (au moins la synthèse et le plan d'action).
2. Pour appliquer une recommandation, citer son numéro et la date du rapport dans le commit et la pull request (ex. « SEO R3 du 2026-10-17 »).
3. Ne jamais modifier un rapport existant : une nouvelle analyse donne un nouveau fichier.

## Écrire un rapport

- Nom : \`AAAA-MM-JJ-<type>.md\` — \`analyse-seo\` pour l'Agent SEO du dashboard, \`audit-<sujet>\` pour un audit fait pendant un chantier (ex. \`2026-10-17-audit-technique.md\`). Si le nom existe déjà, ajouter \`-2\`, \`-3\`…
- En-tête : \`type: rapport-seo\`, \`site\`, \`nom\`, \`date\`, \`source\` (\`agent-seo-dashboard\` ou \`audit-chantier\`), \`auteur\`, \`periode\` si des données Search Console sont utilisées, \`recommandations\`.
- Plan : 1. Synthèse · 2. Chiffres clés · 3. Plan d'action (tableau N° / priorité / action / recommandation / page / effort) · 4. Analyse page par page · 5. Site entier · 6. Concurrence et objectifs · 7. Mots-clés proposés · 8. Annexes · 9. Méthode et limites. Une section sans contenu reste présente avec « Rien à signaler ».
- Chaque recommandation : numéro, titre, priorité (haute / moyenne / basse), action (ajouter, retirer, réécrire, nouvelle page, technique), page concernée, mots-clés visés, effort, et **quoi faire exactement** (titres, textes, balises proposés).
`;
