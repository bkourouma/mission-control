import { TriangleAlert } from "lucide-react";
import { RANK_METHOD_WARNING } from "@/lib/seo/rank-method";

/** Avertissement au-dessus de variations qui encadrent la rupture de méthode des relevés ; rien sinon. */
export function RankMethodBreakNotice({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <p role="status" className="flex items-start gap-2 rounded-lg border border-high/40 bg-high/10 px-3 py-2 text-sm">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{RANK_METHOD_WARNING}</span>
    </p>
  );
}
