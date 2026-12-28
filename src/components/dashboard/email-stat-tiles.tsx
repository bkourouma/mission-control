"use client";

import { CircleAlert, Flame, Mail } from "lucide-react";
import { ErrorState } from "@/components/ui/error-state";
import { StatCard } from "@/components/ui/stat-card";
import { useStats } from "@/lib/hooks";

/** Compteurs email : non lus (dont urgents) et « nécessite action ». Rafraîchis toutes les 15 s. */
export function EmailStatTiles() {
  const { data, error, refetch } = useStats();
  if (error && !data) {
    return <ErrorState title="Compteurs d'emails indisponibles" onRetry={() => void refetch()} className="col-span-2 py-4" />;
  }
  const enabled = data?.accounts.filter((a) => a.enabled).length ?? 0;
  return (
    <>
      <StatCard
        label="Emails non lus"
        icon={<Mail />}
        href="/inbox?status=unread"
        loading={!data}
        value={data?.totalUnread.toLocaleString("fr-FR")}
        hint={
          data &&
          (data.urgentUnread > 0 ? (
            <span className="flex items-center gap-1 font-medium text-urgent">
              <Flame className="size-3.5" aria-hidden /> {data.urgentUnread} urgent{data.urgentUnread > 1 ? "s" : ""}
            </span>
          ) : (
            `sur ${enabled} compte${enabled > 1 ? "s" : ""}`
          ))
        }
      />
      <StatCard
        label="Emails à traiter"
        icon={<CircleAlert />}
        href="/inbox?status=needs_action"
        loading={!data}
        value={data?.needsAction.toLocaleString("fr-FR")}
        hint="marqués « nécessite action »"
      />
    </>
  );
}
