import type { NextRequest } from "next/server";
import { sendReply } from "@/lib/email/send";
import { apiHandler, readJson } from "@/lib/http";
import { replySchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Envoie une réponse (SMTP du compte IMAP, ou API Gmail). Corps : { to, cc, subject, text, includeQuote, markWaiting }. */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/emails/[id]/reply">) => {
  const { id } = await ctx.params;
  const input = replySchema.parse(await readJson(req));
  return Response.json(await sendReply(id, input));
});
