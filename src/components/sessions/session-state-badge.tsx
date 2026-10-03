import { CircleCheck, CircleDashed, CircleHelp, CircleSlash, GitBranch, GitMerge, GitPullRequest, GitPullRequestClosed, Loader2, Radio } from "lucide-react";
import { CLOUD_STATE_META, LOCAL_STATE_META } from "@/lib/claude-session-state";
import type { SessionDto } from "@/lib/types";
import { cn } from "@/lib/utils";

const LOCAL_ICON = { WORKING: Loader2, IDLE: CircleCheck, ENDED: CircleSlash, OFFLINE: CircleHelp } as const;
const CLOUD_ICON = { RECENT: Radio, OPEN_PR: GitPullRequest, MERGED: GitMerge, CLOSED: GitPullRequestClosed, BRANCH: GitBranch } as const;

/** État d'une session : texte + icône (la couleur seule ne suffit pas à le comprendre). */
export function SessionStateBadge({ session, className }: { session: Pick<SessionDto, "localState" | "cloudState">; className?: string }) {
  const meta = session.localState ? LOCAL_STATE_META[session.localState] : session.cloudState ? CLOUD_STATE_META[session.cloudState] : null;
  const Icon = session.localState ? LOCAL_ICON[session.localState] : session.cloudState ? CLOUD_ICON[session.cloudState] : CircleDashed;
  if (!meta) return null;
  return (
    <span title={meta.hint} className={cn("inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", meta.cls, className)}>
      <Icon className={cn("size-3.5", session.localState === "WORKING" && "animate-spin")} aria-hidden />
      {meta.label}
    </span>
  );
}
