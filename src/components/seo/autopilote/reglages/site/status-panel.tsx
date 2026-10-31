import { CircleCheck, CirclePause } from "lucide-react";
import Link from "next/link";
import { TechnicalDetail } from "../technical-detail";
import type { SitePolicyResponse } from "../types";
import { describeMerging, describeWorking } from "./logic";
import type { StateLink } from "./logic";

function ReasonLink({ link }: { link: StateLink }) {
  const cls = "inline-flex min-h-9 items-center font-medium text-primary underline underline-offset-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11";
  return link.href.startsWith("/") ? (
    <Link href={link.href} className={cls}>
      {link.label}
    </Link>
  ) : (
    <a href={link.href} className={cls}>
      {link.label}
    </a>
  );
}

/** État effectif en tête de section : l'autopilote travaille-t-il sur ce site, et les fusions ? */
export function SiteStatusPanel({ data, timeZone }: { data: SitePolicyResponse; timeZone?: string }) {
  const work = describeWorking(data);
  const merge = describeMerging(data, timeZone);
  const WorkIcon = work.working ? CircleCheck : CirclePause;
  const MergeIcon = merge.merging ? CircleCheck : CirclePause;
  return (
    <div role="status" className="space-y-3">
      <div className="flex items-start gap-2.5">
        <WorkIcon className={`mt-0.5 size-5 shrink-0 ${work.working ? "text-primary" : "text-muted-foreground"}`} aria-hidden />
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-semibold">{work.title}</p>
          {work.reasons.map((r) => (
            <div key={r.text} className="space-y-0.5 text-sm text-muted-foreground">
              <p className="break-words">{r.text}</p>
              {r.link && <ReasonLink link={r.link} />}
              <TechnicalDetail text={r.technical} />
            </div>
          ))}
        </div>
      </div>
      <div className="flex items-start gap-2.5">
        <MergeIcon className={`mt-0.5 size-5 shrink-0 ${merge.merging ? "text-primary" : "text-muted-foreground"}`} aria-hidden />
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-semibold">{merge.title}</p>
          {merge.details.map((d) => (
            <p key={d} className="break-words text-sm text-muted-foreground">
              {d}
            </p>
          ))}
          <TechnicalDetail text={merge.technical} />
        </div>
      </div>
    </div>
  );
}
