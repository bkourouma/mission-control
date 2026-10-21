import Link from "next/link";
import { cn } from "@/lib/utils";
import { SHARE_OF_VOICE_INVITE, competitorsSettingsHref } from "./logic";

/** Invitation courte (avec lien vers les paramètres) affichée à la place de la part de voix quand aucun concurrent n'est suivi. */
export function ShareOfVoiceInvite({ siteId, className }: { siteId: string; className?: string }) {
  return (
    <div className={cn("flex min-h-24 flex-col justify-center gap-1 rounded-xl border border-dashed border-border bg-card p-4 text-sm", className)}>
      <p className="font-medium">Part de voix</p>
      <p className="text-muted-foreground">
        <Link href={competitorsSettingsHref(siteId)} className="font-medium text-primary underline underline-offset-2 hover:no-underline">
          {SHARE_OF_VOICE_INVITE}
        </Link>
        .
      </p>
    </div>
  );
}
