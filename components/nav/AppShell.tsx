"use client";
// App frame: grouped sidebar (desktop, collapsible to icons), slide-in drawer (mobile), breadcrumbs.
// Groups follow the questions users come with: Today / Catalogue / Understand / Tools.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useI18n } from "@/lib/i18n/client";
import LanguageSwitcher from "@/components/LanguageSwitcher";

type Item = { href: string; key: string; icon: keyof typeof ICONS; badge?: number };
type Group = { key: string; items: Item[] };

// 24x24 stroke icons (lucide-style paths)
const ICONS = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  activity: "M22 12h-4l-3 9L9 3l-3 9H2",
  car: "M5 17h14M6 17v2M18 17v2M3 13l2-6a2 2 0 0 1 1.9-1.4h10.2A2 2 0 0 1 19 7l2 6v4H3zM7.5 13.5h.01M16.5 13.5h.01",
  tag: "M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 7.5h.01",
  archive: "M3 4h18v4H3zM5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4",
  chart: "M3 3v18h18M7 15l4-4 3 3 5-6",
  trend: "M3 17l6-6 4 4 8-8M15 7h6v6",
  bell: "M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0",
  terminal: "M4 17l6-5-6-5M12 19h8",
  database: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  book: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5",
  collapse: "M15 18l-6-6 6-6",
  expand: "M9 18l6-6-6-6",
  menu: "M4 6h16M4 12h16M4 18h16",
  close: "M18 6 6 18M6 6l12 12",
} as const;

