import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { apiHandler, HttpError, notFound } from "@/lib/http";
import { logActivity } from "@/lib/crm/contacts";
import { GUEST_STATUS_LABEL } from "@/lib/crm/core";

export const dynamic = "force-dynamic";

/**
 * Pointage express par QR Code ou lien de scan le jour J.
 * GET ou POST /api/events/[id]/checkin?token=...
 * Marque l'invité comme ATTENDED et retourne un résumé immédiat.
 */
async function performCheckin(eventId: string, token: string | null) {
  if (!token) throw new HttpError(400, "Jeton d'invitation manquant.");
  const guest = await prisma.eventGuest.findFirst({
    where: { eventId, token },
    include: { contact: true, event: true },
  });
  if (!guest) throw notFound("Invité");

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.eventGuest.update({
      where: { id: guest.id },
      data: {
        status: "ATTENDED",
        attendedAt: now,
        respondedAt: guest.respondedAt ?? now,
      },
    });
    await logActivity(
      tx,
      guest.contactId,
      "ATTENDANCE",
      `${guest.event.title} : pointé présent le jour J (Scan QR Code)`,
      eventId
    );
  });

  return {
    ok: true,
    message: `${guest.contact.firstName} ${guest.contact.lastName ?? ""} pointé(e) PRÉSENT(E) !`,
    guest: {
      name: `${guest.contact.firstName} ${guest.contact.lastName ?? ""}`.trim(),
      company: guest.contact.company,
      companions: guest.companions,
      status: "ATTENDED",
    },
  };
}

export const GET = apiHandler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const token = req.nextUrl.searchParams.get("token");
  const res = await performCheckin(id, token);

  // Si accédé directement depuis le navigateur du smartphone, afficher une page simple et claire
  const accept = req.headers.get("accept") ?? "";
  if (accept.includes("text/html")) {
    return new Response(
      `<!DOCTYPE html>
      <html lang="fr">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Pointage Réussi</title>
        <style>
          body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 20px; text-align: center; }
          .card { background: #1e293b; border: 1px solid #334155; border-radius: 20px; padding: 32px 24px; max-width: 420px; width: 100%; box-shadow: 0 20px 25px -5px rgba(0,0,0,0.5); }
          .badge { display: inline-block; background: #10b981; color: #042f2e; font-weight: 700; font-size: 14px; padding: 6px 14px; border-radius: 9999px; text-transform: uppercase; margin-bottom: 16px; }
          h1 { margin: 0 0 8px 0; font-size: 24px; font-weight: 700; color: #f8fafc; }
          p { margin: 4px 0; color: #94a3b8; font-size: 15px; }
          .btn { display: inline-block; margin-top: 24px; background: #3b82f6; color: white; text-decoration: none; padding: 10px 20px; border-radius: 10px; font-weight: 600; font-size: 14px; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="badge">✓ Validé Présent</div>
          <h1>${res.guest.name}</h1>
          ${res.guest.company ? `<p><strong>Entreprise :</strong> ${res.guest.company}</p>` : ""}
          ${res.guest.companions > 0 ? `<p>Accompagné de +${res.guest.companions} personne(s)</p>` : ""}
          <a href="/events/${id}" class="btn">Voir l'événement</a>
        </div>
      </body>
      </html>`,
      { headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }

  return Response.json(res);
});

export const POST = apiHandler(async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const token = req.nextUrl.searchParams.get("token");
  return Response.json(await performCheckin(id, token));
});
