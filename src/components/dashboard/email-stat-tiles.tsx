"use client";

import { CircleAlert, Flame, Mail } from "lucide-react";
import Link from "next/link";
import { StatTile } from "@/components/dashboard/blocks";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useStats } from "@/lib/hooks";

/** Compteurs email du bandeau : non lus (dont urgents) et « nécessite action ». Rafraîchis toutes les 15 s. */
export function EmailStatTiles() {
  const { data, error, refetch } = useStats();
  if (error && !data) {
    return (
      <StatTile label="Emails" icon={<Mail />} className="col-span-2">
        <p role="alert" className="text-sm text-urgent">
          Compteurs indisponibles.
        </p>
        <Button type="button" variant="outline" size="sm" className="mt-2 min-h-10 md:min-h-8" onClick={() => void refetch()}>
          Réessayer
        </Button>
      </StatTile>
    );
  }
  return (
    <>
      <StatTile label="Emails non lus" icon={<Mail />}>
        {data ? (
          <Link href="/inbox?status=unread" aria-label={`Emails non lus : ${data.totalUnread}. Ouvrir la boîte globale`} className="group -m-1 block rounded-md p-1 outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <p className="text-2xl font-semibold tracking-tight tabular-nums group-hover:text-primary">{data.totalUnread}</p>
            <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
              {data.urgentUnread > 0 ? (
                <span className="flex items-center gap-1 font-medium text-urgent">
                  <Flame className="size-3.5" /> {data.urgentUnread} urgent{data.urgentUnread > 1 ? "s" : ""}
                </span>
              ) : (
                `sur ${data.accounts.filter((a) => a.enabled).length} compte${data.accounts.filter((a) => a.enabled).length > 1 ? "s" : ""}`
              )}
            </p>
          </Link>
        ) : (
          <Skeleton className="h-12 w-24" aria-label="Chargement" />
        )}
      </StatTile>
      <StatTile label="À traiter" icon={<CircleAlert />}>
        {data ? (
          <Link href="/inbox?status=needs_action" aria-label={`Emails à traiter : ${data.needsAction}. Ouvrir la liste`} className="group -m-1 block rounded-md p-1 outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <p className="text-2xl font-semibold tracking-tight tabular-nums group-hover:text-primary">{data.needsAction}</p>
            <p className="mt-1 text-xs text-muted-foreground">marqués « nécessite action »</p>
          </Link>
        ) : (
          <Skeleton className="h-12 w-24" />
        )}
      </StatTile>
    </>
  );
}
