"use client";

import { elementActions } from "@/components/element-actions";
import { useElementBusy, useElementSheet, useMounted } from "@/components/use-element-actions";
import { Loader2, Trash2 } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { PlacesChange, PositionValue, FeatureChips } from "@/components/seo/rank/cells";
import { pageLabel } from "@/components/seo/rank/url-text";
import { formatCount } from "@/components/seo/ui/format";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { OverviewRow } from "@/lib/seo/rank-metrics-types";
import type { RankDevice } from "@/lib/seo/rank-types";
import { Top10Panel } from "../top10/top10-panel";
import { VARIATION_LABELS } from "@/lib/seo/rank-filters";
import { normalizePage, normalizeTags } from "@/lib/seo/rank-keywords-import";
import { deleteKeyword, getKeywordPlace, keywordsErrorMessage, patchKeyword } from "./keywords-api";
import { comparedToLabel, competitorNote, competitorPosition, devicesText, intentLabel, keywordDescription, targetPageLabel } from "./logic";
import { useKeywordRunner } from "./use-keyword-runner";

const CPC = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm break-words">{children}</dd>
    </div>
  );
}

const dash = <span className="text-muted-foreground">—</span>;

const MAX_CITY_LENGTH = 120;

/** Ville à afficher dans le champ depuis le libellé enregistré (« Abidjan, Côte d'Ivoire » -> « Abidjan »). */
function cityFromLabel(label: string): string {
  const parts = label.split(",").map((p) => p.trim()).filter(Boolean);
  return (parts.length > 1 ? parts.slice(0, -1) : parts).join(", ");
}

/** Fiche d'un mot-clé : toutes les colonnes (utile sur téléphone), et, hors site archivé, modification des étiquettes et de la page cible, retrait. */
export function KeywordDialog({
  row,
  siteId,
  competitors,
  readOnly,
  onClose,
  device,
  asOf,
}: {
  device?: RankDevice;
  asOf?: string;
  row: OverviewRow | null;
  siteId: string;
  competitors: { domain: string; name: string | null }[];
  readOnly: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog open={row !== null} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      {row ? <Contenu key={row.keywordId} row={row} device={device} asOf={asOf} siteId={siteId} competitors={competitors} readOnly={readOnly} onClose={onClose} /> : null}
    </Dialog>
  );
}

type Onglet = "details" | "top10";

/** Contenu du dialogue : garde l'onglet actif (remis sur « Détails » à chaque mot-clé) pour élargir le dialogue sur « Top 10 ». */
function Contenu(props: { row: OverviewRow; device?: RankDevice; asOf?: string; siteId: string; competitors: { domain: string; name: string | null }[]; readOnly: boolean; onClose: () => void }) {
  const [onglet, setOnglet] = useState<Onglet>("details");
  return (
    <DialogContent className={`max-h-[90vh] grid-cols-[minmax(0,1fr)] overflow-y-auto ${onglet === "top10" ? "sm:max-w-3xl" : "sm:max-w-lg"}`}>
      <Body {...props} onglet={onglet} onOnglet={setOnglet} />
    </DialogContent>
  );
}

