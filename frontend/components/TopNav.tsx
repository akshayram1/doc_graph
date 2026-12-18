'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import TaskDashboardPanel from '@/components/TaskDashboardPanel';
import CommandPalette from '@/components/CommandPalette';
import ThemeToggle from '@/components/ThemeToggle';
import { useAuth } from '@/components/AuthProvider';
import { NewChatDialog } from '@/components/Dialogs';
import {
  getBackendStatus,
  listChats,
  listGraphs,
  type BackendStatus,
  type ChatSummary,
  type GraphInfo,
} from '@/lib/api';
import { useProfileAndTasks } from '@/lib/useProfileAndTasks';

interface NavLinkItem {
  href: string;
  label: string;
  icon: React.ReactNode;
}

const NAV_LINKS: NavLinkItem[] = [
  {
    href: '/',
    label: 'Home',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 10.5 12 3l9 7.5v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        <polyline points="9 21 9 12 15 12 15 21" />
      </svg>
    ),
  },
  {
    href: '/documents',
    label: 'Documents',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1-2.5-2.5Z" />
        <path d="M6 6h10" />
        <path d="M6 10h10" />
        <path d="M6 14h6" />
      </svg>
    ),
  },
  {
    href: '/chats',
    label: 'Chats',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      </svg>
    ),
  },
  {
    href: '/graph',
    label: 'Graph explorer',
    icon: (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="18" cy="5" r="3" />
        <circle cx="6" cy="12" r="3" />
        <circle cx="18" cy="19" r="3" />
        <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
        <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
      </svg>
    ),
  },
];

let globalSidebarCollapsed = false;
let globalInitialized = false;

function getStoredSidebarState(): boolean {
  if (typeof window !== 'undefined') {
    try {
      const saved = localStorage.getItem('gm_sidebar_collapsed');
      if (saved !== null) {
        return saved === '1';
      }
    } catch {}
  }
  return false;
}

