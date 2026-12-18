'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useAuth } from '@/components/AuthProvider';
import {
  compressAvatarImage,
  DEFAULT_AVATARS,
  resolveUserProfile,
  useProfileAndTasks,
  type TaskCategory,
} from '@/lib/useProfileAndTasks';

type Tab = 'profile' | 'tasks' | 'settings' | 'account' | 'help';

type Props = {
  isOpen: boolean;
  onClose: () => void;
  variant?: 'sidebar' | 'overlay';
};

const NAV_ITEMS: Array<{ id: Tab; label: string; icon: React.ReactNode }> = [
  {
    id: 'profile',
    label: 'Profile',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
        <circle cx="12" cy="7" r="4" />
      </svg>
    ),
  },
  {
    id: 'tasks',
    label: 'Activity',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M9 11l3 3L22 4" />
        <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
      </svg>
    ),
  },
  {
    id: 'settings',
    label: 'Appearance',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg>
    ),
  },
  {
    id: 'account',
    label: 'Account',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
      </svg>
    ),
  },
  {
    id: 'help',
    label: 'Help',
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>
    ),
  },
];

const TAB_TITLES: Record<Tab, { title: string; subtitle: string }> = {
  profile: { title: 'Profile', subtitle: 'Manage your display name and profile picture' },
  tasks: { title: 'Activity', subtitle: 'Recent documents, chats, and graph operations' },
  settings: { title: 'Appearance', subtitle: 'Choose how Graph Mentor looks' },
  account: { title: 'Account', subtitle: 'Manage your signed-in account and session' },
  help: { title: 'Help & Feedback', subtitle: 'Share feedback or report an issue' },
};

