/*
 * Console sidebar — layout & interaction references from RefCat MCP:
 * - Grok | API Console (2026-07-01, 1512x945): 240px grouped left rail + quiet utility footer
 * - OpenAI Platform | Settings (API) (2025-06-19, 1512x945): scope-grouped navigation items
 * - Firecrawl | Usage (2025-09-17, 1512x945): pinned bottom collapse + account strip
 * - RefCat CrmSidebar: 3-band collapsible desktop rail + mobile drawer & bottom bar
 */
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  Boxes,
  Code2,
  Container,
  CreditCard,
  ExternalLink,
  LayoutGrid,
  LogOut,
  PanelLeft,
  type LucideIcon,
} from "lucide-react";

import { GitHubMark } from "@/components/github-link";
import { GITHUB_URL } from "@/lib/site";

export type ConsoleSection = "overview" | "apps" | "connections" | "docs" | "billing";

type NavItem = {
  id: ConsoleSection;
  label: string;
  icon: LucideIcon;
  count?: number;
};

type Props = {
  open: boolean;
  onToggle: () => void;
  section: ConsoleSection;
  onSelect: (section: ConsoleSection) => void;
  appCount: number;
  connectionCount: number;
  user: { name?: string | null; email?: string | null };
  onSignOut: () => void;
};

export function ConsoleSidebar(props: Props) {
  const { open, onToggle, section, onSelect, appCount, connectionCount, user, onSignOut } = props;
  const primary: NavItem[] = [
    { id: "overview", label: "Overview", icon: LayoutGrid },
    { id: "apps", label: "Apps", icon: Boxes, count: appCount },
    { id: "connections", label: "Connections", icon: Container, count: connectionCount },
  ];
  const integration: NavItem[] = [
    { id: "docs", label: "API reference", icon: Code2 },
    { id: "billing", label: "Billing", icon: CreditCard },
  ];

  const displayName = user.name || user.email?.split("@")[0] || "Dev";
  const initial = displayName.slice(0, 1).toUpperCase();

  const renderItem = ({ id, label, icon: Icon, count }: NavItem) => {
    const active = section === id;
    return (
      <button
        key={id}
        type="button"
        onClick={() => onSelect(id)}
        title={open ? undefined : label}
        aria-current={active ? "page" : undefined}
        className={`cs-nav-item ${active ? "is-active" : ""}`}
      >
        <Icon className="cs-nav-icon" strokeWidth={1.6} />
        <span className="cs-nav-label">{label}</span>
        {count !== undefined && count > 0 && <span className="cs-nav-count">{count}</span>}
      </button>
    );
  };

  return (
    <>
      {open && <div className="cs-backdrop" onClick={onToggle} aria-hidden="true" />}

      <aside className={`cs-sidebar ${open ? "is-open" : "is-collapsed"}`} aria-label="Console">
        <div className="cs-brand-bar">
          <Link to="/" className="cs-brand" title="aiuth">
            <span className="cs-brand-mark" aria-hidden="true" />
            <span className="cs-brand-text">aiuth</span>
          </Link>
          <button
            type="button"
            onClick={onToggle}
            aria-label={open ? "Collapse sidebar" : "Expand sidebar"}
            aria-expanded={open}
            className="cs-icon-btn"
          >
            <PanelLeft size={18} strokeWidth={1.6} />
          </button>
        </div>

        <div className="cs-scroll">
          <div className="cs-group">
            <span className="cs-group-title">Console</span>
            <nav aria-label="Main" className="cs-nav-list">
              {primary.map(renderItem)}
            </nav>
          </div>

          <div className="cs-group">
            <span className="cs-group-title">Account</span>
            <nav aria-label="Account" className="cs-nav-list">
              {integration.map(renderItem)}
            </nav>
          </div>
        </div>

        <div className="cs-footer">
          <nav aria-label="Shortcuts" className="cs-nav-list">
            {location.hostname === "localhost" && (
            <a
              href="http://localhost:3002"
              target="_blank"
              rel="noopener noreferrer"
              className="cs-nav-item"
              title={open ? undefined : "Notepad (demo)"}
            >
              <ExternalLink className="cs-nav-icon" strokeWidth={1.6} />
              <span className="cs-nav-label">Notepad demo</span>
            </a>
            )}
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="cs-nav-item"
              title={open ? undefined : "GitHub"}
            >
              <span className="cs-nav-icon">
                <GitHubMark size={17} />
              </span>
              <span className="cs-nav-label">GitHub</span>
            </a>
            <Link to="/" className="cs-nav-item" title={open ? undefined : "Back to site"}>
              <ArrowLeft className="cs-nav-icon" strokeWidth={1.6} />
              <span className="cs-nav-label">Back to site</span>
            </Link>
          </nav>

          <div className="cs-divider" />

          <div className="cs-user">
            <span className="cs-avatar" aria-hidden="true">
              {initial}
            </span>
            <div className="cs-user-meta">
              <span className="cs-user-name">{displayName}</span>
              {user.email && <span className="cs-user-email">{user.email}</span>}
            </div>
            <button
              type="button"
              onClick={onSignOut}
              className="cs-icon-btn"
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut size={16} strokeWidth={1.6} />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile bottom tab bar (< 768px) */}
      <nav className="cs-bottom-bar" aria-label="Quick navigation">
        {[...primary, ...integration].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => onSelect(id)}
            aria-current={section === id ? "page" : undefined}
            className={`cs-bottom-item ${section === id ? "is-active" : ""}`}
          >
            <Icon size={18} strokeWidth={1.6} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
    </>
  );
}
