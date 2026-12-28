import { Bell, Bot, CalendarDays, FolderKanban, Inbox, LayoutDashboard, MonitorPlay, SearchCheck, Users, UsersRound, type LucideIcon } from "lucide-react";
import type { NavHref } from "./nav-config";

export const NAV_ICONS: Record<NavHref, LucideIcon> = {
  "/": LayoutDashboard,
  "/inbox": Inbox,
  "/alerts": Bell,
  "/projects": FolderKanban,
  "/crm": UsersRound,
  "/events": CalendarDays,
  "/sessions": Bot,
  "/seo": SearchCheck,
  "/youtube": MonitorPlay,
  "/accounts": Users,
};
