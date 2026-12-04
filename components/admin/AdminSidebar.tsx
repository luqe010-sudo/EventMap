"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  CalendarDays,
  ChevronsLeft,
  ChevronsRight,
  ClipboardCheck,
  Cpu,
  Hash,
  LayoutDashboard,
  Landmark,
  MapPin,
  Shapes,
  Users
} from "lucide-react";

type NavItem = { href: string; label: string; icon: typeof CalendarDays; badge?: "pending" };

const groups: Array<{ label: string; items: NavItem[] }> = [
  { label: "Przegląd", items: [{ href: "/admin", label: "Pulpit", icon: LayoutDashboard }] },
  {
    label: "Wydarzenia",
    items: [
      { href: "/admin/review", label: "Do zatwierdzenia", icon: ClipboardCheck, badge: "pending" },
      { href: "/admin/events", label: "Wszystkie wydarzenia", icon: CalendarDays }
    ]
  },
  {
    label: "Słowniki",
    items: [
      { href: "/admin/organizers", label: "Organizatorzy", icon: Users },
      { href: "/admin/locations", label: "Lokalizacje", icon: MapPin },
      { href: "/admin/categories", label: "Kategorie", icon: Shapes },
      { href: "/admin/tags", label: "Tagi", icon: Hash },
      { href: "/admin/cities", label: "Miasta SEO", icon: Landmark }
    ]
  },
  { label: "System", items: [{ href: "/admin/engine", label: "Event Engine", icon: Cpu }] }
];

const STORAGE_KEY = "adm-sidebar-collapsed";

export default function AdminSidebar({ pendingCount }: { pendingCount: number | null }) {
  const pathname = usePathname() ?? "";
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    let stored: string | null = null;
    try { stored = localStorage.getItem(STORAGE_KEY); } catch { /* storage unavailable */ }
    // Without a saved choice, narrower desktops start with the icon rail to give tables more room.
    setCollapsed(stored ? stored === "1" : window.matchMedia("(min-width: 781px) and (max-width: 1535px)").matches);
  }, []);

  function toggle() {
    setCollapsed((value) => {
      try { localStorage.setItem(STORAGE_KEY, value ? "0" : "1"); } catch { /* storage unavailable */ }
      return !value;
    });
  }

  function isActive(href: string) {
    return href === "/admin" ? pathname === "/admin" : pathname === href || pathname.startsWith(`${href}/`);
  }

  return (
    <aside className="admSidebar" data-collapsed={collapsed ? "true" : undefined} aria-label="Panel admina">
      <div className="admSidebarHead">
        <span className="admSidebarTitle">Panel admina</span>
        <button type="button" className="admSidebarToggle" onClick={toggle} title={collapsed ? "Rozwiń menu" : "Zwiń menu"} aria-label={collapsed ? "Rozwiń menu" : "Zwiń menu"}>
          {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
        </button>
      </div>
      <nav className="admSidebarNav">
        {groups.map((group) => (
          <div key={group.label} className="admSidebarGroup">
            <span className="admSidebarGroupLabel">{group.label}</span>
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = isActive(item.href);
              const badge = item.badge === "pending" && pendingCount ? pendingCount : null;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="admSidebarLink"
                  data-active={active ? "true" : undefined}
                  aria-current={active ? "page" : undefined}
                  title={item.label}
                >
                  <Icon size={18} aria-hidden="true" />
                  <span className="admSidebarLabel">{item.label}</span>
                  {badge ? <span className="admSidebarBadge" aria-label={`${badge} oczekujących`}>{badge > 999 ? "999+" : badge}</span> : null}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
    </aside>
  );
}
