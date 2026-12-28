"use client";

import { CalendarDays, ChevronRight, Clock, MapPin, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { accord } from "@/components/crm/crm-format";
import { EventFormDialog } from "@/components/crm/event-form";
import { DateTile, EventStatusBadge } from "@/components/crm/event-ui";
import { FunnelBar, Page, PageHeader, SectionTabs, pct } from "@/components/crm/parts";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { FilterBar } from "@/components/ui/toolbar";
import type { EventDto } from "@/lib/crm/dto";
import { useCampaigns, useEvents } from "@/lib/crm-hooks";
import { fullDate } from "@/lib/format";

type When = "upcoming" | "past" | "all";

const normalize = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export function EventsListView({ initialCampaignId = "" }: { initialCampaignId?: string }) {
  const [when, setWhen] = useState<When>("all");
  const [campaignId, setCampaignId] = useState(initialCampaignId);
  const [search, setSearch] = useState("");
  const { data, isPending, isError, isFetching, refetch } = useEvents(when, campaignId || undefined);
  const campaigns = useCampaigns();
  const [formOpen, setFormOpen] = useState(false);

  const all = data?.events ?? [];
  const needle = normalize(search.trim());
  const events = needle ? all.filter((e) => normalize([e.title, e.venueName, e.city, e.productName, e.campaignName].filter(Boolean).join(" ")).includes(needle)) : all;
  const filtered = when !== "all" || campaignId !== "" || needle !== "";

  const reset = () => {
    setWhen("all");
    setCampaignId("");
    setSearch("");
  };

  return (
    <Page wide>
      <PageHeader
        icon={<CalendarDays />}
        title="Événements & Présentations"
        description="Organisez vos présentations, choisissez les invités, envoyez les invitations et pointez les présents le jour J."
        actions={
          <Button onClick={() => setFormOpen(true)}>
            <Plus data-icon="inline-start" /> Nouvel événement
          </Button>
        }
      />

      <SectionTabs label="Navigation Événements" />

      <FilterBar
        collapsible
        activeCount={(when !== "all" ? 1 : 0) + (campaignId ? 1 : 0)}
        search={<Input type="search" aria-label="Rechercher un événement par titre, lieu ou produit" placeholder="Titre, lieu, produit…" value={search} onChange={(e) => setSearch(e.target.value)} />}
        filters={
          <>
            <NativeSelect aria-label="Période" value={when} onChange={(e) => setWhen(e.target.value as When)} className="lg:w-auto">
              <option value="all">Tous les événements</option>
              <option value="upcoming">À venir uniquement</option>
              <option value="past">Passés uniquement</option>
            </NativeSelect>
            <NativeSelect aria-label="Campagne" value={campaignId} onChange={(e) => setCampaignId(e.target.value)} className="lg:w-auto">
              <option value="">Toutes les campagnes</option>
              {(campaigns.data?.campaigns ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          </>
        }
        actions={
          <p className="type-caption text-muted-foreground" role="status" aria-live="polite">
            {data ? `${events.length} événement${events.length > 1 ? "s" : ""}` : ""}
          </p>
        }
      />

      {isPending ? (
        <div className="space-y-3" role="status" aria-label="Chargement des événements">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-36 w-full rounded-xl" />
          ))}
        </div>
      ) : isError && !data ? (
        <ErrorState title="Impossible de charger les événements" onRetry={() => void refetch()} retrying={isFetching} />
      ) : events.length === 0 ? (
        filtered ? (
          <EmptyState
            bordered
            icon={<CalendarDays />}
            title="Aucun événement ne correspond"
            description="Changez la recherche, la période ou la campagne."
            action={
              <Button variant="outline" onClick={reset}>
                Effacer les filtres
              </Button>
            }
          />
        ) : (
          <EmptyState
            bordered
            icon={<CalendarDays />}
            title="Aucun événement pour l'instant"
            description="Créez un événement (lieu et date), ajoutez vos invités depuis le CRM, puis envoyez les invitations."
            action={
              <Button variant="outline" onClick={() => setFormOpen(true)}>
                Créer un événement
              </Button>
            }
          />
        )
      ) : (
        <ul className="space-y-3">
          {events.map((ev) => (
            <li key={ev.id}>
              <EventCard ev={ev} />
            </li>
          ))}
        </ul>
      )}

      <EventFormDialog open={formOpen} onOpenChange={setFormOpen} />
    </Page>
  );
}

function EventCard({ ev }: { ev: EventDto }) {
  return (
    <Link
      href={`/events/${ev.id}`}
      className="group block rounded-xl border border-border bg-card p-4 shadow-xs outline-none transition-colors hover:border-border-strong focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <div className="flex gap-3 sm:gap-4">
        <DateTile iso={ev.startsAt} />
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="type-card-title break-words">{ev.title}</h2>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <EventStatusBadge status={ev.status} />
            <span className="type-caption min-w-0 break-words text-muted-foreground">
              {ev.productName}
              {ev.campaignName ? ` · Campagne : ${ev.campaignName}` : ""}
            </span>
          </div>
          <div className="type-caption flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Clock className="size-3.5 shrink-0" aria-hidden />
              {fullDate(ev.startsAt)}
            </span>
            <span className="flex min-w-0 items-center gap-1.5">
              <MapPin className="size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">
                {ev.venueName} {ev.city ? `(${ev.city})` : ""}
              </span>
            </span>
          </div>
          {ev.targetNote && <p className="type-caption break-words text-muted-foreground">Cible : {ev.targetNote}</p>}
        </div>
        <ChevronRight className="size-5 shrink-0 self-center text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
      </div>

      <div className="mt-3 space-y-2 border-t border-border pt-3">
        <dl className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm">
          <Figure label={accord(ev.counts.total, "invité")} value={ev.counts.total} />
          <Figure label={accord(ev.counts.accepted, "confirmé")} value={ev.counts.accepted} />
          <Figure label={accord(ev.counts.attended, "présent")} value={ev.counts.attended} />
          {ev.capacity && <Figure label={accord(ev.capacity, "place")} value={ev.capacity} />}
          <div className="type-caption ml-auto text-muted-foreground">Taux d&apos;acceptation : {pct(ev.counts.acceptanceRate)}</div>
        </dl>
        <FunnelBar counts={ev.counts} />
      </div>
    </Link>
  );
}

function Figure({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-row-reverse items-baseline gap-1">
      <dt className="type-caption text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