function Icon({ name, className = "h-4 w-4" }: { name: keyof typeof ICONS; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`} aria-hidden>
      <path d={ICONS[name]} />
    </svg>
  );
}

export function navGroups(unreadAlerts: number): Group[] {
  return [
    { key: "today", items: [
      { href: "/", key: "nav.overview", icon: "home" },
      { href: "/changes", key: "nav.changes", icon: "activity" },
    ] },
    { key: "catalogue", items: [
      { href: "/brands", key: "nav.brands", icon: "tag" },
      { href: "/cars", key: "nav.cars", icon: "car" },
      { href: "/archive", key: "nav.archive", icon: "archive" },
    ] },
    { key: "understand", items: [
      { href: "/insights", key: "nav.insights", icon: "chart" },
      { href: "/forecasts", key: "nav.forecasts", icon: "trend" },
    ] },
    { key: "tools", items: [
      { href: "/alerts", key: "nav.alerts", icon: "bell", badge: unreadAlerts },
      { href: "/workbench", key: "nav.workbench", icon: "terminal" },
      { href: "/data", key: "nav.data", icon: "database" },
    ] },
  ];
}

const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));

function NavList({ groups, collapsed, onNavigate }: { groups: Group[]; collapsed: boolean; onNavigate?: () => void }) {
  const { t } = useI18n();
  const path = usePathname() ?? "/";
  return (
    <nav className="flex flex-col gap-4" aria-label={t("nav.main")}>
      {groups.map((g) => (
        <div key={g.key}>
          {collapsed
            ? <div className="mx-auto mb-1 h-px w-6 bg-border" />
            : <div className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-muted">{t(`nav.group.${g.key}`)}</div>}
          <ul className="flex flex-col gap-0.5">
            {g.items.map((it) => {
              const active = isActive(path, it.href);
              return (
                <li key={it.href}>
                  <Link
                    href={it.href}
                    onClick={onNavigate}
                    title={collapsed ? t(it.key) : undefined}
                    aria-current={active ? "page" : undefined}
                    className={`relative flex items-center gap-2.5 rounded-md py-1.5 text-sm ${collapsed ? "justify-center px-2" : "px-3"} ${
                      active ? "bg-accent/10 font-medium text-accent" : "text-muted hover:bg-background hover:text-foreground"
                    }`}
                  >
                    <Icon name={it.icon} />
                    {!collapsed && <span className="truncate">{t(it.key)}</span>}
                    {!!it.badge && it.badge > 0 && (
                      <span className={`rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-semibold leading-none text-card tabular ${collapsed ? "absolute -right-0.5 -top-0.5" : "ml-auto"}`}>
                        {it.badge > 99 ? "99+" : it.badge}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function Footer({ collapsed, lastImport, onNavigate }: { collapsed: boolean; lastImport: string | null; onNavigate?: () => void }) {
  const { t } = useI18n();
  const path = usePathname() ?? "/";
  return (
    <div className={`mt-auto flex flex-col gap-2 border-t border-border pt-3 ${collapsed ? "items-center" : ""}`}>
      <Link
        href="/glossary"
        onClick={onNavigate}
        title={collapsed ? t("nav.glossary") : undefined}
        className={`flex items-center gap-2.5 rounded-md py-1.5 text-sm ${collapsed ? "px-2" : "px-3"} ${isActive(path, "/glossary") ? "bg-accent/10 font-medium text-accent" : "text-muted hover:bg-background hover:text-foreground"}`}
      >
        <Icon name="book" />
        {!collapsed && t("nav.glossary")}
      </Link>
      {!collapsed && (
        <div className="flex items-center justify-between gap-2 px-3">
          <LanguageSwitcher />
          {lastImport && (
            <Link href="/data" onClick={onNavigate} className="flex items-center gap-1.5 text-[11px] text-muted hover:text-foreground" title={t("nav.lastImport")}>
              <span className="h-1.5 w-1.5 rounded-full bg-down" />
              {lastImport}
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

/** "Katalog › Marken & Modelle › BMW › iX1" from the URL. */
function Breadcrumbs({ groups }: { groups: Group[] }) {
  const { t } = useI18n();
  const path = usePathname() ?? "/";
  if (path === "/") return null;
  const segs = path.split("/").filter(Boolean).map((s) => decodeURIComponent(s));
  const root = "/" + segs[0];
  const group = groups.find((g) => g.items.some((i) => i.href === root));
  const item = group?.items.find((i) => i.href === root);
  const crumbs: { label: string; href?: string }[] = [];
  if (group) crumbs.push({ label: t(`nav.group.${group.key}`) });
  crumbs.push({ label: item ? t(item.key) : root === "/glossary" ? t("nav.glossary") : segs[0], href: segs.length > 1 ? root : undefined });
  let acc = root;
  segs.slice(1).forEach((s, i) => {
    acc += "/" + encodeURIComponent(s);
    // /brands/<b>/<m>/config/<id>: "config" has no page of its own -> one crumb "Konfiguration <id>"
    if (root === "/brands" && s === "config") return;
    const label = root === "/brands" && segs[i] === "config" ? `${t("explore.cfg.title")} ${s}` : s;
    crumbs.push({ label, href: i < segs.length - 2 ? acc : undefined });
  });
  return (
    <nav aria-label={t("nav.breadcrumb")} className="mb-3 flex min-w-0 flex-wrap items-center gap-1 text-xs text-muted">
      {crumbs.map((c, i) => (
        <span key={i} className="flex min-w-0 items-center gap-1">
          {i > 0 && <span aria-hidden>›</span>}
          {c.href
            ? <Link href={c.href} className="truncate hover:text-foreground hover:underline">{c.label}</Link>
            : <span className={`truncate ${i === crumbs.length - 1 ? "text-foreground" : ""}`} aria-current={i === crumbs.length - 1 ? "page" : undefined}>{c.label}</span>}
        </span>
      ))}
    </nav>
  );
}

export default function AppShell({ children, unreadAlerts, lastImport }: { children: ReactNode; unreadAlerts: number; lastImport: string | null }) {
  const { t } = useI18n();
  const groups = navGroups(unreadAlerts);
  const [collapsed, setCollapsed] = useState(false);
  const [open, setOpen] = useState(false);
  const path = usePathname();
  useEffect(() => {
    if (localStorage.getItem("nav-collapsed") === "1") setCollapsed(true);
  }, []);
  // close the drawer on navigation / Escape
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const toggleCollapsed = () => {
    setCollapsed((c) => {
      localStorage.setItem("nav-collapsed", c ? "0" : "1");
      return !c;
    });
  };

  return (
    <div className="min-h-screen lg:flex">
      {/* mobile top bar */}
      <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-border bg-card/90 px-4 py-2.5 backdrop-blur lg:hidden">
        <button type="button" onClick={() => setOpen(true)} aria-label={t("nav.open")} aria-expanded={open} className="-ml-1 rounded-md p-1.5 text-muted hover:bg-background hover:text-foreground">
          <Icon name="menu" className="h-5 w-5" />
        </button>
        <Link href="/" className="font-semibold tracking-tight">finn‑lytics</Link>
        {unreadAlerts > 0 && (
          <Link href="/alerts" className="ml-auto flex items-center gap-1 text-xs text-muted" aria-label={t("nav.alerts")}>
            <Icon name="bell" />
            <span className="rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-semibold leading-none text-card tabular">{unreadAlerts}</span>
          </Link>
        )}
      </header>

      {/* mobile drawer */}
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label={t("nav.main")}>
          <div className="absolute inset-0 bg-black/30" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col gap-4 overflow-y-auto border-r border-border bg-card p-3 shadow-xl">
            <div className="flex items-center justify-between px-3 pt-1">
              <Link href="/" className="font-semibold tracking-tight">finn‑lytics</Link>
              <button type="button" onClick={() => setOpen(false)} aria-label={t("nav.close")} className="rounded-md p-1.5 text-muted hover:bg-background hover:text-foreground">
                <Icon name="close" className="h-5 w-5" />
              </button>
            </div>
            <NavList groups={groups} collapsed={false} onNavigate={() => setOpen(false)} />
            <Footer collapsed={false} lastImport={lastImport} onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}

      {/* desktop sidebar */}
      <aside className={`sticky top-0 hidden h-screen shrink-0 flex-col gap-4 overflow-y-auto border-r border-border bg-card p-3 lg:flex ${collapsed ? "w-16" : "w-60"}`}>
        <div className={`flex items-center pt-1 ${collapsed ? "justify-center" : "justify-between px-3"}`}>
          {!collapsed && <Link href="/" className="font-semibold tracking-tight">finn‑lytics</Link>}
          <button type="button" onClick={toggleCollapsed} aria-label={t(collapsed ? "nav.expand" : "nav.collapse")} title={t(collapsed ? "nav.expand" : "nav.collapse")} className="rounded-md p-1 text-muted hover:bg-background hover:text-foreground">
            <Icon name={collapsed ? "expand" : "collapse"} />
          </button>
        </div>
        <NavList groups={groups} collapsed={collapsed} />
        <Footer collapsed={collapsed} lastImport={lastImport} />
      </aside>

      <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-8 lg:py-6">
        <div className="mx-auto w-full max-w-[1920px]">
          <Breadcrumbs groups={groups} />
          {children}
        </div>
      </main>
    </div>
  );
}
