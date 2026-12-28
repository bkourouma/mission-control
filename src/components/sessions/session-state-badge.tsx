import { CircleCheck, CircleDashed, CircleHelp, CircleSlash, GitBranch, GitMerge, GitPullRequest, GitPullRequestClosed, Loader2, Radio } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { CLOUD_STATE_META, LOCAL_STATE_META } from "@/lib/claude-session-state";
import type { SessionDto } from "@/lib/types";
import { cn } from "@/lib/utils";

const LOCAL_ICON = { WORKING: Loader2, IDLE: CircleCheck, ENDED: CircleSlash, OFFLINE: CircleHelp } as const;
const CLOUD_ICON = { RECENT: Radio, OPEN_PR: GitPullRequest, MERGED: GitMerge, CLOSED: GitPullRequestClosed, BRANCH: GitBranch } as const;
const VARIANT = { WORKING: "warning", IDLE: "success", ENDED: "secondary", OFFLINE: "outline", RECENT: "warning", OPEN_PR: "success", MERGED: "secondary", CLOSED: "secondary", BRANCH: "secondary" } as const;

/** État d'une session : texte + icône (la couleur seule ne suffit pas à le comprendre). */
export function SessionStateBadge({ session, className }: { session: Pick<SessionDto, "localState" | "cloudState">; className?: string }) {
  const meta = session.localState ? LOCAL_STATE_META[session.localState] : session.cloudState ? CLOUD_STATE_META[session.cloudState] : null;
  const Icon = session.localState ? LOCAL_ICON[session.localState] : session.cloudState ? CLOUD_ICON[session.cloudState] : CircleDashed;
  const state = session.localState ?? session.cloudState;
  if (!meta || !state) return null;
  return (
    <Badge title={meta.hint} variant={VARIANT[state]} className={className}>
      <Icon className={cn(session.localState === "WORKING" && "animate-spin motion-reduce:animate-none")} aria-hidden />
      {meta.label}
    </Badge>
  );
}
