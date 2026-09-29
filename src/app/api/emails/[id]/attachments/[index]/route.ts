import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { createProviderFor } from "@/lib/email/accounts";
import { describeMailError } from "@/lib/email/errors";
import type { AttachmentMeta } from "@/lib/email/types";
import { apiHandler, HttpError, notFound } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Télécharge une pièce jointe À LA DEMANDE depuis Gmail / le serveur IMAP (jamais stockée ici).
 * Toujours servie en téléchargement (`attachment`), sans exécution ni affichage dans le navigateur.
 */
export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/emails/[id]/attachments/[index]">) => {
  const { id, index } = await ctx.params;
  const email = await prisma.email.findUnique({ where: { id }, include: { account: true } });
  if (!email) throw notFound("Email");

  const list = Array.isArray(email.attachments) ? (email.attachments as unknown as AttachmentMeta[]) : [];
  const attachment = list[Number(index)];
  if (!attachment || !Number.isInteger(Number(index))) throw notFound("Pièce jointe");

  let data: Buffer;
  try {
    data = await createProviderFor(email.account).downloadAttachment(email.remoteId, attachment);
  } catch (err) {
    throw new HttpError(502, `Téléchargement impossible : ${describeMailError(err)}`);
  }

  // Nom de fichier sûr dans l'en-tête (RFC 5987) : pas de guillemets ni de retours à la ligne injectables.
  const safeName = attachment.filename.replace(/[\r\n"\\]/g, "_");
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(data.length),
      "Content-Disposition": `attachment; filename="${safeName.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(attachment.filename)}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "Cache-Control": "private, no-store",
    },
  });
});
