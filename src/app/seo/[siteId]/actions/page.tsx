import type { Metadata } from "next";
import { ActionsScreen, actionsTabFromParam } from "@/components/seo/actions/actions-screen";

export const metadata: Metadata = { title: "Actions" };

export default async function SeoActionsPage({ params, searchParams }: PageProps<"/seo/[siteId]/actions">) {
  const [{ siteId }, search] = await Promise.all([params, searchParams]);
  return <ActionsScreen context={{ siteId }} initialTab={actionsTabFromParam(search.onglet)} />;
}
