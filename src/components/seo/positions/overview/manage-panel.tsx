"use client";

import { FileUp, Loader2, Plus, Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { plainServerMessage } from "@/components/seo/rank/plain-message";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AddCostBudget } from "@/lib/seo/rank-cost-core";
import { anotherPlaceNotice, trackedConflictMessage, type TrackedKeywordPlace } from "@/lib/seo/rank-keyword-place";
import { MAX_QUERY_LENGTH, normalizePage, normalizeQuery, normalizeTags } from "@/lib/seo/rank-keywords-import";
import type { AddReport, GscImportReport, ImportReport } from "@/lib/seo/site-keywords";
import { addCostLines, gscAddCostLines, singleAddCostLines, type CostLine } from "./add-cost";
import { addKeyword, importFromSearchConsole, importKeywordsFile, keywordsErrorMessage, quoteKeywordsImport, type ImportQuote } from "./keywords-api";
import {
  addKeywordMessage,
  buildGscBody,
  gscBounds,
  GSC_DEFAULTS,
  gscHeadline,
  gscToast,
  IGNORED_SHOWN,
  ignoredLabel,
  importReadLine,
  OVER_LIMIT_SHOWN,
  preview,
  reportHeadline,
  reportStats,
} from "./keywords-report";
import { trackedCountLabel } from "./logic";
import { useKeywordRunner } from "./use-keyword-runner";

const MAX_FILE_BYTES = 1_000_000;
/** Délai avant de demander le devis d'un import (laisse finir la saisie de la ville ou des étiquettes). */
const QUOTE_DELAY_MS = 400;
const MAX_CITY_LENGTH = 120;
const CITY_HELP =
  "Pour suivre la position dans une ville précise du pays du site (par exemple Abidjan). Laissez vide pour suivre dans tout le pays. Un mot-clé déjà suivi peut l'être aussi dans une ville : chaque lieu suivi compte comme un mot-clé et coûte un relevé de plus.";

/** Liste repliée des premières requêtes d'une catégorie du rapport. */
function QueryList({ title, queries }: { title: string; queries: string[] }) {
  const { shown, more } = preview(queries, OVER_LIMIT_SHOWN);
  if (shown.length === 0) return null;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer py-1 text-muted-foreground pointer-coarse:py-2.5">{title}</summary>
      <ul className="mt-1 space-y-0.5">
        {shown.map((q, i) => (
          // Index dans la clé : une requête peut revenir pour deux lieux.
          <li key={`${i}-${q}`} className="break-words">
            {q}
          </li>
        ))}
        {more > 0 ? <li className="text-muted-foreground">… et {more} autres.</li> : null}
      </ul>
    </details>
  );
}

/** Rapport d'un ajout (serveur) : une ligne par compteur, et les premières requêtes refusées ou au-delà du plafond. */
function AddReportView({ report, maxKeywords }: { report: AddReport; maxKeywords: number }) {
  const stats = reportStats(report, maxKeywords);
  if (stats.length === 0) return <p className="text-sm text-muted-foreground">Rien à ajouter.</p>;
  return (
    <div className="space-y-2">
      <ul className="space-y-0.5 text-sm">
        {stats.map((s) => (
          <li key={s.key} className={s.warning ? "text-urgent" : undefined}>
            {s.text}
          </li>
        ))}
      </ul>
      {report.notice ? <p className="text-xs text-muted-foreground">{plainServerMessage(report.notice)}</p> : null}
      <QueryList title="Voir les premières requêtes non ajoutées (plafond)" queries={report.overLimit} />
      <QueryList title="Voir les premières requêtes refusées" queries={report.invalid} />
    </div>
  );
}

/** Devis d'un ajout : coût du premier relevé, coût mensuel, budget restant ; lignes d'alerte si le plafond serait dépassé. */
function CostNote({ id, lines }: { id?: string; lines: CostLine[] }) {
  if (lines.length === 0) return null;
  return (
    <div id={id} className="space-y-0.5 text-xs" aria-live="polite">
      {lines.map((line) => (
        <p key={line.text} className={line.warning ? "text-urgent" : "text-muted-foreground"}>
          {line.text}
        </p>
      ))}
    </div>
  );
}