export default function TopNav() {
  const pathname = usePathname();
  const [status, setStatus] = useState<BackendStatus | null | undefined>(undefined);
  const [showDashboard, setShowDashboard] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState<boolean>(() => {
    if (!globalInitialized) {
      globalSidebarCollapsed = getStoredSidebarState();
      globalInitialized = true;
    }
    return globalSidebarCollapsed;
  });
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [graphs, setGraphs] = useState<GraphInfo[]>([]);
  const [isChatsExpanded, setIsChatsExpanded] = useState<boolean>(true);
  const [showNewChat, setShowNewChat] = useState<boolean>(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const { profile, tasks } = useProfileAndTasks();
  const { user, logout } = useAuth();
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    setAvatarFailed(false);
  }, [user?.picture]);

  const displayName = user?.name || profile?.name || 'User';
  const displayEmail = user?.email || 'Dashboard & Settings';
  const displayAvatar =
    !avatarFailed && user?.picture ? user.picture : profile?.avatar;

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    await logout();
  };

  useEffect(() => {
    const el = sidebarRef.current;
    if (!el) return;
    const canScroll = (node: HTMLElement, deltaY: number) => {
      if (node.scrollHeight <= node.clientHeight + 1) return false;
      if (deltaY < 0) return node.scrollTop > 0;
      if (deltaY > 0) return node.scrollTop + node.clientHeight < node.scrollHeight - 1;
      return false;
    };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      let node = e.target as HTMLElement | null;
      let handled = false;
      while (node && node !== el) {
        const overflowY = window.getComputedStyle(node).overflowY;
        if ((overflowY === 'auto' || overflowY === 'scroll') && canScroll(node, e.deltaY)) {
          handled = true;
          break;
        }
        node = node.parentElement;
      }
      if (!handled) e.preventDefault();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const toggleCollapse = useCallback(() => {
    setIsCollapsed((prev) => {
      const next = !prev;
      globalSidebarCollapsed = next;
      try {
        localStorage.setItem('gm_sidebar_collapsed', next ? '1' : '0');
        const w = next ? '64px' : '248px';
        document.documentElement.style.setProperty('--app-sidebar-w', w);
      } catch {}
      return next;
    });
  }, []);

  const loadChats = useCallback(async () => {
    try {
      const [chatList, graphList] = await Promise.all([listChats(), listGraphs()]);
      setChats(chatList);
      setGraphs(graphList);
    } catch {}
  }, []);

  useEffect(() => {
    void getBackendStatus().then(setStatus);
    void loadChats();
  }, [loadChats]);

  useEffect(() => {
    // Refresh chats whenever user navigates or opens/deletes chats
    void loadChats();
    setMobileOpen(false);
    if (pathname.startsWith('/chat/') || pathname === '/chats') {
      setIsChatsExpanded(true);
    }
  }, [pathname, loadChats]);

  useEffect(() => {
    const onDashboard = () => setShowDashboard(true);
    const onNewChat = () => setShowNewChat(true);
    window.addEventListener('gm:open-dashboard', onDashboard);
    window.addEventListener('gm:new-chat', onNewChat);
    return () => {
      window.removeEventListener('gm:open-dashboard', onDashboard);
      window.removeEventListener('gm:new-chat', onNewChat);
    };
  }, []);

  useEffect(() => {
    const handleUpdate = () => {
      void loadChats();
    };
    window.addEventListener('gm:chats-changed', handleUpdate);
    return () => window.removeEventListener('gm:chats-changed', handleUpdate);
  }, [loadChats]);

  useEffect(() => {
    const w = isCollapsed ? '64px' : '248px';
    document.documentElement.style.setProperty('--app-sidebar-w', w);
  }, [isCollapsed]);

  const isActive = (href: string) => {
    if (href === '/') return pathname === '/';
    if (href === '/chats') return pathname === '/chats' || pathname.startsWith('/chat/');
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  return (
    <>
      <header className="mobile-topbar">
        <button
          type="button"
          className="mobile-menu-btn"
          onClick={() => setMobileOpen(true)}
          aria-label="Open navigation menu"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
        </button>
        <span className="mobile-brand">Graph Mentor</span>
        <div className="mobile-topbar-actions">
          <ThemeToggle />
          <button
            type="button"
            className="side-nav-tool-btn"
            onClick={() => window.dispatchEvent(new Event('gm:open-command'))}
            aria-label="Open command palette"
          >
            <span className="side-nav-tool-icon" aria-hidden>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
            </span>
          </button>
        </div>
      </header>
      {mobileOpen && <div className="side-nav-scrim" onClick={() => setMobileOpen(false)} aria-hidden />}
      <aside ref={sidebarRef} className={`side-nav ${isCollapsed ? 'is-collapsed' : 'is-expanded'} ${mobileOpen ? 'is-mobile-open' : ''}`} aria-label="Application sidebar navigation">
        {/* Top Header: 2-color aesthetic logo + toggle icon */}
        <div className="side-nav-head">
          {isCollapsed ? (
            <button
              type="button"
              className="side-nav-brand side-nav-brand-btn"
              onClick={toggleCollapse}
              aria-label="Expand navigation sidebar"
              title="Expand sidebar"
            >
              <span className="side-nav-logo-mark" aria-hidden>
                {/* Graph mark in terracotta tones */}
                <svg width="26" height="26" viewBox="0 0 28 28" fill="none">
                  <g stroke="var(--teal)" strokeWidth="1.6" strokeLinecap="round" opacity="0.55">
                    <path d="M14 14 6 9M14 14l8-5M14 14 6 21M14 14l8 7" />
                  </g>
                  <circle cx="14" cy="14" r="4" fill="var(--teal-deep)" />
                  <circle cx="6" cy="9" r="2.6" fill="var(--teal)" />
                  <circle cx="22" cy="9" r="2.6" fill="var(--teal)" />
                  <circle cx="6" cy="21" r="2.6" fill="var(--teal)" />
                  <circle cx="22" cy="21" r="2.6" fill="var(--orange)" />
                </svg>
              </span>
              <span className="side-nav-brand-title">Graph Mentor</span>
            </button>
          ) : (
            <>
              <div className="side-nav-brand" title="Graph Mentor">
                <span className="side-nav-logo-mark" aria-hidden>
                  {/* Graph mark in terracotta tones */}
                  <svg width="26" height="26" viewBox="0 0 28 28" fill="none">
                    <g stroke="var(--teal)" strokeWidth="1.6" strokeLinecap="round" opacity="0.55">
                      <path d="M14 14 6 9M14 14l8-5M14 14 6 21M14 14l8 7" />
                    </g>
                    <circle cx="14" cy="14" r="4" fill="var(--teal-deep)" />
                    <circle cx="6" cy="9" r="2.6" fill="var(--teal)" />
                    <circle cx="22" cy="9" r="2.6" fill="var(--teal)" />
                    <circle cx="6" cy="21" r="2.6" fill="var(--teal)" />
                    <circle cx="22" cy="21" r="2.6" fill="var(--orange)" />
                  </svg>
                </span>
                <span className="side-nav-brand-title">Graph Mentor</span>
              </div>

              {/* Minimize button, shown only when the sidebar is expanded */}
              <button
                type="button"
                className="side-nav-toggle-btn"
                onClick={toggleCollapse}
                aria-label="Minimize navigation sidebar"
                title="Minimize sidebar"
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <path d="M9 3v18" />
                  <path d="m16 15-3-3 3-3" />
                </svg>
              </button>
            </>
          )}
        </div>

        {/* Navigation list with animated icons & tooltips */}
        <nav className="side-nav-links" aria-label="Main navigation">
          {!isCollapsed && <span className="side-nav-section">Workspace</span>}
          {NAV_LINKS.map((link) => {
            const active = isActive(link.href);

            // Special interactive dropdown for "Chats"
            if (link.href === '/chats') {
              return (
                <div key={link.href} className="side-nav-chat-group">
                  <button
                    type="button"
                    className={`side-nav-item side-nav-item-btn ${active ? 'is-active' : ''}`}
                    onClick={() => {
                      if (isCollapsed) {
                        setIsCollapsed(false);
                        globalSidebarCollapsed = false;
                        try {
                          localStorage.setItem('gm_sidebar_collapsed', '0');
                          document.documentElement.style.setProperty('--app-sidebar-w', '248px');
                        } catch {}
                        setIsChatsExpanded(true);
                      } else {
                        setIsChatsExpanded((prev) => !prev);
                      }
                    }}
                    aria-expanded={isChatsExpanded}
                    aria-label={link.label}
                  >
                    <span className="side-nav-icon-wrap" aria-hidden>
                      {link.icon}
                    </span>
                    <span className="side-nav-label">{link.label}</span>
                    {!isCollapsed && (
                      <svg
                        className={`side-nav-chevron ${isChatsExpanded ? 'is-open' : ''}`}
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden
                      >
                        <polyline points="6 9 12 15 18 9" />
                      </svg>
                    )}
                    {isCollapsed && (
                      <span className="side-nav-tooltip" role="tooltip">
                        {link.label} (Click to open chats)
                      </span>
                    )}
                  </button>

                  {/* Downside expanded feature: New chat button & chat list */}
                  {!isCollapsed && isChatsExpanded && (
                    <div className="side-nav-chat-accordion">
                      <button
                        type="button"
                        className="side-nav-new-chat-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowNewChat(true);
                        }}
                        title="Create a new chat"
                      >
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                          <line x1="12" y1="5" x2="12" y2="19" />
                          <line x1="5" y1="12" x2="19" y2="12" />
                        </svg>
                        <span>New chat</span>
                      </button>

                      <div className="side-nav-chat-items">
                        {chats.length === 0 ? (
                          <div className="side-nav-empty-chats">No chats yet</div>
                        ) : (
                          chats.map((c) => {
                            const isCurrent = pathname === `/chat/${c.id}`;
                            return (
                              <Link
                                key={c.id}
                                href={`/chat/${c.id}`}
                                className={`side-nav-chat-row ${isCurrent ? 'is-active' : ''}`}
                                title={c.title || 'Untitled chat'}
                              >
                                <span className="side-nav-chat-dot" />
                                <span className="side-nav-chat-title">{c.title || 'Untitled chat'}</span>
                              </Link>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            }

            return (
              <Fragment key={link.href}>
                {link.href === '/graph' && !isCollapsed && <span className="side-nav-section">Explore</span>}
                <Link
                  href={link.href}
                  className={`side-nav-item ${active ? 'is-active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                  aria-label={link.label}
                >
                  <span className="side-nav-icon-wrap" aria-hidden>
                    {link.icon}
                  </span>
                  <span className="side-nav-label">{link.label}</span>
                  {/* Floating tooltip on hover */}
                  <span className="side-nav-tooltip" role="tooltip">
                    {link.label}
                  </span>
                </Link>
              </Fragment>
            );
          })}
        </nav>

        {/* Bottom unified profile & dashboard button */}
        <div className="side-nav-footer">
          <div className="side-nav-tools">
            <ThemeToggle showLabel />
            <button
              type="button"
              className="side-nav-tool-btn"
              onClick={() => window.dispatchEvent(new Event('gm:open-command'))}
              aria-label="Open command palette"
              title="Search (Ctrl+K)"
            >
              <span className="side-nav-tool-icon" aria-hidden>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.5-3.5" />
                </svg>
              </span>
              <span className="side-nav-tool-label">Search <kbd>Ctrl K</kbd></span>
            </button>
          </div>
          {/* API status dot */}
          <div
            className={`side-nav-status ${status ? 'ok' : status === null ? 'down' : ''}`}
            title={status === undefined ? 'Checking backend…' : status ? 'Backend connected & online' : 'Backend offline'}
          >
            <span className="side-nav-status-dot" />
            <span className="side-nav-status-text">
              {status === undefined ? 'Checking…' : status ? 'API online' : 'API offline'}
            </span>
            {isCollapsed && (
              <span className="side-nav-tooltip" role="tooltip">
                {status ? 'API online' : 'API offline'}
              </span>
            )}
          </div>

          {/* Unified trigger button at bottom of sidebar */}
          <button
            type="button"
            className={`side-nav-profile-btn ${showDashboard ? 'is-active' : ''}`}
            onClick={() => setShowDashboard((v) => !v)}
            aria-label="Toggle Profile, Settings, Tasks & Help dashboard"
            title={`${displayName}${user?.email ? ` (${user.email})` : ''} · Profile & Settings`}
          >
            <div className="side-nav-avatar-wrap">
              <img
                src={displayAvatar}
                alt={displayName}
                className="side-nav-avatar"
                referrerPolicy="no-referrer"
                onError={() => setAvatarFailed(true)}
              />
              <span className="side-nav-avatar-dot" />
              {(tasks?.length ?? 0) > 0 && <span className="side-nav-badge">{tasks.length}</span>}
            </div>
            <div className="side-nav-profile-meta">
              <span className="side-nav-profile-name">{displayName}</span>
              <span className="side-nav-profile-sub" title={displayEmail}>
                {displayEmail}
              </span>
            </div>
            <span className="side-nav-tooltip" role="tooltip">
              {displayName} · {displayEmail}
            </span>
          </button>

          {user && (
            <button
              type="button"
              className="side-nav-logout-btn"
              onClick={() => void handleLogout()}
              disabled={loggingOut}
              aria-label="Log out"
              title="Log out"
            >
              <span className="side-nav-tool-icon" aria-hidden>
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                  <polyline points="16 17 21 12 16 7" />
                  <line x1="21" y1="12" x2="9" y2="12" />
                </svg>
              </span>
              <span className="side-nav-tool-label">
                {loggingOut ? 'Logging out…' : 'Log out'}
              </span>
              {isCollapsed && (
                <span className="side-nav-tooltip" role="tooltip">
                  Log out
                </span>
              )}
            </button>
          )}
        </div>
      </aside>

      <CommandPalette />

      {/* Unified Dashboard anchored on the LEFT side */}
      {showDashboard && (
        <TaskDashboardPanel
          isOpen={showDashboard}
          onClose={() => setShowDashboard(false)}
          variant="overlay"
        />
      )}

      {/* New chat modal triggered from the sidebar */}
      {showNewChat && (
        <NewChatDialog
          graphs={graphs}
          onClose={() => {
            setShowNewChat(false);
            void loadChats();
          }}
        />
      )}
    </>
  );
}
