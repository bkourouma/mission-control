"use client";

/**
 * Écran « Journal » du centre de pilotage : historique des exécutions (lancements manuels, automatiques, relances),
 * filtres, rafraîchissement toutes les 15 s et relance des échecs. Le coût « — » = non relevé ; « Gratuit » = action gratuite.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CircleDashed, Loader2, RefreshCw, RotateCcw, ScrollText, XCircle, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/seo/ui/empty-state";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FilterBar } from "@/components/ui/toolbar";
import { cn } from "@/lib/utils";
import type { CentreExecutionDto } from "@/lib/seo/superviseur/centre/types";
import { fetchCentreJournal, lancerCentreAction } from "./api";
import { estNonLivre, messageErreur } from "./centre-erreurs";
import { siteLabel, useCentreSites, type CentreSiteRef } from "./centre-sites";
import {
  ActionInconnueError,
  corpsRelance,
  derniereCoutConnu,
  estActionPayante,
  FILTRES_VIDES,
  filtresActifs,
  filtrerExecutions,
  formatCoutUsd,
  formatDateExecution,
  formatDuree,
  formatHeure,
  libelleActionJournal,
  libelleDeclencheur,
  libelleStatutExecution,
  libelleTentative,
  LIBELLES_DECLENCHEUR,
  LIBELLES_STATUT_EXECUTION,
  LIMITE_INITIALE,
  LIMITE_MAX,
  limiteMaxAtteinte,
  messageResultatRelance,
  optionsFiltres,
  peutRelancer,
  POLL_MS,
  prochainePage,
  tonStatut,
  tronquerMessage,
  type FiltresJournal,
  type TonStatut,
} from "./journal-logic";
import { JournalRelanceDialog } from "./journal-relance-dialog";
import { messageLisible, texteSansReglage } from "../messages-lisibles";
import { creerVerrou } from "../verrou";

/** Sur ordinateur, les listes passent à la ligne au lieu de défiler : toutes restent visibles. */
const FILTRES_A_LA_LIGNE =
  "lg:[&>[data-slot=scroll-row]]:basis-full lg:[&_[data-slot=scroll-row-content]]:w-full lg:[&_[data-slot=scroll-row-content]]:flex-wrap";

const JOURNAL_KEY = ["seo", "superviseur", "centre", "journal"] as const;

const ICONES: Record<TonStatut, LucideIcon> = { succes: CheckCircle2, erreur: XCircle, info: Loader2, neutre: CircleDashed };
const VARIANTES: Record<TonStatut, "success" | "destructive" | "info" | "outline"> = { succes: "success", erreur: "destructive", info: "info", neutre: "outline" };

/** Statut : icône + texte (jamais la couleur seule). */
function StatutBadge({ status }: { status: string }) {
  const ton = tonStatut(status);
  const Icon = ICONES[ton];
  return (
    <Badge variant={VARIANTES[ton]}>
      <Icon className={cn(ton === "info" && "animate-spin motion-reduce:animate-none")} aria-hidden />
      {libelleStatutExecution(status)}
    </Badge>
  );
}

function Message({ message: brut, echec }: { message: string | null; echec: boolean }) {
  const [ouvert, setOuvert] = useState(false);
  if (!brut) return null;
  const message = echec ? messageLisible(brut) : texteSansReglage(brut);
  const { texte, tronque } = tronquerMessage(message, 90);
  return (
    <p className="text-xs break-words text-muted-foreground">
      {ouvert || !tronque ? message : texte}
      {tronque && (
        <Button type="button" variant="link" size="xs" className="ml-1 px-0" aria-expanded={ouvert} onClick={() => setOuvert((o) => !o)}>
          {ouvert ? "Réduire" : "Voir plus"}
        </Button>
      )}
    </p>
  );
}

function Filtre({ id, label, value, onChange, children }: { id: string; label: string; value: string; onChange: (v: string) => void; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)} className="max-w-52">
        {children}
      </NativeSelect>
    </div>
  );
}

