import type { Metadata } from "next";
import { UnifiedInbox } from "@/components/email/unified-inbox";
import type { EmailStatusFilter } from "@/lib/types";

export const metadata: Metadata = { title: "Boîte globale", description: "Tous tes emails, tous comptes confondus, au même endroit." };

const STATUSES: EmailStatusFilter[] = ["all", "unread", "read", "needs_action", "waiting"];

/**
 * /inbox?status=unread&account=<id>&open=<emailId> — permet aux liens de l'accueil d'arriver déjà filtrés.
 * (Pas de <Suspense> ici : il ferait hydrater la boîte APRÈS la barre latérale, qui a déjà rempli le cache de
 * compteurs partagé → le premier rendu client différerait du HTML serveur.)
 */
export default async function InboxPage({ searchParams }: PageProps<"/inbox">) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const status = one(sp.status) as EmailStatusFilter | undefined;
  return (
    <UnifiedInbox
      initial={{
        status: status && STATUSES.includes(status) ? status : undefined,
        accountId: one(sp.account),
        open: one(sp.open),
      }}
    />
  );
}
