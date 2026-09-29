import type { Metadata } from "next";
import { KanbanBoard } from "@/components/projects/kanban-board";

export const metadata: Metadata = { title: "Kanban" };

export default async function ProjectBoardPage({ params }: PageProps<"/projects/[id]">) {
  const { id } = await params;
  return <KanbanBoard projectId={id} />;
}