function Body({ row, device, asOf, siteId, competitors, readOnly, onClose, onglet, onOnglet }: { onglet: Onglet; onOnglet: (o: Onglet) => void; row: OverviewRow; device?: RankDevice; asOf?: string; siteId: string; competitors: { domain: string; name: string | null }[]; readOnly: boolean; onClose: () => void }) {
  const tagsId = useId();
  const pageId = useId();
  const pageErrorId = useId();
  const cityId = useId();
  const cityHelpId = useId();
  const { busy, run, confirmed } = useKeywordRunner();
  const key = `keyword:${row.keywordId}`;
  const removing = useElementBusy(key);
  useElementSheet(key, onClose);
  const mounted = useMounted();
  const [tags, setTags] = useState(row.tags.join(", "));
  const [page, setPage] = useState(row.targetPage ?? "");
  const [city, setCity] = useState("");
  const [cityTouched, setCityTouched] = useState(false);
  /** Lieu propre du mot-clé quand il diffère du lieu du site (libellé), null sinon ; `loading` tant que le serveur n'a pas répondu. */
  const [place, setPlace] = useState<{ state: "loading" } | { state: "error"; message: string } | { state: "ready"; label: string | null }>({ state: "loading" });
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getKeywordPlace(siteId, row.keywordId)
      .then((dto) => {
        if (cancelled) return;
        const custom = dto.locationCode !== null && dto.locationCode !== dto.siteLocationCode;
        const label = custom ? dto.locationLabel?.trim() || `Lieu ${dto.locationCode}` : null;
        setPlace({ state: "ready", label });
        setCity((current) => (current === "" ? (label ? cityFromLabel(label) : "") : current));
      })
      .catch((err) => {
        if (!cancelled) setPlace({ state: "error", message: keywordsErrorMessage(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [siteId, row.keywordId]);

  async function save() {
    const normalizedPage = normalizePage(page);
    if (normalizedPage === "invalid") {
      setFormError("La page cible doit être une adresse complète (https://…) ou un chemin commençant par « / ».");
      return;
    }
    const cityName = city.replace(/\s+/g, " ").trim();
    if (cityName.length > MAX_CITY_LENGTH) {
      setFormError(`Le nom de la ville compte ${MAX_CITY_LENGTH} caractères au plus.`);
      return;
    }
    setFormError(null);
    // La ville n'est envoyée que si elle a été modifiée : sinon le lieu enregistré reste tel quel. Vide = lieu du site.
    const ok = await run(
      "save",
      () => patchKeyword(siteId, row.keywordId, { tags: normalizeTags(tags), page: normalizedPage, ...(cityTouched ? { city: cityName } : {}) }),
      "Mot-clé mis à jour",
    );
    // Fiche déjà fermée : ne pas fermer celle qui a pu être ouverte depuis.
    if (ok && mounted.current) onClose();
  }

  async function remove() {
    await confirmed("delete", () => elementActions.run(key, () => deleteKeyword(siteId, row.keywordId)), "Mot-clé retiré");
    elementActions.leave(key); // ferme la fiche de ce mot-clé seulement si elle est affichée
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="text-base break-words">
          {row.query}
          {row.place ? <span className="font-normal text-muted-foreground"> · {row.place}</span> : null}
        </DialogTitle>
        <DialogDescription>{keywordDescription(row, device, asOf)}</DialogDescription>
      </DialogHeader>

      <Tabs value={onglet} onValueChange={(v) => onOnglet(v === "top10" ? "top10" : "details")}>
        <TabsList variant="line" aria-label="Sections de la fiche du mot-clé">
          <TabsTrigger value="details">Détails</TabsTrigger>
          <TabsTrigger value="top10">Top 10</TabsTrigger>
        </TabsList>
        <TabsContent value="details" className="space-y-4">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Detail label="Position">
              <PositionValue position={row.position} checked={row.checked} note={row.positionNote} />
              {devicesText(row, device) ? <span className="mt-0.5 block text-xs text-muted-foreground">{devicesText(row, device)}</span> : null}
            </Detail>
            <Detail label="Variation">
              {row.places === null && row.kind !== null && row.kind !== "same" ? <span>{VARIATION_LABELS[row.kind]}</span> : <PlacesChange places={row.places} />}
              {comparedToLabel(row, asOf) ? <span className="mt-0.5 block text-xs text-muted-foreground">{comparedToLabel(row, asOf)}</span> : null}
            </Detail>
            <Detail label="Volume mensuel">{row.volume === null ? dash : formatCount(row.volume)}</Detail>
            <Detail label="Difficulté (0-100)">{row.difficulty === null ? dash : formatCount(row.difficulty)}</Detail>
            <Detail label="Intention">{intentLabel(row) ?? dash}</Detail>
            <Detail label="CPC">{row.cpc === null ? dash : `${CPC.format(row.cpc)} $`}</Detail>
            <Detail label="Page classée">{row.url ? <span className="font-mono text-xs break-all">{pageLabel(row.url)}</span> : dash}</Detail>
            {place.state === "ready" && place.label ? <Detail label="Lieu suivi">{place.label}</Detail> : null}
            <Detail label="Page cible">{row.targetPage ? <span className="font-mono text-xs break-all">{targetPageLabel(row)}</span> : targetPageLabel(row)}</Detail>
            <div className="col-span-2">
              <Detail label="Éléments de la page de résultats">
                <FeatureChips features={row.features} own={row.ownFeatures} />
              </Detail>
            </div>
            {competitors.length > 0 ? (
              <div className="col-span-2">
                <Detail label="Concurrents suivis">
                  <ul className="space-y-0.5">
                    {competitors.map((c) => {
                      const p = competitorPosition(row, c.domain);
                      return (
                        <li key={c.domain} className="flex justify-between gap-3 text-sm">
                          <span className="break-all">{c.domain}</span>
                          <span className="shrink-0 tabular-nums">{p ?? competitorNote(row, c.domain) ?? "—"}</span>
                        </li>
                      );
                    })}
                  </ul>
                </Detail>
              </div>
            ) : null}
          </dl>

          {readOnly ? (
            <p className="text-xs text-muted-foreground">Ce site est archivé : aucune modification n&apos;est possible.</p>
          ) : (
            <>
              <form
                className="space-y-3 border-t border-border pt-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void save();
                }}
              >
                <div className="space-y-1">
                  <label htmlFor={tagsId} className="text-xs text-muted-foreground">
                    Étiquettes (séparées par des virgules)
                  </label>
                  <Input id={tagsId} value={tags} onChange={(e) => setTags(e.target.value)} className="pointer-coarse:h-10" />
                </div>
                <div className="space-y-1">
                  <label htmlFor={pageId} className="text-xs text-muted-foreground">
                    Page cible (facultative)
                  </label>
                  <Input id={pageId} value={page} onChange={(e) => setPage(e.target.value)} placeholder="/ma-page ou https://…" aria-invalid={formError ? true : undefined} aria-describedby={formError ? pageErrorId : undefined} className="pointer-coarse:h-10" />
                </div>
                <div className="space-y-1">
                  <label htmlFor={cityId} className="text-xs text-muted-foreground">
                    Ville (facultatif)
                  </label>
                  <Input
                    id={cityId}
                    value={city}
                    onChange={(e) => {
                      setCity(e.target.value);
                      setCityTouched(true);
                    }}
                    maxLength={MAX_CITY_LENGTH + 20}
                    placeholder="Abidjan"
                    disabled={place.state === "loading"}
                    aria-describedby={cityHelpId}
                    className="pointer-coarse:h-10"
                  />
                  <p id={cityHelpId} className="text-xs text-muted-foreground">
                    {place.state === "loading"
                      ? "Chargement du lieu suivi…"
                      : place.state === "error"
                        ? `Le lieu actuel n'a pas pu être lu (${place.message}). Laissez le champ intact pour le conserver.`
                        : "Position suivie dans cette ville du pays du site. Videz le champ pour suivre dans tout le pays."}
                  </p>
                </div>
                {formError ? (
                  <p id={pageErrorId} role="alert" className="text-xs text-urgent">
                    {formError}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={busy !== null}>
                    {busy === "save" ? <Loader2 className="animate-spin" data-icon="inline-start" /> : null} Enregistrer
                  </Button>
                  <Button type="button" variant="ghost" className="ml-auto" aria-haspopup="dialog" disabled={busy !== null} onClick={() => setConfirmingRemoval(true)}>
                    <Trash2 data-icon="inline-start" /> Retirer ce mot-clé
                  </Button>
                </div>
              </form>
              {/* Hors du <form> : les événements du dialogue remonteraient jusqu'à lui par le portail. */}
              <ConfirmDialog
                destructive
                open={confirmingRemoval}
                onOpenChange={setConfirmingRemoval}
                title="Retirer ce mot-clé ?"
                description={`« ${row.query} » ne sera plus suivi ni relevé chaque semaine.`}
                confirmLabel="Retirer le mot-clé"
                errorMessage={(err) => `Le retrait du mot-clé a échoué. ${keywordsErrorMessage(err)}`}
                confirmDisabled={removing}
                onConfirm={remove}
              >
                {removing && (
                  <p role="status" className="type-caption text-muted-foreground">
                    Le retrait de ce mot-clé est en cours.
                  </p>
                )}
              </ConfirmDialog>
            </>
          )}
        </TabsContent>
        <TabsContent value="top10">
          <Top10Panel siteId={siteId} keywordId={row.keywordId} readOnly={readOnly} />
        </TabsContent>
      </Tabs>
    </>
  );
}
