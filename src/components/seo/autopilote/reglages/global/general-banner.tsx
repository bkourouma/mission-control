import Link from "next/link";
import { CircleCheck, OctagonX, TriangleAlert } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { GENERAL_STATE_TITLES, generalStateReason, generalTechnicalDetail } from "../labels";
import { TechnicalDetail } from "../technical-detail";
import type { GeneralState, MergeState } from "../types";
import { bannerAction, bannerTone, type ImmediateAction } from "./logic";

const TONE_CLASS = {
  ok: "border-ok/50 bg-ok/10",
  danger: "border-urgent/50 bg-urgent/10",
  warning: "border-high/60 bg-high/10",
} as const;

/** Bandeau d'état général, tout en haut : dit clairement si l'autopilote travaille, et offre le gros bouton d'arrêt ou de reprise. */
export function GeneralBanner({
  state,
  mergeState,
  busy = false,
  onAction,
}: {
  state: GeneralState;
  mergeState: MergeState;
  busy?: boolean;
  onAction: (action: ImmediateAction) => void;
}) {
  const tone = bannerTone(state);
  const action = bannerAction(state);
  const Icon = tone === "ok" ? CircleCheck : tone === "danger" ? OctagonX : TriangleAlert;
  return (
    <section role="status" aria-label="État général de l'autopilote" className={cn("space-y-4 rounded-xl border-2 p-4 md:p-5", TONE_CLASS[tone])}>
      <div className="flex min-w-0 items-start gap-3">
        <Icon className={cn("mt-0.5 size-6 shrink-0", tone === "ok" ? "text-ok" : tone === "danger" ? "text-urgent" : "text-high")} aria-hidden />
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{GENERAL_STATE_TITLES[state]}</h2>
          <p className="mt-1 max-w-prose break-words text-sm">{generalStateReason(state, mergeState)}</p>
          <TechnicalDetail text={generalTechnicalDetail(state)} />
        </div>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        {action === "cut" && (
          <Button type="button" variant="destructive" size="lg" className="h-11 w-full text-base sm:w-auto sm:px-5" disabled={busy} onClick={() => onAction("cut")}>
            Tout couper
          </Button>
        )}
        {action === "relight" && (
          <Button type="button" size="lg" className="h-11 w-full text-base sm:w-auto sm:px-5" disabled={busy} onClick={() => onAction("relight")}>
            Rallumer l&apos;autopilote
          </Button>
        )}
        <Link href="/seo/autopilote" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-11 w-full sm:w-auto sm:px-4")}>
          Voir le journal des actions
        </Link>
      </div>
    </section>
  );
}
