'use client';

import { useState, useRef, type ChangeEvent } from 'react';
import { useAuth } from '@/components/AuthProvider';
import {
  useProfileAndTasks,
  DEFAULT_AVATARS,
  compressAvatarImage,
  type TaskCategory,
} from '@/lib/useProfileAndTasks';

type Tab = 'profile' | 'tasks' | 'settings' | 'account' | 'help';

type Props = {
  isOpen: boolean;
  onClose: () => void;
  variant?: 'sidebar' | 'overlay';
};

export default function TaskDashboardPanel({
  isOpen,
  onClose,
  variant = 'overlay',
}: Props) {
  const {
    profile,
    tasks,
    theme,
    setTheme,
    saveProfile,
    removeTask,
    resetToProjectTasks,
    clearAllTasks,
  } = useProfileAndTasks();
  const { user, logout } = useAuth();
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const effectiveName = user?.name || profile.name;
  const effectiveAvatar =
    !avatarFailed && user?.picture ? user.picture : profile.avatar;

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    onClose();
    await logout();
  };

  const [activeTab, setActiveTab] = useState<Tab>('profile');
  const [filter, setFilter] = useState<TaskCategory>('all');

  // Edit profile dialog state
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [editName, setEditName] = useState('');
  const [editAvatar, setEditAvatar] = useState('');
  const [editStatus, setEditStatus] = useState('');
  const [feedbackSent, setFeedbackSent] = useState(false);
  const [feedbackText, setFeedbackText] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const openEditModal = () => {
    setEditName(profile.name);
    setEditAvatar(profile.avatar);
    setEditStatus(profile.status || 'Connected');
    setIsEditingProfile(true);
  };

  const handleAvatarFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressedDataUrl = await compressAvatarImage(file, 256, 0.88);
      setEditAvatar(compressedDataUrl);
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : 'Could not process this image file.';
      alert(`${msg}\n\nProfile pictures are stored locally only. For document Q&A, upload a .pdf or .csv file instead.`);
    }
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editName.trim()) return;
    saveProfile({
      name: editName.trim(),
      avatar: editAvatar,
      status: editStatus.trim() || 'Connected',
    });
    setIsEditingProfile(false);
  };

  const filteredTasks = tasks.filter((t) => {
    if (filter === 'all') return true;
    return t.category === filter;
  });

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

  return (
    <aside
      className={`task-dashboard-panel task-dashboard-${variant}`}
      aria-label="User profile, settings, tasks and help dashboard"
    >
      {/* Top Header Row */}
      <div className="task-panel-header">
        <div className="task-panel-header-title">
          <span className="task-panel-pulse-dot" />
          <span>GRAPH MENTOR · DASHBOARD</span>
        </div>
        <button
          type="button"
          className="task-panel-close-btn"
          onClick={onClose}
          aria-label="Close dashboard"
          title="Close panel"
        >
          ✕
        </button>
      </div>

      {/* Navigation Segmented Tab Bar */}
      <div className="dash-nav-tab-bar" role="tablist" aria-label="Dashboard views">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'profile'}
          className={`dash-tab-btn ${activeTab === 'profile' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('profile')}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
            <circle cx="12" cy="7" r="4" />
          </svg>
          <span>Profile</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'tasks'}
          className={`dash-tab-btn ${activeTab === 'tasks' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('tasks')}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M9 11l3 3L22 4" />
            <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
          </svg>
          <span>Tasks ({tasks.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'settings'}
          className={`dash-tab-btn ${activeTab === 'settings' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('settings')}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
          <span>Settings</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'account'}
          className={`dash-tab-btn ${activeTab === 'account' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('account')}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="2" y="4" width="20" height="16" rx="2" />
            <path d="M7 15h0M2 9.5h20" />
          </svg>
          <span>Account</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'help'}
          className={`dash-tab-btn ${activeTab === 'help' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('help')}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="10" />
            <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
          <span>Help</span>
        </button>
      </div>

      {/* Main Tab Content Body */}
      <div className="task-panel-content">
        {/* ================================================= PROFILE TAB */}
        {activeTab === 'profile' && (
          <div className="dash-section-pane">
            <div className="task-profile-card">
              <div className="task-avatar-wrapper">
                <img
                  src={effectiveAvatar}
                  alt={effectiveName}
                  className="task-avatar-img"
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                />
                <button
                  type="button"
                  className="task-avatar-edit-badge"
                  onClick={openEditModal}
                  title="Change avatar photo"
                  aria-label="Edit avatar"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <path d="M12 20h9" />
                    <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                  </svg>
                </button>
              </div>

              <div className="task-profile-info">
                <div
                  className="task-profile-name-row"
                  onClick={openEditModal}
                  role="button"
                  tabIndex={0}
                  title="Click to edit name"
                >
                  <h2 className="task-profile-name">{effectiveName}</h2>
                  <span className="task-name-edit-icon" aria-hidden>✎</span>
                </div>
                {user?.email && (
                  <p className="muted tiny" style={{ margin: '2px 0 6px 0', wordBreak: 'break-all' }}>
                    {user.email}
                  </p>
                )}
                <div className="task-status-row">
                  <span className="task-status-dot" />
                  <span className="task-status-text">
                    {user ? 'Signed in with Google' : profile.status || 'Active'}
                  </span>
                </div>
              </div>
            </div>

            <div className="dash-info-card">
              <div className="dash-card-header">
                <strong>Profile Details</strong>
                <button type="button" className="btn btn-sm btn-ghost" onClick={openEditModal}>
                  Edit profile
                </button>
              </div>
              <div className="dash-field-row">
                <span className="dash-field-lbl">Display Name:</span>
                <span className="dash-field-val">{effectiveName}</span>
              </div>
              {user?.email && (
                <div className="dash-field-row">
                  <span className="dash-field-lbl">Google Email:</span>
                  <span className="dash-field-val">{user.email}</span>
                </div>
              )}
              <div className="dash-field-row">
                <span className="dash-field-lbl">Status:</span>
                <span className="dash-field-val">{user ? 'Authenticated (JWT Session)' : profile.status || 'Active'}</span>
              </div>
              <div className="dash-field-row">
                <span className="dash-field-lbl">Role:</span>
                <span className="dash-field-val">Knowledge Graph Workspace Owner</span>
              </div>
              <div className="dash-field-row">
                <span className="dash-field-lbl">Activity Logged:</span>
                <span className="dash-field-val">{tasks.length} total tasks</span>
              </div>
              {user && (
                <div style={{ marginTop: 14, display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => void handleLogout()}
                    disabled={loggingOut}
                  >
                    {loggingOut ? 'Logging out…' : 'Log out'}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================================================= TASKS HISTORY TAB */}
        {activeTab === 'tasks' && (
          <div className="dash-section-pane">
            {/* Category Filter Segmented Bar */}
            <div className="task-filter-bar" role="tablist">
              <button
                type="button"
                className={`task-filter-btn ${filter === 'all' ? 'is-active' : ''}`}
                onClick={() => setFilter('all')}
                role="tab"
                aria-selected={filter === 'all'}
              >
                All ({tasks.length})
              </button>
              <button
                type="button"
                className={`task-filter-btn ${filter === 'ingestion' ? 'is-active' : ''}`}
                onClick={() => setFilter('ingestion')}
                role="tab"
                aria-selected={filter === 'ingestion'}
              >
                Ingest ({tasks.filter((t) => t.category === 'ingestion').length})
              </button>
              <button
                type="button"
                className={`task-filter-btn ${filter === 'chat' ? 'is-active' : ''}`}
                onClick={() => setFilter('chat')}
                role="tab"
                aria-selected={filter === 'chat'}
              >
                Chat ({tasks.filter((t) => t.category === 'chat').length})
              </button>
              <button
                type="button"
                className={`task-filter-btn ${filter === 'graph' ? 'is-active' : ''}`}
                onClick={() => setFilter('graph')}
                role="tab"
                aria-selected={filter === 'graph'}
              >
                Graph ({tasks.filter((t) => t.category === 'graph').length})
              </button>
            </div>

            {/* Tasks list container */}
            <div className="task-section">
              <div className="task-section-head">
                <span className="task-section-title">
                  Tasks Done in Software ({filteredTasks.length})
                </span>
                <div className="task-head-actions">
                  <button
                    type="button"
                    className="task-head-sync-btn"
                    onClick={resetToProjectTasks}
                    title="Resynchronize project state from database"
                  >
                    ↻ Sync
                  </button>
                  <button
                    type="button"
                    className="task-head-clear-btn"
                    onClick={clearAllTasks}
                    title="Clear tasks history"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="task-list">
                {filteredTasks.length === 0 && (
                  <div className="task-empty-msg">
                    No tasks recorded in this category yet.
                  </div>
                )}
                {filteredTasks.map((item) => (
                  <div key={item.id} className="task-completed-item">
                    <span className="task-completed-check-icon">✓</span>
                    <div className="task-completed-body">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span className={`task-category-badge ${getCategoryBadgeClass(item.category)}`}>
                          {item.category}
                        </span>
                        <strong className="task-completed-title">{item.title}</strong>
                      </div>
                      <span className="task-completed-desc">{item.description}</span>
                      <span className="task-completed-time">{item.timestamp}</span>
                    </div>
                    <button
                      type="button"
                      className="task-completed-remove"
                      onClick={() => removeTask(item.id)}
                      title="Remove entry"
                      aria-label="Remove item"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ================================================= SETTINGS TAB */}
        {activeTab === 'settings' && (
          <div className="dash-section-pane">
            <div className="dash-info-card">
              <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 6px 0' }}>Application Theme</h3>
              <p className="muted tiny" style={{ margin: '0 0 14px 0' }}>
                Select your preferred visual appearance. Dark theme uses pure neutral black & gray tones.
              </p>

              <div className="task-theme-interactive-bar" role="group" aria-label="Theme selector">
                <button
                  type="button"
                  className={`task-theme-interactive-btn ${theme === 'light' ? 'is-active' : ''}`}
                  onClick={() => setTheme('light')}
                  title="Light mode"
                  aria-pressed={theme === 'light'}
                >
                  <span className="task-theme-btn-icon">☀️</span>
                  <span className="task-theme-btn-text">Light</span>
                </button>
                <button
                  type="button"
                  className={`task-theme-interactive-btn ${theme === 'dark' ? 'is-active' : ''}`}
                  onClick={() => setTheme('dark')}
                  title="Dark mode (Black & Gray)"
                  aria-pressed={theme === 'dark'}
                >
                  <span className="task-theme-btn-icon">🌙</span>
                  <span className="task-theme-btn-text">Dark</span>
                </button>
                <button
                  type="button"
                  className={`task-theme-interactive-btn ${theme === 'system' ? 'is-active' : ''}`}
                  onClick={() => setTheme('system')}
                  title="Follow OS system theme"
                  aria-pressed={theme === 'system'}
                >
                  <span className="task-theme-btn-icon">💻</span>
                  <span className="task-theme-btn-text">System</span>
                </button>
              </div>
            </div>

            <div className="dash-info-card" style={{ marginTop: 14 }}>
              <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 6px 0' }}>Display & Performance</h3>
              <div className="dash-field-row">
                <span className="dash-field-lbl">Graph Animations:</span>
                <span className="dash-field-val">Enabled (D3 Force Simulation)</span>
              </div>
              <div className="dash-field-row">
                <span className="dash-field-lbl">Sidebar Style:</span>
                <span className="dash-field-val">Interactive Collapsible Rail</span>
              </div>
            </div>
          </div>
        )}

        {/* ================================================= ACCOUNT TAB */}
        {activeTab === 'account' && (
          <div className="dash-section-pane">
            <div className="dash-info-card">
              <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 12px 0' }}>Account & Storage</h3>
              <div className="dash-field-row">
                <span className="dash-field-lbl">Local Storage Key:</span>
                <span className="dash-field-val">graph_mentor_tasks_v2</span>
              </div>
              <div className="dash-field-row">
                <span className="dash-field-lbl">Vector DB Engine:</span>
                <span className="dash-field-val">Qdrant Cloud / Local</span>
              </div>
              <div className="dash-field-row">
                <span className="dash-field-lbl">Backend Engine:</span>
                <span className="dash-field-val">FastAPI + LangChain Graph</span>
              </div>
              <div className="dash-field-row">
                <span className="dash-field-lbl">Model:</span>
                <span className="dash-field-val">Gemini 2.5 Flash Graph Extractor</span>
              </div>
              <div style={{ marginTop: 14, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() => {
                    if (window.confirm('Reset local activity and profile to defaults?')) {
                      localStorage.removeItem('finsk_user_profile_v2');
                      localStorage.removeItem('finsk_project_tasks_v2');
                      window.location.reload();
                    }
                  }}
                >
                  Reset Local Storage
                </button>
                {user && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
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

        {/* ================================================= HELP & FEEDBACK TAB */}
        {activeTab === 'help' && (
          <div className="dash-section-pane">
            <div className="dash-info-card">
              <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 6px 0' }}>Graph Mentor v2.0</h3>
              <p className="muted tiny" style={{ lineHeight: 1.5, margin: '0 0 12px 0' }}>
                Graph Mentor reads your documents (PDFs & CSVs), extracts knowledge graph entities and connections, and allows multi-document visual graph chat with verifiable source citations.
              </p>
              <div className="dash-field-row">
                <span className="dash-field-lbl">Documents tab:</span>
                <span className="dash-field-val">Upload files & select to compare</span>
              </div>
              <div className="dash-field-row">
                <span className="dash-field-lbl">Graph explorer:</span>
                <span className="dash-field-val">Interactive 2D physics graph</span>
              </div>
              <div className="dash-field-row">
                <span className="dash-field-lbl">Chats tab:</span>
                <span className="dash-field-val">Ask anything with graph citations</span>
              </div>
            </div>

            <div className="dash-info-card" style={{ marginTop: 14 }}>
              <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 8px 0' }}>Send Feedback</h3>
              {feedbackSent ? (
                <div className="alert alert-ok" style={{ margin: 0 }}>
                  Thank you! Your feedback has been noted.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <textarea
                    rows={3}
                    className="task-input"
                    placeholder="Tell us what you'd like improved..."
                    value={feedbackText}
                    onChange={(e) => setFeedbackText(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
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
              )}
            </div>
          </div>
        )}
      </div>

      {/* Edit Profile Modal Dialog */}
      {isEditingProfile && (
        <div className="task-modal-backdrop" onClick={() => setIsEditingProfile(false)}>
          <div className="task-modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="task-modal-head">
              <h3>Edit Profile</h3>
              <button
                type="button"
                className="task-modal-close"
                onClick={() => setIsEditingProfile(false)}
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="task-modal-body">
              <div className="task-modal-avatar-section">
                <div className="task-modal-avatar-preview">
                  <img src={editAvatar} alt="Avatar preview" />
                </div>
                <div className="task-modal-avatar-actions">
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    📁 Upload photo (any size)
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={handleAvatarFileUpload}
                  />
                  <span className="task-avatar-hint">Auto-compressed & cropped</span>
                </div>
              </div>

              <div className="task-avatar-preset-row">
                {DEFAULT_AVATARS.map((av, idx) => (
                  <button
                    key={idx}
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
                <label className="task-form-label">Display Name</label>
                <input
                  type="text"
                  className="task-modal-input"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="Enter your name"
                  required
                />
              </div>

              <div className="task-form-group">
                <label className="task-form-label">Status</label>
                <input
                  type="text"
                  className="task-modal-input"
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value)}
                  placeholder="e.g. Active, Away, Investigating"
                />
              </div>

              <div className="task-modal-actions">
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
          </div>
        </div>
      )}
    </aside>
  );
}
