'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import TaskDashboardPanel from '@/components/TaskDashboardPanel';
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
  const { profile, tasks } = useProfileAndTasks();

  const toggleCollapse = useCallback(() => {
    setIsCollapsed((prev) => {
      const next = !prev;
      globalSidebarCollapsed = next;
      try {
        localStorage.setItem('gm_sidebar_collapsed', next ? '1' : '0');
        const w = next ? '64px' : '240px';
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
    if (pathname.startsWith('/chat/') || pathname === '/chats') {
      setIsChatsExpanded(true);
    }
  }, [pathname, loadChats]);

  useEffect(() => {
    const handleUpdate = () => {
      void loadChats();
    };
    window.addEventListener('gm:chats-changed', handleUpdate);
    return () => window.removeEventListener('gm:chats-changed', handleUpdate);
  }, [loadChats]);

  useEffect(() => {
    const w = isCollapsed ? '64px' : '240px';
    document.documentElement.style.setProperty('--app-sidebar-w', w);
  }, [isCollapsed]);

  const isActive = (href: string) => {
    if (href === '/') return pathname === '/';
    if (href === '/chats') return pathname === '/chats' || pathname.startsWith('/chat/');
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  return (
    <>
      <aside className={`side-nav ${isCollapsed ? 'is-collapsed' : 'is-expanded'}`} aria-label="Application sidebar navigation">
        {/* Top Header: 2-color aesthetic logo + toggle icon */}
        <div className="side-nav-head">
          <div className="side-nav-brand" title="Graph Mentor">
            <span className="side-nav-logo-mark" aria-hidden>
              {/* Aesthetic 2-color Knowledge Graph Logo (Indigo #6366f1 + Sky Cyan #38bdf8) */}
              <svg width="26" height="26" viewBox="0 0 28 28" fill="none">
                <defs>
                  <linearGradient id="gmTwoTone" x1="4" y1="4" x2="24" y2="24" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#6366f1" />
                    <stop offset="1" stopColor="#38bdf8" />
                  </linearGradient>
                </defs>
                <line x1="14" y1="5" x2="6" y2="12" stroke="#6366f1" strokeWidth="2" strokeLinecap="round" opacity="0.85" />
                <line x1="14" y1="5" x2="22" y2="12" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" opacity="0.85" />
                <line x1="6" y1="12" x2="10" y2="22" stroke="#6366f1" strokeWidth="2" strokeLinecap="round" opacity="0.85" />
                <line x1="22" y1="12" x2="18" y2="22" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" opacity="0.85" />
                <line x1="6" y1="12" x2="22" y2="12" stroke="url(#gmTwoTone)" strokeWidth="1.6" strokeDasharray="2.5 2.5" opacity="0.55" />
                <line x1="14" y1="5" x2="14" y2="15" stroke="url(#gmTwoTone)" strokeWidth="2" strokeLinecap="round" />
                <line x1="14" y1="15" x2="10" y2="22" stroke="#6366f1" strokeWidth="2" strokeLinecap="round" />
                <line x1="14" y1="15" x2="18" y2="22" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" />
                <circle cx="14" cy="5" r="3.2" fill="#6366f1" />
                <circle cx="6" cy="12" r="2.8" fill="#6366f1" />
                <circle cx="22" cy="12" r="2.8" fill="#38bdf8" />
                <circle cx="14" cy="15" r="3.6" fill="url(#gmTwoTone)" />
                <circle cx="10" cy="22" r="2.8" fill="#6366f1" />
                <circle cx="18" cy="22" r="2.8" fill="#38bdf8" />
              </svg>
            </span>
            <span className="side-nav-brand-title">Graph Mentor</span>
          </div>

          {/* Sidebar collapse/expand toggle button (the action of minimizing/maximizing works strictly on this button) */}
          <button
            type="button"
            className="side-nav-toggle-btn"
            onClick={toggleCollapse}
            aria-label={isCollapsed ? 'Expand navigation sidebar' : 'Minimize navigation sidebar'}
            title={isCollapsed ? 'Expand sidebar' : 'Minimize sidebar'}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              {isCollapsed ? (
                <>
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <path d="M9 3v18" />
                  <path d="m14 9 3 3-3 3" />
                </>
              ) : (
                <>
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <path d="M9 3v18" />
                  <path d="m16 15-3-3 3-3" />
                </>
              )}
            </svg>
          </button>
        </div>

        {/* Navigation list with animated icons & tooltips */}
        <nav className="side-nav-links" aria-label="Main navigation">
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
                          document.documentElement.style.setProperty('--app-sidebar-w', '240px');
                        } catch {}
                        setIsChatsExpanded(true);
                      } else {
                        setIsChatsExpanded((prev) => !prev);
                      }
                    }}
                    aria-expanded={isChatsExpanded}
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
              <Link
                key={link.href}
                href={link.href}
                className={`side-nav-item ${active ? 'is-active' : ''}`}
                aria-current={active ? 'page' : undefined}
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
            );
          })}
        </nav>

        {/* Bottom unified profile & dashboard button */}
        <div className="side-nav-footer">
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
            title="Profile, Settings & Tasks"
          >
            <div className="side-nav-avatar-wrap">
              <img src={profile?.avatar} alt={profile?.name || 'Profile'} className="side-nav-avatar" />
              <span className="side-nav-avatar-dot" />
              {(tasks?.length ?? 0) > 0 && <span className="side-nav-badge">{tasks.length}</span>}
            </div>
            <div className="side-nav-profile-meta">
              <span className="side-nav-profile-name">{profile?.name || 'Spidey'}</span>
              <span className="side-nav-profile-sub">Dashboard & Settings</span>
            </div>
            <span className="side-nav-tooltip" role="tooltip">
              {profile?.name || 'Spidey'} · Dashboard
            </span>
          </button>
        </div>
      </aside>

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