/** Formulaire d'ajout d'un mot-clé (champ, étiquettes, page cible et ville facultatives). */
function AddForm({
  siteId,
  tracked,
  maxKeywords,
  trackedPlaces,
  sitePlace,
  budget,
}: {
  siteId: string;
  tracked: number;
  maxKeywords: number;
  trackedPlaces: TrackedKeywordPlace[];
  sitePlace?: string;
  budget: AddCostBudget;
}) {
  const queryId = useId();
  const tagsId = useId();
  const pageId = useId();
  const pageHelpId = useId();
  const cityId = useId();
  const cityHelpId = useId();
  const errorId = useId();
  const costId = useId();
  const placeNoticeId = useId();
  const { busy, exec } = useKeywordRunner();
  const [query, setQuery] = useState("");
  const [tags, setTags] = useState("");
  const [page, setPage] = useState("");
  const [city, setCity] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<string | null>(null);
  const full = tracked >= maxKeywords;
  // Avant l'envoi : requête déjà suivie dans un autre lieu = un suivi de plus, compté et facturé (annoncé avant de valider).
  const placeNotice = full ? null : anotherPlaceNotice(normalizeQuery(query), city, trackedPlaces, sitePlace);

  async function submit() {
    const q = normalizeQuery(query);
    const p = normalizePage(page);
    const cityName = city.replace(/\s+/g, " ").trim();
    setLast(null);
    if (q === "") return setError("Saisissez un mot-clé.");
    if (q.length > MAX_QUERY_LENGTH) return setError(`Un mot-clé compte ${MAX_QUERY_LENGTH} caractères au plus.`);
    if (p === "invalid") return setError("La page cible doit être une adresse complète (https://…) ou un chemin commençant par « / ».");
    if (cityName.length > MAX_CITY_LENGTH) return setError(`Le nom de la ville compte ${MAX_CITY_LENGTH} caractères au plus.`);
    // Déjà suivi DANS CE LIEU = refus, en disant pour quel lieu. Un autre lieu ajoute une ligne : le serveur le dit dans sa réponse.
    const conflict = trackedConflictMessage(q, cityName, trackedPlaces);
    if (conflict) return setError(conflict);
    if (full) return setError(`Le plafond de ${maxKeywords} mots-clés est atteint.`);
    setError(null);
    const result = await exec(
      "add",
      () => addKeyword(siteId, { query: q, tags: normalizeTags(tags), page: p, ...(cityName ? { city: cityName } : {}) }),
      (report) => addKeywordMessage(q, report),
    );
    if (result.ok) {
      setLast(addKeywordMessage(q, result.value));
      setQuery("");
      setTags("");
      setPage("");
      setCity("");
    }
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h3 className="text-sm font-medium">Ajouter un mot-clé</h3>
      <div className="space-y-1">
        <label htmlFor={queryId} className="text-xs text-muted-foreground">
          Mot-clé
        </label>
        <Input
          id={queryId}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          maxLength={MAX_QUERY_LENGTH + 20}
          disabled={full}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className="pointer-coarse:h-10"
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor={tagsId} className="text-xs text-muted-foreground">
            Étiquettes (séparées par des virgules, facultatif)
          </label>
          <Input id={tagsId} value={tags} onChange={(e) => setTags(e.target.value)} disabled={full} className="pointer-coarse:h-10" />
        </div>
        <div className="space-y-1">
          <label htmlFor={pageId} className="text-xs text-muted-foreground">
            Page cible (facultatif)
          </label>
          <Input
            id={pageId}
            value={page}
            onChange={(e) => setPage(e.target.value)}
            placeholder="/ma-page ou https://…"
            disabled={full}
            aria-describedby={pageHelpId}
            className="pointer-coarse:h-10"
          />
          <p id={pageHelpId} className="text-xs text-muted-foreground">
            La page du site que ce mot-clé doit faire monter ; sert à repérer les pages concurrentes entre elles (cannibalisation).
          </p>
        </div>
      </div>
      <div className="space-y-1">
        <label htmlFor={cityId} className="text-xs text-muted-foreground">
          Ville (facultatif)
        </label>
        <Input
          id={cityId}
          value={city}
          onChange={(e) => setCity(e.target.value)}
          maxLength={MAX_CITY_LENGTH + 20}
          placeholder="Abidjan"
          disabled={full}
          aria-describedby={cityHelpId}
          className="pointer-coarse:h-10"
        />
        <p id={cityHelpId} className="text-xs text-muted-foreground">
          {CITY_HELP}
        </p>
      </div>
      {error ? (
        <p id={errorId} role="alert" className="text-xs text-urgent">
          {error}
        </p>
      ) : null}
      {last ? (
        <p role="status" className="text-xs text-muted-foreground">
          {last}.
        </p>
      ) : null}
      {placeNotice ? (
        <p id={placeNoticeId} role="status" className="text-xs text-muted-foreground">
          {placeNotice}
        </p>
      ) : null}
      {!full ? <CostNote id={costId} lines={singleAddCostLines(budget)} /> : null}
      <Button type="submit" disabled={busy !== null || full} aria-describedby={!full ? [placeNotice ? placeNoticeId : null, costId].filter(Boolean).join(" ") : undefined}>
        {busy === "add" ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Plus data-icon="inline-start" />} Ajouter et suivre
      </Button>
    </form>
  );
}

