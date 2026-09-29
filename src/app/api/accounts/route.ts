import { after } from "next/server";
import { prisma } from "@/lib/db";
import { createImapAccount, toAccountDto } from "@/lib/email/accounts";
import { describeMailError } from "@/lib/email/errors";
import { syncAccount } from "@/lib/email/sync";
import { apiHandler, HttpError, readJson } from "@/lib/http";
import { imapAccountSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

export const GET = apiHandler(async () => {
  const accounts = await prisma.account.findMany({ orderBy: { createdAt: "asc" } });
  return Response.json(accounts.map(toAccountDto));
});

/** Ajoute un compte IMAP : teste la connexion, chiffre le mot de passe, lance une première synchro. */
export const POST = apiHandler(async (req: Request) => {
  const input = imapAccountSchema.parse(await readJson(req));
  let account;
  try {
    account = await createImapAccount(input);
  } catch (err) {
    throw new HttpError(422, describeMailError(err));
  }
  after(() => syncAccount(account.id)); // synchro initiale en tâche de fond
  return Response.json(toAccountDto(account), { status: 201 });
});