export function JournalScreen() {
  const qc = useQueryClient();
  const router = useRouter();
  const sitesQuery = useCentreSites();
  const [verrou] = useState(creerVerrou);
  const sites: CentreSiteRef[] | undefined = sitesQuery.data;
  const [filtres, setFiltres] = useState<FiltresJournal>(FILTRES_VIDES);
  const [limit, setLimit] = useState(LIMITE_INITIALE);
  const [aConfirmer, setAConfirmer] = useState<CentreExecutionDto | null>(null);

  const journal = useQuery({
    queryKey: [...JOURNAL_KEY, filtres.siteId, limit],
    queryFn: () => fetchCentreJournal({ siteId: filtres.siteId || undefined, limit }),
    placeholderData: keepPreviousData,
    retry: false,
    // Pas de sondage tant que le serveur répond « 501 » (journal pas encore en service) ; en arrière-plan, react-query le suspend.
    refetchInterval: (query) => (estNonLivre(query.state.error) ? false : POLL_MS),
    refetchIntervalInBackground: false,
  });

  const executions = useMemo(() => journal.data?.executions ?? [], [journal.data]);
  const visibles = useMemo(() => filtrerExecutions(executions, filtres), [executions, filtres]);
  const options = useMemo(() => optionsFiltres(executions), [executions]);
  // Tous les sites connus restent proposés, même sans ligne chargée.
  const sitesOptions = useMemo(() => {
    const ids = new Set(options.sites);
    if (filtres.siteId) ids.add(filtres.siteId);
    for (const s of sites ?? []) ids.add(s.id);
    return [...ids].sort((a, b) => siteLabel(sites, a).localeCompare(siteLabel(sites, b), "fr"));
  }, [options.sites, sites, filtres.siteId]);

  const relance = useMutation({
    mutationFn: ({ exec, plafond }: { exec: CentreExecutionDto; plafond?: number }) => lancerCentreAction(corpsRelance(exec, plafond)),
    onSuccess: (rep, { exec }) => {
      const msg = messageResultatRelance(rep.resultats[0], siteLabel(sites, exec.siteId));
      if (msg.ton === "succes") toast.success(msg.titre, { description: msg.detail });
      else
        toast.error(msg.titre, {
          description: msg.detail,
          action: msg.versPilotage ? { label: "Ouvrir le Pilotage", onClick: () => router.push("/seo/superviseur") } : undefined,
        });
    },
    onError: (e) => {
      toast.error("La relance n'a pas pu être lancée", { description: e instanceof ActionInconnueError ? e.message : messageErreur(e) });
    },
    onSettled: () => {
      verrou.liberer();
      void qc.invalidateQueries({ queryKey: JOURNAL_KEY });
    },
  });
  const enRelance = relance.isPending ? relance.variables?.exec.id : undefined;

  const majFiltre = (patch: Partial<FiltresJournal>) => {
    setFiltres((f) => ({ ...f, ...patch }));
    if ("siteId" in patch) setLimit(LIMITE_INITIALE);
  };
  const reinitialiser = () => {
    setFiltres(FILTRES_VIDES);
    setLimit(LIMITE_INITIALE);
  };

  /** Seul point d'envoi d'une relance : verrouillé jusqu'à la réponse (libéré par `onSettled`). Faux : rien n'est parti. */
  const relancer = (exec: CentreExecutionDto, plafond?: number): boolean => {
    if (!verrou.prendre()) return false;
    relance.mutate({ exec, plafond });
    return true;
  };

  /** La fenêtre se ferme dès l'envoi : le résultat arrive par message, une absence de réponse ne bloque pas l'écran. */
  const confirmerRelance = (plafond: number) => {
    if (aConfirmer && relancer(aConfirmer, plafond)) setAConfirmer(null);
  };

  const demanderRelance = (exec: CentreExecutionDto) => {
    if (estActionPayante(exec.actionId)) setAConfirmer(exec);
    else relancer(exec);
  };

  const suivante = prochainePage(limit, executions.length);
  const maxAtteint = limiteMaxAtteinte(limit, executions.length);
  const premierChargement = journal.isPending;
  const erreurRafraichissement = journal.isError && journal.data !== undefined;
  const nonLivre = journal.isError && estNonLivre(journal.error);
  const pluriel = (n: number) => (n > 1 ? "s" : "");

  return (
    <section aria-labelledby="journal-titre" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="journal-titre" className="type-section-title">
            Journal des exécutions
          </h2>
          <p className="text-sm text-muted-foreground">À la main, automatiquement ou en relance : les plus récentes en premier.</p>
        </div>
        <div className="flex items-center gap-2">
          <p aria-live="polite" className="text-xs text-muted-foreground">
            {journal.isFetching ? "Actualisation…" : journal.dataUpdatedAt ? `Mis à jour à ${formatHeure(journal.dataUpdatedAt)}` : ""}
          </p>
          <Button type="button" variant="outline" size="sm" disabled={journal.isFetching} onClick={() => void journal.refetch()}>
            <RefreshCw className={cn(journal.isFetching && "animate-spin motion-reduce:animate-none")} aria-hidden />
            Actualiser
          </Button>
        </div>
      </div>

      <FilterBar
        label="Filtres du journal"
        collapsible
        className={FILTRES_A_LA_LIGNE}
        activeCount={Object.values(filtres).filter(Boolean).length}
        filters={
          <>
            <Filtre id="journal-f-site" label="Site" value={filtres.siteId} onChange={(v) => majFiltre({ siteId: v })}>
              <option value="">Tous les sites</option>
              {sitesOptions.map((id) => (
                <option key={id} value={id}>
                  {siteLabel(sites, id)}
                </option>
              ))}
            </Filtre>
            <Filtre id="journal-f-action" label="Action" value={filtres.actionId} onChange={(v) => majFiltre({ actionId: v })}>
              <option value="">Toutes les actions</option>
              {options.actions.map((id) => (
                <option key={id} value={id}>
                  {libelleActionJournal(id)}
                </option>
              ))}
            </Filtre>
            <Filtre id="journal-f-statut" label="Résultat" value={filtres.statut} onChange={(v) => majFiltre({ statut: v })}>
              <option value="">Tous les résultats</option>
              {Object.entries(LIBELLES_STATUT_EXECUTION).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </Filtre>
            <Filtre id="journal-f-decl" label="Origine" value={filtres.declencheur} onChange={(v) => majFiltre({ declencheur: v })}>
              <option value="">Toutes les origines</option>
              {Object.entries(LIBELLES_DECLENCHEUR).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </Filtre>
          </>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p aria-live="polite" className="text-muted-foreground">
          {premierChargement
            ? "Chargement…"
            : `${visibles.length} exécution${pluriel(visibles.length)} affichée${pluriel(visibles.length)} sur ${executions.length} chargée${pluriel(executions.length)}`}
        </p>
        {filtresActifs(filtres) && (
          <Button type="button" variant="ghost" size="sm" onClick={reinitialiser}>
            Réinitialiser les filtres
          </Button>
        )}
      </div>

      {erreurRafraichissement && (
        <Alert
          variant="warning"
          action={
            <Button type="button" variant="outline" size="sm" onClick={() => void journal.refetch()}>
              Réessayer
            </Button>
          }
        >
          Actualisation impossible : {messageErreur(journal.error)} Les données affichées peuvent être anciennes.
        </Alert>
      )}

      {premierChargement ? (
        <div role="status" aria-busy="true" aria-label="Chargement du journal" className="space-y-2">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-20 w-full rounded-lg md:h-12" />
          ))}
        </div>
      ) : journal.isError && journal.data === undefined ? (
        <ErrorState
          title={nonLivre ? "Le journal n'est pas encore en service" : "Impossible de charger le journal"}
          description={nonLivre ? "Cette fonction n'est pas encore disponible sur le serveur. Réessayez plus tard." : messageErreur(journal.error)}
          onRetry={() => void journal.refetch()}
          retrying={journal.isFetching}
        />
      ) : executions.length === 0 && !filtresActifs(filtres) ? (
        <EmptyState
          icon={ScrollText}
          title="Aucune exécution pour le moment"
          description="Dès qu'une action sera lancée (à la main ou automatiquement), elle apparaîtra ici avec son résultat et son coût."
        />
      ) : visibles.length === 0 ? (
        <EmptyState
          title="Aucun résultat"
          description="Aucune exécution chargée ne correspond à ces filtres."
          action={
            <Button type="button" variant="outline" size="sm" onClick={reinitialiser}>
              Réinitialiser les filtres
            </Button>
          }
        />
      ) : (
        <Table mobileCards scrollLabel="Journal des exécutions">
          <TableCaption className="sr-only">Journal des exécutions du centre de pilotage, de la plus récente à la plus ancienne</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Quand</TableHead>
              <TableHead>Site</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Résultat</TableHead>
              <TableHead numeric>Coût</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visibles.map((e) => {
              const nom = siteLabel(sites, e.siteId);
              const duree = formatDuree(e.startedAt, e.finishedAt);
              return (
                <TableRow key={e.id}>
                  <TableCell label="Quand" className="md:align-top md:whitespace-nowrap">
                    <span>
                      {formatDateExecution(e.startedAt)}
                      {duree && <span className="block text-xs text-muted-foreground">Durée : {duree}</span>}
                    </span>
                  </TableCell>
                  <TableCell label="Site" className="font-medium break-words md:max-w-40 md:align-top">
                    {nom}
                  </TableCell>
                  <TableCell label="Action" className="md:align-top">
                    <span>
                      {libelleActionJournal(e.actionId)}
                      <span className="block text-xs text-muted-foreground">
                        {libelleDeclencheur(e.trigger)} · {libelleTentative(e.attempt)} tentative
                      </span>
                    </span>
                  </TableCell>
                  <TableCell label="Résultat" className="md:max-w-80 md:min-w-40 md:align-top">
                    <div className="flex min-w-0 flex-col items-start gap-1 max-md:basis-full">
                      <StatutBadge status={e.status} />
                      <Message message={e.message} echec={e.status === "ECHEC"} />
                      {peutRelancer(e) && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="max-md:w-full"
                          disabled={relance.isPending}
                          aria-label={`Relancer ${libelleActionJournal(e.actionId)} sur ${nom}`}
                          onClick={() => demanderRelance(e)}
                        >
                          {enRelance === e.id ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <RotateCcw aria-hidden />}
                          Relancer{estActionPayante(e.actionId) ? " (payant)" : ""}
                        </Button>
                      )}
                    </div>
                  </TableCell>
                  <TableCell label="Coût" numeric className="md:align-top md:whitespace-nowrap">
                    {formatCoutUsd(e.costUsd, e.actionId)}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      {!premierChargement && executions.length > 0 && (
        <div className="flex flex-col items-center gap-2">
          {suivante !== null && (
            <Button type="button" variant="outline" disabled={journal.isFetching} onClick={() => setLimit(suivante)}>
              {journal.isFetching && <Loader2 className="animate-spin" aria-hidden />}
              Afficher plus (jusqu&apos;à {suivante})
            </Button>
          )}
          {maxAtteint && <p className="text-sm text-muted-foreground">Les {LIMITE_MAX} plus récentes sont affichées.</p>}
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        Le journal se met à jour toutes les {POLL_MS / 1000} secondes. Pour lancer une nouvelle action, ouvrez l&apos;onglet{" "}
        <Link href="/seo/superviseur" className="underline underline-offset-2">
          Pilotage
        </Link>
        .
      </p>

      <JournalRelanceDialog
        busy={relance.isPending}
        cible={
          aConfirmer
            ? {
                key: aConfirmer.id,
                actionId: aConfirmer.actionId,
                siteNom: siteLabel(sites, aConfirmer.siteId),
                coutConnu: derniereCoutConnu(executions, aConfirmer.actionId, aConfirmer.siteId),
              }
            : null
        }
        onCancel={() => setAConfirmer(null)}
        onConfirm={confirmerRelance}
      />
    </section>
  );
}
