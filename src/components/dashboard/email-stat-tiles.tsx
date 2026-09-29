"use client";

import { CircleAlert, Flame, Mail } from "lucide-react";
import Link from "next/link";
import { StatTile } from "@/components/dashboard/blocks";
import { Skeleton } from "@/components/ui/skeleton";
import { useStats } from "@/lib/hooks";

/** Compteurs email du bandeau : non lus (dont urgents) et « nécessite action ». Rafraîchis toutes les 15 s. */
export function EmailStatTiles() {
  const { data } = useStats();
  return (
    <>
      <StatTile label="Emails non lus" icon={<Mail />}>
        {data ? (
          <Link href="/inbox?status=unread" className="group block">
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
          <Skeleton className="h-12 w-24" />
        )}
      </StatTile>
      <StatTile label="À traiter" icon={<CircleAlert />}>
        {data ? (
          <Link href="/inbox?status=needs_action" className="group block">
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