/** Import d'un fichier CSV ou TXT : lu dans le navigateur, envoyé tel quel ; le serveur l'analyse et rend son rapport. */
function ImportForm({ siteId, tracked, maxKeywords }: { siteId: string; tracked: number; maxKeywords: number }) {
  const fileId = useId();
  const tagsId = useId();
  const cityId = useId();
  const cityHelpId = useId();
  const fileErrorId = useId();
  const quoteId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const { busy, exec } = useKeywordRunner();
  const [file, setFile] = useState<{ name: string; content: string } | null>(null);
  const [tags, setTags] = useState("");
  const [city, setCity] = useState("");
  const [report, setReport] = useState<{ name: string; value: ImportReport } | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Devis du fichier prêt, pour les réglages qui l'ont produit (un devis d'autres réglages n'est jamais affiché). */
  const [quote, setQuote] = useState<{ file: { name: string; content: string }; tags: string; city: string; value: ImportQuote | null; error: string | null } | null>(null);
  const seq = useRef(0);
  const full = tracked >= maxKeywords;

  // Devis (dry-run serveur) dès qu'un fichier est prêt, puis à chaque changement des étiquettes ou de la ville : rien n'est écrit.
  useEffect(() => {
    if (!file || full) return;
    const mine = ++seq.current;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const value = await quoteKeywordsImport(siteId, file.content, file.name, tags, city, controller.signal);
        if (mine === seq.current) setQuote({ file, tags, city, value, error: null });
      } catch (err) {
        if (mine === seq.current && !controller.signal.aborted) setQuote({ file, tags, city, value: null, error: keywordsErrorMessage(err) });
      }
    }, QUOTE_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [siteId, file, tags, city, full]);

  const current = quote && file && quote.file === file && quote.tags === tags && quote.city === city ? quote : null;
  const quoting = file !== null && !full && current === null;

  function reset() {
    setFile(null);
    setTags("");
    setCity("");
    setError(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  async function onFile(chosen: File | undefined) {
    setFile(null);
    setReport(null);
    setError(null);
    if (!chosen) return;
    if (chosen.size > MAX_FILE_BYTES) {
      setError("Ce fichier est trop volumineux (1 Mo au plus). Découpez-le en plusieurs fichiers.");
      return;
    }
    try {
      setFile({ name: chosen.name, content: await chosen.text() });
    } catch {
      setError("Ce fichier n'a pas pu être lu.");
    }
  }

  async function send() {
    if (!file) return;
    const sent = file;
    const result = await exec(
      "import",
      () => importKeywordsFile(siteId, sent.content, sent.name, tags, city),
      (r) => `${sent.name} : ${reportHeadline(r, maxKeywords)}`,
    );
    if (result.ok) {
      setReport({ name: sent.name, value: result.value });
      reset();
    }
  }

  const ignored = report ? preview(report.value.ignored.map(ignoredLabel), IGNORED_SHOWN) : null;

  return (
    <div className="space-y-3">
      <h3 className="flex items-center gap-1.5 text-sm font-medium">
        Importer un fichier
        <InfoTip
          label="Format du fichier"
          text="CSV (séparateur ; , ou tabulation) ou TXT. Colonnes : mot-clé, étiquettes (facultatif, séparées par | ), page cible (facultatif). Un TXT contient un mot-clé par ligne. Le fichier est analysé par le serveur, qui vous renvoie le détail après l'envoi."
        />
      </h3>
      <div className="space-y-1">
        <label htmlFor={fileId} className="text-xs text-muted-foreground">
          Fichier .csv ou .txt (1 Mo au plus)
        </label>
        <Input
          ref={inputRef}
          id={fileId}
          type="file"
          accept=".csv,.txt,text/csv,text/plain"
          disabled={full}
          onChange={(e) => void onFile(e.target.files?.[0])}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? fileErrorId : undefined}
          className="h-auto py-1.5 pointer-coarse:h-auto"
        />
      </div>
      <div className="space-y-1">
        <label htmlFor={tagsId} className="text-xs text-muted-foreground">
          Étiquettes communes à tous les mots-clés du fichier (facultatif)
        </label>
        <Input id={tagsId} value={tags} onChange={(e) => setTags(e.target.value)} disabled={full} className="pointer-coarse:h-10" />
      </div>
      <div className="space-y-1">
        <label htmlFor={cityId} className="text-xs text-muted-foreground">
          Ville commune à tous les mots-clés du fichier (facultatif)
        </label>
        <Input id={cityId} value={city} onChange={(e) => setCity(e.target.value)} maxLength={MAX_CITY_LENGTH + 20} placeholder="Abidjan" disabled={full} aria-describedby={cityHelpId} className="pointer-coarse:h-10" />
        <p id={cityHelpId} className="text-xs text-muted-foreground">
          {CITY_HELP}
        </p>
      </div>
      {file && !error ? (
        <p role="status" className="text-xs text-muted-foreground break-words">
          Fichier prêt : {file.name}. Cliquez sur « Importer » pour l&apos;envoyer.
        </p>
      ) : null}
      {error ? (
        <p id={fileErrorId} role="alert" className="text-xs text-urgent">
          {error}
        </p>
      ) : null}
      {file && !error ? (
        <div id={quoteId} className="space-y-0.5">
          {quoting ? (
            <p className="inline-flex items-center gap-1 text-xs text-muted-foreground" aria-live="polite">
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> Calcul du coût de l&apos;import…
            </p>
          ) : current?.error ? (
            <p role="alert" className="text-xs text-urgent">
              {current.error}
            </p>
          ) : current?.value ? (
            <>
              <p className="text-xs text-muted-foreground">Aperçu avant import : {reportHeadline(current.value, maxKeywords)}</p>
              {current.value.notice ? <p className="text-xs text-muted-foreground">{plainServerMessage(current.value.notice)}</p> : null}
              <CostNote lines={addCostLines(current.value.cost)} />
            </>
          ) : null}
        </div>
      ) : null}
      <Button type="button" variant="outline" onClick={() => void send()} disabled={busy !== null || !file || full || quoting} aria-describedby={file && !error ? quoteId : undefined}>
        {busy === "import" ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <FileUp data-icon="inline-start" />} Importer {file ? `« ${file.name} »` : "le fichier"}
      </Button>
      {report && ignored ? (
        <div role="status" className="space-y-2 rounded-lg border border-border bg-background/60 p-3">
          <p className="text-sm font-medium break-words">
            {report.name} : {importReadLine(report.value)}
          </p>
          <AddReportView report={report.value} maxKeywords={maxKeywords} />
          {ignored.shown.length > 0 ? (
            <details className="text-xs">
              <summary className="cursor-pointer py-1 text-muted-foreground pointer-coarse:py-2.5">Voir les lignes ignorées ({report.value.ignored.length})</summary>
              <ul className="mt-1 space-y-0.5">
                {ignored.shown.map((label) => (
                  <li key={label} className="break-words">
                    {label}
                  </li>
                ))}
                {ignored.more > 0 ? <li className="text-muted-foreground">… et {ignored.more} autres.</li> : null}
              </ul>
            </details>
          ) : null}
          <Button type="button" variant="ghost" size="sm" onClick={() => setReport(null)}>
            Fermer le rapport
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** Import des requêtes les plus vues de Search Console ; réglages repliés, pré-remplis des valeurs par défaut du serveur. */
function GscImport({ siteId, tracked, maxKeywords, budget }: { siteId: string; tracked: number; maxKeywords: number; budget: AddCostBudget }) {
  const daysId = useId();
  const limitId = useId();
  const minId = useId();
  const tagsId = useId();
  const gscErrorId = useId();
  const { busy, exec } = useKeywordRunner();
  const [days, setDays] = useState(String(GSC_DEFAULTS.days));
  const [limit, setLimit] = useState(String(GSC_DEFAULTS.limit));
  const [minImpressions, setMinImpressions] = useState(String(GSC_DEFAULTS.minImpressions));
  const [tags, setTags] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GscImportReport | null>(null);
  const full = tracked >= maxKeywords;
  const bounds = gscBounds(maxKeywords);

  async function send() {
    const built = buildGscBody({ days, limit, minImpressions, tags }, maxKeywords);
    if (!built.ok) return setError(built.error);
    setError(null);
    setResult(null);
    const run = await exec("gsc", () => importFromSearchConsole(siteId, built.body), gscToast);
    if (run.ok) setResult(run.value);
  }

  return (
    <div className="space-y-3 border-t border-border pt-4 lg:col-span-2">
      <h3 className="flex items-center gap-1.5 text-sm font-medium">
        Importer depuis Search Console
        <InfoTip
          label="Import Search Console"
          text={`Ajoute au suivi les requêtes les plus vues dans Google (impressions cumulées) qui ne sont pas encore des mots-clés du site. Par défaut : les ${GSC_DEFAULTS.limit} premières des ${GSC_DEFAULTS.days} derniers jours, avec au moins ${GSC_DEFAULTS.minImpressions} impressions. Chaque mot-clé suivi est relevé chaque semaine.`}
        />
      </h3>
      <p className="text-xs text-muted-foreground">Ajoute au suivi les requêtes que Google montre déjà pour votre site.</p>
      <details className="text-sm">
        <summary className="cursor-pointer py-1 text-muted-foreground pointer-coarse:py-2.5">Réglages</summary>
        <div className="mt-2 grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <label htmlFor={daysId} className="text-xs text-muted-foreground">
              Période (jours)
            </label>
            <Input id={daysId} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} placeholder={String(GSC_DEFAULTS.days)} className="pointer-coarse:h-10" />
            <p className="text-xs text-muted-foreground">
              De {bounds.days.min} à {bounds.days.max}.
            </p>
          </div>
          <div className="space-y-1">
            <label htmlFor={limitId} className="text-xs text-muted-foreground">
              Nombre de mots-clés
            </label>
            <Input id={limitId} inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder={String(GSC_DEFAULTS.limit)} className="pointer-coarse:h-10" />
            <p className="text-xs text-muted-foreground">
              De {bounds.limit.min} à {bounds.limit.max}.
            </p>
          </div>
          <div className="space-y-1">
            <div className="flex items-center gap-1">
              <label htmlFor={minId} className="text-xs text-muted-foreground">
                Impressions minimales
              </label>
              <InfoTip label="Impressions" text="Une impression = une fois où votre site s'est affiché dans les résultats Google pour cette requête. Les requêtes très peu vues sont ignorées." />
            </div>
            <Input
              id={minId}
              inputMode="numeric"
              value={minImpressions}
              onChange={(e) => setMinImpressions(e.target.value)}
              placeholder={String(GSC_DEFAULTS.minImpressions)}
              className="pointer-coarse:h-10"
            />
            <p className="text-xs text-muted-foreground">Au moins {bounds.minImpressions.min}.</p>
          </div>
          <div className="space-y-1 sm:col-span-3">
            <label htmlFor={tagsId} className="text-xs text-muted-foreground">
              Étiquettes à ajouter aux mots-clés importés (facultatif)
            </label>
            <Input id={tagsId} value={tags} onChange={(e) => setTags(e.target.value)} className="pointer-coarse:h-10" />
          </div>
        </div>
      </details>
      {error ? (
        <p id={gscErrorId} role="alert" className="text-xs text-urgent">
          {error}
        </p>
      ) : null}
      {!full ? <CostNote lines={gscAddCostLines(budget, { limit, defaultLimit: GSC_DEFAULTS.limit, tracked, maxKeywords })} /> : null}
      <Button type="button" variant="outline" onClick={() => void send()} disabled={busy !== null || full} aria-describedby={error ? gscErrorId : undefined}>
        {busy === "gsc" ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Search data-icon="inline-start" />} Importer depuis Search Console
      </Button>
      {full ? <p className="text-xs text-muted-foreground">Le plafond de {maxKeywords} mots-clés est atteint : retirez-en avant d&apos;en importer.</p> : null}
      {result ? (
        <div role="status" className="space-y-2 rounded-lg border border-border bg-background/60 p-3">
          <p className="text-sm font-medium">{result.candidates === 0 ? gscHeadline(result, maxKeywords) : `${result.candidates} requêtes candidates, ${result.selected} retenues.`}</p>
          {result.candidates > 0 ? <AddReportView report={result.report} maxKeywords={maxKeywords} /> : null}
          <Button type="button" variant="ghost" size="sm" onClick={() => setResult(null)}>
            Fermer le rapport
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Panneau « Gérer les mots-clés » : compteur, bouton principal, ajout, import de fichier, import Search Console. À ne pas afficher sur un site archivé.
 * `trackedPlaces` : tous les mots-clés suivis du site avec leur lieu ; `budget` : budget du mois, pour annoncer le coût d'un ajout.
 */
export function ManagePanel({
  siteId,
  tracked,
  maxKeywords,
  trackedPlaces,
  sitePlace,
  budget,
  defaultOpen,
}: {
  siteId: string;
  tracked: number;
  maxKeywords: number;
  trackedPlaces: TrackedKeywordPlace[];
  /** Lieu du site avec son article (« la Côte d'Ivoire »). */
  sitePlace?: string;
  budget: AddCostBudget;
  defaultOpen: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  return (
    <section id="gerer-les-mots-cles" aria-label="Gérer les mots-clés" className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="type-section-title">Gérer les mots-clés</h2>
          <p className="text-sm text-muted-foreground tabular-nums">{trackedCountLabel(tracked, maxKeywords)}</p>
        </div>
        <Button type="button" variant={open ? "outline" : "default"} aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)}>
          {open ? "Replier" : "Ajouter des mots-clés"}
        </Button>
      </div>
      {open ? (
        <div id={panelId} className="grid gap-6 border-t border-border pt-4 lg:grid-cols-2">
          <AddForm siteId={siteId} tracked={tracked} maxKeywords={maxKeywords} trackedPlaces={trackedPlaces} sitePlace={sitePlace} budget={budget} />
          <ImportForm siteId={siteId} tracked={tracked} maxKeywords={maxKeywords} />
          <GscImport siteId={siteId} tracked={tracked} maxKeywords={maxKeywords} budget={budget} />
        </div>
      ) : null}
    </section>
  );
}
