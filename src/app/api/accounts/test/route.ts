import { testImapInput } from "@/lib/email/accounts";
import { describeMailError } from "@/lib/email/errors";
import { apiHandler, HttpError, readJson } from "@/lib/http";
import { imapAccountSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/** « Tester la connexion » : vérifie IMAP (et SMTP) avec les valeurs du formulaire, sans rien enregistrer. */
export const POST = apiHandler(async (req: Request) => {
  const input = imapAccountSchema.parse(await readJson(req));
  try {
    const { unseen } = await testImapInput(input);
    return Response.json({ ok: true, unseen });
  } catch (err) {
    throw new HttpError(422, describeMailError(err));
  }
});