export default function TaskDashboardPanel({ isOpen, onClose }: Props) {
  const {
    profile,
    tasks,
    theme,
    setTheme,
    saveProfile,
    resetCustomProfile,
    removeTask,
    resetToProjectTasks,
    clearAllTasks,
  } = useProfileAndTasks();
  const { user, logout } = useAuth();

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [activeTab, setActiveTab] = useState<Tab>('profile');
  const [filter, setFilter] = useState<TaskCategory>('all');
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [editName, setEditName] = useState('');
  const [editAvatar, setEditAvatar] = useState('');
  const [avatarError, setAvatarError] = useState<string | null>(null);

  const [feedbackSent, setFeedbackSent] = useState(false);
  const [feedbackText, setFeedbackText] = useState('');

  useEffect(() => {
    setAvatarFailed(false);
  }, [user?.picture, profile.customAvatar]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      setIsEditingProfile(false);
      setAvatarError(null);
      onClose();
    };

    dialog.addEventListener('close', handleClose);

    // Fallback light-dismiss for browsers without <dialog closedby="any">
    let cleanupBackdrop: (() => void) | undefined;
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const isOutside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      const onDown = (e: PointerEvent) => {
        pressedOutside = isOutside(e);
      };
      const onUp = (e: PointerEvent) => {
        if (pressedOutside && isOutside(e)) dialog.close();
      };
      dialog.addEventListener('pointerdown', onDown);
      dialog.addEventListener('pointerup', onUp);
      cleanupBackdrop = () => {
        dialog.removeEventListener('pointerdown', onDown);
        dialog.removeEventListener('pointerup', onUp);
      };
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      cleanupBackdrop?.();
    };
  }, [onClose]);

  const resolvedProfile = resolveUserProfile(profile, user, avatarFailed);
  const effectiveName = resolvedProfile.name;
  const effectiveAvatar = resolvedProfile.avatar;

  const openEditProfile = () => {
    setEditName(effectiveName);
    setEditAvatar(effectiveAvatar);
    setAvatarError(null);
    setIsEditingProfile(true);
  };

  const handleAvatarFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarError(null);
    try {
      const compressedDataUrl = await compressAvatarImage(file, 256, 0.88);
      setEditAvatar(compressedDataUrl);
    } catch (cause) {
      setAvatarError(cause instanceof Error ? cause.message : 'Could not process this image file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = editName.trim();
    if (!trimmedName) return;
    saveProfile({
      userId: user?.id,
      customName: trimmedName,
      customAvatar: editAvatar,
      name: trimmedName,
      avatar: editAvatar,
    });
    setIsEditingProfile(false);
  };

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    dialogRef.current?.close();
    await logout();
  };

  const filteredTasks = tasks.filter((t) => (filter === 'all' ? true : t.category === filter));

  const getCategoryBadgeClass = (category: string) => {
    switch (category) {
      case 'ingestion':
        return 'cat-badge-ingestion';
      case 'chat':
        return 'cat-badge-chat';
      case 'graph':
        return 'cat-badge-graph';
      case 'profile':
        return 'cat-badge-profile';
      default:
        return 'cat-badge-default';
    }
  };

  const meta = TAB_TITLES[activeTab];

  return (
    <dialog
      ref={dialogRef}
      className="gm-settings-dialog"
      aria-labelledby="settings-modal-title"
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="gm-settings-shell">
        {/* Left Navigation Sidebar */}
        <aside className="gm-settings-rail" aria-label="Settings sections">
          <div className="gm-settings-user-mini">
            <img
              src={effectiveAvatar}
              alt={effectiveName}
              className="gm-settings-mini-avatar"
              referrerPolicy="no-referrer"
              onError={() => {
                if (effectiveAvatar === user?.picture) setAvatarFailed(true);
              }}
            />
            <div className="gm-settings-mini-meta">
              <strong>{effectiveName}</strong>
              <span title={user?.email || 'Local profile'}>
                {user?.email || 'Workspace'}
              </span>
            </div>
          </div>

          <nav className="gm-settings-nav" role="tablist" aria-label="Settings tabs">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`gm-settings-nav-btn ${active ? 'is-active' : ''}`}
                  onClick={() => {
                    setActiveTab(item.id);
                    setIsEditingProfile(false);
                  }}
                >
                  <span className="gm-settings-nav-icon" aria-hidden="true">
                    {item.icon}
                  </span>
                  <span className="gm-settings-nav-label">{item.label}</span>
                  {item.id === 'tasks' && tasks.length > 0 && (
                    <span className="gm-settings-nav-count">{tasks.length}</span>
                  )}
                </button>
              );
            })}
          </nav>

          {user && (
            <div className="gm-settings-rail-foot">
              <button
                type="button"
                className="gm-settings-logout-btn"
                onClick={() => void handleLogout()}
                disabled={loggingOut}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                  <polyline points="16 17 21 12 16 7" />
                  <line x1="21" y1="12" x2="9" y2="12" />
                </svg>
                <span>{loggingOut ? 'Logging out…' : 'Log out'}</span>
              </button>
            </div>
          )}
        </aside>

        {/* Right Content Area */}
        <section className="gm-settings-main">
          <header className="gm-settings-head">
            <div>
              <h1 id="settings-modal-title" className="gm-settings-title">
                {meta.title}
              </h1>
              <p className="gm-settings-subtitle">{meta.subtitle}</p>
            </div>
            <button
              type="button"
              className="gm-settings-close"
              onClick={() => dialogRef.current?.close()}
              aria-label="Close settings"
              title="Close (Esc)"
              autoFocus
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </header>

          <div className="gm-settings-body">
            {/* ================================================= PROFILE TAB */}
            {activeTab === 'profile' && (
              <div className="gm-settings-stack">
                <div className="gm-profile-hero-card">
                  <img
                    src={effectiveAvatar}
                    alt={effectiveName}
                    className="gm-profile-hero-avatar"
                    referrerPolicy="no-referrer"
                    onError={() => {
                      if (effectiveAvatar === user?.picture) setAvatarFailed(true);
                    }}
                  />
                  <div className="gm-profile-hero-meta">
                    <div className="gm-profile-hero-name-row">
                      <h2>{effectiveName}</h2>
                      {user && <span className="gm-pill-badge">Google</span>}
                    </div>
                    {user?.email && <p className="gm-profile-email">{user.email}</p>}
                  </div>
                  {!isEditingProfile && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={openEditProfile}
                    >
                      Edit profile
                    </button>
                  )}
                </div>

                {isEditingProfile ? (
                  <form onSubmit={handleSaveProfile} className="gm-settings-card gm-edit-form">
                    <div className="gm-settings-card-head">
                      <h3>Edit Profile</h3>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => setIsEditingProfile(false)}
                      >
                        Cancel
                      </button>
                    </div>

                    {avatarError && (
                      <div className="alert alert-error" style={{ margin: 0 }}>
                        {avatarError}
                      </div>
                    )}

                    <div className="task-modal-avatar-section">
                      <div className="task-modal-avatar-preview">
                        <img src={editAvatar} alt="Avatar preview" referrerPolicy="no-referrer" />
                      </div>
                      <div className="task-modal-avatar-actions">
                        <div className="gm-settings-actions-row" style={{ justifyContent: 'flex-start' }}>
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            onClick={() => fileInputRef.current?.click()}
                          >
                            Upload photo
                          </button>
                          {user?.picture && editAvatar !== user.picture && (
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              onClick={() => setEditAvatar(user.picture!)}
                            >
                              Use Google photo
                            </button>
                          )}
                        </div>
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/*"
                          style={{ display: 'none' }}
                          onChange={handleAvatarFileUpload}
                        />
                        <span className="task-avatar-hint">Choose a preset or upload an image</span>
                      </div>
                    </div>

                    <div className="task-avatar-preset-row">
                      {DEFAULT_AVATARS.map((av) => (
                        <button
                          key={av.id}
                          type="button"
                          className={`task-avatar-preset-btn ${editAvatar === av.url ? 'is-selected' : ''}`}
                          onClick={() => setEditAvatar(av.url)}
                          title={av.label}
                        >
                          <img src={av.url} alt={av.label} />
                        </button>
                      ))}
                    </div>

                    <div className="task-form-group">
                      <label htmlFor="gm-edit-name" className="task-form-label">
                        Display Name
                      </label>
                      <input
                        id="gm-edit-name"
                        type="text"
                        className="input"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        placeholder="Enter display name"
                        required
                      />
                    </div>

                    <div className="task-modal-actions">
                      {resolvedProfile.isCustomized && user && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => {
                            resetCustomProfile();
                            setIsEditingProfile(false);
                          }}
                          style={{ marginRight: 'auto' }}
                        >
                          Reset to Google
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setIsEditingProfile(false)}
                      >
                        Cancel
                      </button>
                      <button type="submit" className="btn btn-sm btn-primary">
                        Save Changes
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="gm-settings-card">
                    <div className="gm-settings-card-head">
                      <h3>Profile Details</h3>
                    </div>
                    <div className="gm-kv-list">
                      <div className="gm-kv-row">
                        <span className="gm-kv-key">Display name</span>
                        <span className="gm-kv-val">{effectiveName}</span>
                      </div>
                      {user?.email && (
                        <div className="gm-kv-row">
                          <span className="gm-kv-key">Email address</span>
                          <span className="gm-kv-val">{user.email}</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ================================================= ACTIVITY TAB */}
            {activeTab === 'tasks' && (
              <div className="gm-settings-stack">
                <div className="gm-activity-toolbar">
                  <div className="task-filter-bar" role="tablist" aria-label="Filter activity">
                    {(
                      [
                        ['all', `All (${tasks.length})`],
                        ['ingestion', `Ingest (${tasks.filter((t) => t.category === 'ingestion').length})`],
                        ['chat', `Chat (${tasks.filter((t) => t.category === 'chat').length})`],
                        ['graph', `Graph (${tasks.filter((t) => t.category === 'graph').length})`],
                      ] as const
                    ).map(([cat, label]) => (
                      <button
                        key={cat}
                        type="button"
                        className={`task-filter-btn ${filter === cat ? 'is-active' : ''}`}
                        onClick={() => setFilter(cat)}
                        role="tab"
                        aria-selected={filter === cat}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="task-head-actions">
                    <button
                      type="button"
                      className="task-head-sync-btn"
                      onClick={() => void resetToProjectTasks()}
                      title="Resynchronize activity from Qdrant"
                    >
                      ↻ Sync
                    </button>
                    <button
                      type="button"
                      className="task-head-clear-btn"
                      onClick={clearAllTasks}
                      title="Clear local activity log"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="task-list">
                  {filteredTasks.length === 0 && (
                    <div className="task-empty-msg">
                      No activity recorded in this category yet.
                    </div>
                  )}
                  {filteredTasks.map((item) => (
                    <div key={item.id} className="task-completed-item">
                      <span className="task-completed-check-icon" aria-hidden="true">✓</span>
                      <div className="task-completed-body">
                        <div className="gm-task-title-row">
                          <span className={`task-category-badge ${getCategoryBadgeClass(item.category)}`}>
                            {item.category}
                          </span>
                          <strong className="task-completed-title">{item.title}</strong>
                        </div>
                        <span className="task-completed-desc">{item.description}</span>
                        <span className="task-completed-time">{item.time}</span>
                      </div>
                      <button
                        type="button"
                        className="task-completed-remove"
                        onClick={() => removeTask(item.id)}
                        title="Remove entry"
                        aria-label={`Remove ${item.title}`}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* ================================================= APPEARANCE TAB */}
            {activeTab === 'settings' && (
              <div className="gm-settings-stack">
                <div className="gm-settings-card">
                  <div className="gm-settings-card-head">
                    <h3>Theme</h3>
                  </div>
                  <p className="gm-card-desc">
                    Choose how Graph Mentor looks across all workspaces and dialogs.
                  </p>
                  <div className="task-theme-interactive-bar" role="group" aria-label="Theme selector">
                    <button
                      type="button"
                      className={`task-theme-interactive-btn ${theme === 'light' ? 'is-active' : ''}`}
                      onClick={() => setTheme('light')}
                      aria-pressed={theme === 'light'}
                    >
                      <span className="task-theme-btn-icon" aria-hidden="true">☀️</span>
                      <span className="task-theme-btn-text">Light</span>
                    </button>
                    <button
                      type="button"
                      className={`task-theme-interactive-btn ${theme === 'dark' ? 'is-active' : ''}`}
                      onClick={() => setTheme('dark')}
                      aria-pressed={theme === 'dark'}
                    >
                      <span className="task-theme-btn-icon" aria-hidden="true">🌙</span>
                      <span className="task-theme-btn-text">Dark</span>
                    </button>
                    <button
                      type="button"
                      className={`task-theme-interactive-btn ${theme === 'system' ? 'is-active' : ''}`}
                      onClick={() => setTheme('system')}
                      aria-pressed={theme === 'system'}
                    >
                      <span className="task-theme-btn-icon" aria-hidden="true">💻</span>
                      <span className="task-theme-btn-text">System</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* ================================================= ACCOUNT TAB */}
            {activeTab === 'account' && (
              <div className="gm-settings-stack">
                {user && (
                  <div className="gm-settings-card">
                    <div className="gm-settings-card-head">
                      <h3>Signed-in Account</h3>
                    </div>
                    <div className="gm-kv-list">
                      <div className="gm-kv-row">
                        <span className="gm-kv-key">Email</span>
                        <span className="gm-kv-val">{user.email}</span>
                      </div>
                      <div className="gm-kv-row">
                        <span className="gm-kv-key">Sign-in method</span>
                        <span className="gm-kv-val">Google</span>
                      </div>
                    </div>
                  </div>
                )}

                <div className="gm-settings-card">
                  <div className="gm-settings-card-head">
                    <h3>Session &amp; Preferences</h3>
                  </div>
                  <p className="gm-card-desc">
                    Resetting local cache clears browser-only profile customizations and activity logs. Your saved documents and chats remain untouched.
                  </p>
                  <div className="gm-settings-actions-row">
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => {
                        if (window.confirm('Reset local activity and profile preferences to defaults?')) {
                          localStorage.removeItem('finsk_user_profile_v2');
                          localStorage.removeItem('finsk_project_tasks_v2');
                          window.location.reload();
                        }
                      }}
                    >
                      Reset Local Cache
                    </button>
                    {user && (
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => void handleLogout()}
                        disabled={loggingOut}
                      >
                        {loggingOut ? 'Logging out…' : 'Log out'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* ================================================= HELP TAB */}
            {activeTab === 'help' && (
              <div className="gm-settings-stack">
                <div className="gm-settings-card">
                  <div className="gm-settings-card-head">
                    <h3>Send Feedback</h3>
                  </div>
                  <p className="gm-card-desc">
                    Have a suggestion or spotted an issue? Share a note below.
                  </p>
                  {feedbackSent ? (
                    <div className="alert alert-ok" style={{ margin: 0 }}>
                      Thank you! Your feedback has been noted.
                    </div>
                  ) : (
                    <div className="gm-feedback-box">
                      <textarea
                        rows={4}
                        className="input"
                        placeholder="Share a suggestion or report an issue…"
                        value={feedbackText}
                        onChange={(e) => setFeedbackText(e.target.value)}
                      />
                      <div className="gm-settings-actions-row">
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={!feedbackText.trim()}
                          onClick={() => {
                            setFeedbackSent(true);
                            setTimeout(() => {
                              setFeedbackSent(false);
                              setFeedbackText('');
                            }, 3000);
                          }}
                        >
                          Submit Feedback
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </dialog>
  );
}
