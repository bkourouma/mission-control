import type { Metadata } from "next";
import { ProjectsOverview } from "@/components/projects/projects-overview";

export const metadata: Metadata = { title: "Projets" };

export default function ProjectsPage() {
  return <ProjectsOverview />;
}
