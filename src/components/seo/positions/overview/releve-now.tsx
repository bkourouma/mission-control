"use client";

import { Gauge, Loader2 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { plainServerMessage } from "@/components/seo/rank/plain-message";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { ON_DEMAND_MAX_KEYWORDS, type OnDemandResponse, type ReleveRun, type RelevesState } from "@/lib/seo/rank-releve-types";
import { RANK_DEVICE_LABELS, type RankDevice } from "@/lib/seo/rank-types";
import { releveErrorMessage, requestReleve } from "./releve-api";
import {
  estimateLine,
  formatDateTimeFr,
  formatUsd,
  keywordLastCheckedLabel,
  NOT_CONFIGURED_MESSAGE,
  refusalLabel,
  runStatusLabel,
  runStatusShort,
  selectionLimitMessage,
  toggleSelection,
  unitCostLine,
  unitCostUsd,
} from "./releve-logic";

const SEARCH_THRESHOLD = 8;
const DRY_RUN_DELAY_MS = 400;
const DEVICES: RankDevice[] = ["mobile", "desktop"];

/** Détail d'une demande : état, puis le détail par mot-clé dans un repli. */
export function RunView({ run }: { run: ReleveRun }) {
  const failed = run.status === "failed" || run.status === "partial";
  return (
    <div className="space-y-1 rounded-lg border border-border bg-background/60 p-3 text-sm" aria-live="polite">
      <p className={failed ? "text-urgent" : undefined}>
        <span className="font-medium">
          Relevé {RANK_DEVICE_LABELS[run.device].toLowerCase()} du {formatDateTimeFr(run.requestedAt)}
        </span>{" "}
        ·{" "}
        {run.status === "running" ? (
          <span className="inline-flex items-center gap-1">
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> {plainServerMessage(runStatusLabel(run))}
          </span>
        ) : (
          <span>
            <span className="sr-only">{runStatusShort(run.status)} : </span>
            {plainServerMessage(runStatusLabel(run))}
          </span>
        )}
      </p>
      {run.items.length > 0 ? (
        <details className="text-xs">
          <summary className="cursor-pointer py-1 text-muted-foreground pointer-coarse:py-2.5">Détail par mot-clé ({run.items.length})</summary>
          <ul className="mt-1 space-y-0.5">
            {run.items.map((item) => (
              <li key={item.keywordId} className={`break-words ${item.state === "failed" ? "text-urgent" : ""}`}>
                {item.query} ·{" "}
                {item.state === "running"
                  ? `en cours…${item.message ? ` (dernière tentative : ${plainServerMessage(item.message)})` : ""}`
                  : item.state === "done"
                    ? `terminé${item.checkedAt ? ` le ${formatDateTimeFr(item.checkedAt)}` : ""}${item.message ? ` · ${plainServerMessage(item.message)}` : ""}`
                    : `échec : ${plainServerMessage(item.message ?? "raison inconnue")}`}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/** Bouton « Relever maintenant » : choix de l'appareil et des mots-clés, estimation (dry-run), confirmation, suivi de la demande. */
export function ReleveNow({ siteId, state, onLaunched }: { siteId: string; state: RelevesState | null; onLaunched: () => void }) {
  const panelId = useId();
  const deviceName = useId();
  const searchId = useId();
  const [open, setOpen] = useState(false);
  const [device, setDevice] = useState<RankDevice>("mobile");
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [estimate, setEstimate] = useState<OnDemandResponse | null>(null);
  const [estimateError, setEstimateError] = useState<string | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [sending, setSending] = useState(false);
  const [launchedId, setLaunchedId] = useState<string | null>(null);
  const seq = useRef(0);

  const configured = state?.configured ?? false;
  const paused = state?.budget.paused ?? false;
  const keywords = useMemo(() => state?.keywords ?? [], [state?.keywords]);
  const known = useMemo(() => new Set(keywords.map((k) => k.id)), [keywords]);
  // Une sélection ne garde que des mots-clés encore suivis (la liste peut changer au rafraîchissement).
  const effective = useMemo(() => selected.filter((id) => known.has(id)), [selected, known]);
  const atLimit = effective.length >= ON_DEMAND_MAX_KEYWORDS;
  const canEstimate = open && configured && effective.length > 0;
  const key = `${device}|${effective.join(",")}`;

  useEffect(() => {
    if (!canEstimate) return;
    const mine = ++seq.current;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setEstimating(true);
      try {
        const res = await requestReleve(siteId, { keywordIds: effective, device, dryRun: true }, controller.signal);
        if (mine !== seq.current) return;
        setEstimate(res);
        setEstimateError(null);
      } catch (err) {
        if (mine !== seq.current || controller.signal.aborted) return;
        setEstimate(null);
        setEstimateError(plainServerMessage(releveErrorMessage(err)));
      } finally {
        if (mine === seq.current) setEstimating(false);
      }
    }, DRY_RUN_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // `key` résume (appareil, sélection) ; `effective` en découle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteId, key, canEstimate]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? keywords.filter((k) => k.query.toLowerCase().includes(q)) : keywords;
  }, [keywords, search]);

  const visibleEstimate = canEstimate ? estimate : null;
  const accepted = visibleEstimate?.accepted.length ?? 0;
  const refused = visibleEstimate?.refused ?? [];
  const budget = visibleEstimate?.budget ?? state?.budget ?? null;
  const unit = unitCostUsd(state?.unitCostUsd);
  const run = state?.runs.find((r) => r.id === launchedId || r.status === "running") ?? null;
  const canLaunch = configured && !paused && !sending && !estimating && accepted > 0 && !estimateError;

  async function launch() {
    if (!canLaunch) return;
    setSending(true);
    try {
      const res = await requestReleve(siteId, { keywordIds: effective, device });
      if (res.launched) {
        toast.success(plainServerMessage(res.message || "Relevé lancé : le résultat arrive dans quelques minutes."));
        setLaunchedId(res.runId);
        setSelected([]);
        setEstimate(null);
      } else {
        toast.error(plainServerMessage(res.message || "Aucun relevé n'a été lancé."));
      }
      onLaunched();
    } catch (err) {
      toast.error(plainServerMessage(releveErrorMessage(err)));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)}>
          <Gauge data-icon="inline-start" /> Relever maintenant
        </Button>
        <InfoTip
          label="Relever maintenant"
          text="Relève tout de suite la position des mots-clés choisis (10 au plus). Le relevé part dans la file standard du service de relevé : le résultat arrive en quelques minutes, sans option prioritaire facturée double."
        />
      </div>
      {run ? <RunView run={run} /> : null}
      {open ? (
        <div id={panelId} className="space-y-3 rounded-lg border border-border bg-background/60 p-3">
          {!state ? (
            <p className="text-sm text-muted-foreground" aria-live="polite">
              Chargement de l&apos;état des relevés…
            </p>
          ) : (
            <>
              {configured && paused ? (
                <p role="status" className="text-sm text-urgent">
                  Plafond mensuel atteint
                  {budget ? ` (${formatUsd(budget.spentUsd)} dépensés sur ${formatUsd(budget.capUsd)} ce mois-ci)` : ""}.
                </p>
              ) : null}
              <fieldset className="space-y-1">
                <legend className="text-xs text-muted-foreground">Appareil</legend>
                <div className="flex flex-wrap gap-4">
                  {DEVICES.map((d) => (
                    <label key={d} className="flex cursor-pointer items-center gap-2 py-1 text-sm pointer-coarse:py-2.5">
                      <input type="radio" name={deviceName} value={d} checked={device === d} onChange={() => setDevice(d)} className="size-4 accent-primary" />
                      {RANK_DEVICE_LABELS[d]}
                    </label>
                  ))}
                </div>
              </fieldset>
              {keywords.length > SEARCH_THRESHOLD ? (
                <div className="space-y-1">
                  <label htmlFor={searchId} className="text-xs text-muted-foreground">
                    Chercher un mot-clé
                  </label>
                  <Input id={searchId} value={search} onChange={(e) => setSearch(e.target.value)} className="pointer-coarse:h-10" />
                </div>
              ) : null}
              <div>
                <p className="mb-1 text-xs text-muted-foreground">
                  Mots-clés à relever ({effective.length} sur {ON_DEMAND_MAX_KEYWORDS} au plus)
                </p>
                {shown.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{keywords.length === 0 ? "Aucun mot-clé suivi." : "Aucun mot-clé ne correspond à cette recherche."}</p>
                ) : (
                  <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-md border border-border">
                    {shown.map((k) => {
                      const checked = effective.includes(k.id);
                      const blocked = !k.hasPlace || (!checked && atLimit);
                      const labelId = `${panelId}-${k.id}`;
                      return (
                        <li key={k.id} className={`flex items-start gap-3 px-3 py-2 pointer-coarse:py-3 ${k.hasPlace ? "" : "opacity-60"}`}>
                          <Checkbox
                            aria-labelledby={labelId}
                            checked={checked}
                            disabled={blocked}
                            onCheckedChange={() => setSelected((s) => toggleSelection(s, k.id, ON_DEMAND_MAX_KEYWORDS))}
                            className="mt-0.5"
                          />
                          <span id={labelId} className="min-w-0 text-sm">
                            <span className="break-words">{k.query}</span>
                            <span className="block text-xs text-muted-foreground">{k.hasPlace ? keywordLastCheckedLabel(k, device) : "pays inconnu"}</span>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {atLimit ? (
                  <p className="mt-1 text-xs text-urgent" role="status">
                    {selectionLimitMessage(ON_DEMAND_MAX_KEYWORDS)}
                  </p>
                ) : null}
              </div>
              <div className="space-y-1 text-sm" aria-live="polite">
                {effective.length === 0 ? (
                  <p className="text-muted-foreground">Cochez des mots-clés pour voir le coût estimé. {unitCostLine(unit, budget?.remainingUsd)}</p>
                ) : estimating && !visibleEstimate ? (
                  <p className="flex items-center gap-1.5 text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> Calcul de l&apos;estimation…
                  </p>
                ) : estimateError ? (
                  <p className="text-urgent">{estimateError}</p>
                ) : visibleEstimate ? (
                  <p className="tabular-nums">{estimateLine(accepted, visibleEstimate.estimatedUsd, visibleEstimate.budget.remainingUsd, visibleEstimate.budget.capUsd)}</p>
                ) : (
                  <p className="text-muted-foreground">{unitCostLine(unit, budget?.remainingUsd)}</p>
                )}
                {refused.length > 0 ? (
                  <ul className="space-y-0.5 text-xs text-urgent">
                    {refused.map((r) => (
                      <li key={r.keywordId} className="break-words">
                        Refusé : {r.query ?? "mot-clé inconnu"} ({refusalLabel(r.reason)})
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
              <div className="space-y-2">
                <Button type="button" onClick={() => void launch()} disabled={!canLaunch}>
                  {sending ? <Loader2 className="animate-spin" data-icon="inline-start" /> : null}
                  Lancer le relevé{visibleEstimate && accepted > 0 ? ` (${formatUsd(visibleEstimate.estimatedUsd)})` : ""}
                </Button>
                {!configured ? (
                  <p role="status" className="text-sm text-urgent">
                    {NOT_CONFIGURED_MESSAGE}
                  </p>
                ) : null}
                <p className="text-xs text-muted-foreground">Le résultat arrive en quelques minutes : relevé en file standard, jamais en priorité facturée double.</p>
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
