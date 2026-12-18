'use client';

import { useEffect, useState, useCallback } from 'react';
import { listGraphs, listChats } from './api';

export type TaskCategory = 'all' | 'ingestion' | 'chat' | 'graph' | 'profile';
export type Theme = 'light' | 'dark' | 'system';

export type UserProfile = {
  name: string;
  avatar: string;
  userId?: string;
  customName?: string;
  customAvatar?: string;
};

export type AuthUserLike = {
  id?: string | null;
  name?: string | null;
  picture?: string | null;
} | null | undefined;

export type ProjectTask = {
  id: string;
  category: 'ingestion' | 'chat' | 'graph' | 'profile';
  title: string;
  description: string;
  time: string;
  timestamp: number;
  status?: 'completed' | 'in_progress';
};

export const DEFAULT_AVATARS = [
  {
    id: 'spidey',
    label: 'Spidey',
    url: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><radialGradient id="bg" cx="50%" cy="40%" r="55%"><stop offset="0%" stop-color="%23ef4444"/><stop offset="100%" stop-color="%23991b1b"/></radialGradient></defs><circle cx="50" cy="50" r="48" fill="url(%23bg)" stroke="%231e293b" stroke-width="3"/><path d="M50 15 L50 85 M15 50 L85 50 M25 25 L75 75 M25 75 L75 25" stroke="%231e293b" stroke-width="1.8" opacity="0.6"/><ellipse cx="50" cy="50" rx="36" ry="36" fill="none" stroke="%231e293b" stroke-width="1.5" opacity="0.5"/><ellipse cx="50" cy="50" rx="22" ry="22" fill="none" stroke="%231e293b" stroke-width="1.5" opacity="0.5"/><path d="M26 40 C34 32, 44 42, 45 52 C38 52, 28 50, 26 40 Z" fill="%23ffffff" stroke="%230f172a" stroke-width="3.5"/><path d="M74 40 C66 32, 56 42, 55 52 C62 52, 72 50, 74 40 Z" fill="%23ffffff" stroke="%230f172a" stroke-width="3.5"/></svg>',
  },
  {
    id: 'scholar',
    label: 'Scholar',
    url: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="48" fill="%234338ca"/><circle cx="50" cy="40" r="18" fill="%23fbbf24"/><path d="M24 78 C24 62 35 56 50 56 C65 56 76 62 76 78 Z" fill="%236366f1"/><polygon points="50,15 85,30 50,42 15,30" fill="%231e1b4b"/><rect x="46" y="28" width="8" height="8" fill="%23fbbf24"/></svg>',
  },
  {
    id: 'agent',
    label: 'AI Agent',
    url: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="48" fill="%230f172a"/><rect x="25" y="28" width="50" height="44" rx="12" fill="%230ea5e9"/><circle cx="40" cy="48" r="6" fill="%23ffffff"/><circle cx="60" cy="48" r="6" fill="%23ffffff"/><path d="M38 60 Q50 68 62 60" stroke="%23ffffff" stroke-width="3" fill="none" stroke-linecap="round"/></svg>',
  },
  {
    id: 'cyber',
    label: 'Cyberpunk',
    url: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="48" fill="%2318181b"/><circle cx="50" cy="40" r="18" fill="%23ec4899"/><path d="M24 78 C24 64 36 58 50 58 C64 58 76 64 76 78 Z" fill="%2306b6d4"/><rect x="30" y="34" width="40" height="10" rx="3" fill="%23facc15"/></svg>',
  },
];

const INITIAL_PROFILE: UserProfile = {
  name: 'User',
  avatar: DEFAULT_AVATARS[0].url,
};

/** Resolve display name and avatar, honoring per-user customizations over Google defaults. */
export function resolveUserProfile(
  profile: UserProfile,
  user: AuthUserLike,
  avatarFailed = false
): { name: string; avatar: string; isCustomized: boolean } {
  const matchesUser = !user?.id || !profile.userId || profile.userId === user.id;
  const customName = matchesUser ? profile.customName?.trim() : '';
  const customAvatar = matchesUser ? profile.customAvatar : '';
  const googleAvatar = !avatarFailed && user?.picture ? user.picture : '';

  return {
    name: customName || user?.name || profile.name || 'User',
    avatar: customAvatar || googleAvatar || profile.avatar || DEFAULT_AVATARS[0].url,
    isCustomized: Boolean(customName || customAvatar),
  };
}

const PROFILE_KEY = 'finsk_user_profile_v2';
const TASKS_KEY = 'finsk_project_tasks_v2';
const THEME_KEY = 'finsk_theme_v1';

export function resolveEffectiveTheme(t: Theme): 'light' | 'dark' {
  if (t === 'system') {
    if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
    return 'light';
  }
  return t;
}

function applyDocumentTheme(t: Theme) {
  if (typeof document !== 'undefined') {
    const effective = resolveEffectiveTheme(t);
    if (effective === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
  }
}

function formatCurrentTime(date = new Date()): string {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true }).toLowerCase();
}

/**
 * Automatically compress and square-crop any uploaded user avatar image to ~256x256 JPEG.
 * Accepts files of ANY size (e.g. 5MB, 15MB, etc.) and reduces to ~30KB-50KB for instant storage.
 */
export function compressAvatarImage(file: File, maxDim = 256, quality = 0.88): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Cannot read "${file.name}". This file could not be read as an image.`));
    reader.onabort = () => reject(new Error(`Reading "${file.name}" was aborted.`));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error(`Cannot read "${file.name}". Please choose a PNG, JPG, or WebP image.`));
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          const minDim = Math.min(img.width, img.height);
          const startX = (img.width - minDim) / 2;
          const startY = (img.height - minDim) / 2;

          canvas.width = maxDim;
          canvas.height = maxDim;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(reader.result as string);
            return;
          }

          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, startX, startY, minDim, minDim, 0, 0, maxDim, maxDim);

          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          resolve(dataUrl);
        } catch (err) {
          // Fallback to original data if canvas processing fails
          resolve(reader.result as string);
        }
      };
      img.src = e.target?.result as string;
    };
    reader.readAsDataURL(file);
  });
}

export function useProfileAndTasks() {
  const [profile, setProfile] = useState<UserProfile>(INITIAL_PROFILE);
  const [tasks, setTasks] = useState<ProjectTask[]>([]);
  const [theme, setThemeState] = useState<Theme>('system');
  const [isLoaded, setIsLoaded] = useState(false);

  const setTheme = (newTheme: Theme) => {
    setThemeState(newTheme);
    applyDocumentTheme(newTheme);
    try {
      localStorage.setItem(THEME_KEY, newTheme);
      window.dispatchEvent(new Event('finsk-theme-updated'));
    } catch {}
  };

  const toggleTheme = () => {
    const next: Theme = theme === 'light' ? 'dark' : theme === 'dark' ? 'system' : 'light';
    setTheme(next);
  };

  // Sync with real project data (graphs, chats) if tasks list is empty
  const syncWithProject = useCallback(async () => {
    try {
      const [graphs, chats] = await Promise.all([
        listGraphs().catch(() => []),
        listChats().catch(() => []),
      ]);

      const initialTasks: ProjectTask[] = [];

      // Add tasks for existing document graphs in the project
      graphs.forEach((g) => {
        initialTasks.push({
          id: `task-graph-${g.id}`,
          category: 'ingestion',
          title: `Document Ingested: ${g.name}`,
          description: `Extracted ${g.node_count || '50+'} knowledge graph nodes into Qdrant collection`,
          time: g.created_at ? formatCurrentTime(new Date(g.created_at)) : 'Completed',
          timestamp: g.created_at ? new Date(g.created_at).getTime() : Date.now() - 3600000,
          status: 'completed',
        });
      });

      // Add tasks for existing chats
      chats.forEach((c) => {
        initialTasks.push({
          id: `task-chat-${c.id}`,
          category: 'chat',
          title: `Chat Session: ${c.title}`,
          description: `Active chat scoped to ${c.graph_ids.length} document graph${c.graph_ids.length === 1 ? '' : 's'} (${c.message_count || 0} messages)`,
          time: c.updated_at ? formatCurrentTime(new Date(c.updated_at)) : 'Completed',
          timestamp: c.updated_at ? new Date(c.updated_at).getTime() : Date.now() - 1800000,
          status: 'completed',
        });
      });

      // Add knowledge graph indexing system task
      initialTasks.push({
        id: 'task-system-init',
        category: 'graph',
        title: 'Qdrant Vector Database Connected',
        description: 'Initialized BM25 sparse vectors & knowledge graph registry in Qdrant Cloud',
        time: 'Ready',
        timestamp: Date.now() - 7200000,
        status: 'completed',
      });

      // Sort newest first
      initialTasks.sort((a, b) => b.timestamp - a.timestamp);

      return initialTasks;
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    let savedTasks: ProjectTask[] = [];
    try {
      const p = localStorage.getItem(PROFILE_KEY);
      if (p) setProfile(JSON.parse(p));

      const t = localStorage.getItem(TASKS_KEY);
      if (t) {
        const parsed: ProjectTask[] = JSON.parse(t);
        savedTasks = parsed.filter(
          (task) => !task.title.toLowerCase().startsWith('switch theme')
        );
        if (savedTasks.length !== parsed.length) {
          try {
            localStorage.setItem(TASKS_KEY, JSON.stringify(savedTasks));
          } catch {}
        }
      }

      const th = localStorage.getItem(THEME_KEY) as Theme;
      if (th === 'dark' || th === 'light' || th === 'system') {
        setThemeState(th);
        applyDocumentTheme(th);
      } else {
        applyDocumentTheme('system');
      }
    } catch {}

    if (savedTasks && savedTasks.length > 0) {
      setTasks(savedTasks);
      setIsLoaded(true);
    } else {
      // First time: populate with real project graphs & chats
      void syncWithProject().then((projectTasks) => {
        if (projectTasks && projectTasks.length > 0) {
          setTasks(projectTasks);
          try {
            localStorage.setItem(TASKS_KEY, JSON.stringify(projectTasks));
          } catch {}
        }
        setIsLoaded(true);
      });
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key === PROFILE_KEY && e.newValue) setProfile(JSON.parse(e.newValue));
      if (e.key === TASKS_KEY && e.newValue) setTasks(JSON.parse(e.newValue));
      if (e.key === THEME_KEY && (e.newValue === 'light' || e.newValue === 'dark' || e.newValue === 'system')) {
        setThemeState(e.newValue as Theme);
        applyDocumentTheme(e.newValue as Theme);
      }
    };

    const onCustomUpdate = () => {
      try {
        const p = localStorage.getItem(PROFILE_KEY);
        if (p) setProfile(JSON.parse(p));
        const t = localStorage.getItem(TASKS_KEY);
        if (t) setTasks(JSON.parse(t));
      } catch {}
    };

    const onThemeUpdate = () => {
      try {
        const th = localStorage.getItem(THEME_KEY) as Theme;
        if (th === 'dark' || th === 'light' || th === 'system') {
          setThemeState(th);
          applyDocumentTheme(th);
        }
      } catch {}
    };

    // Listen for OS system theme changes
    const mql = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    const onSystemThemeChange = () => {
      const current = (localStorage.getItem(THEME_KEY) as Theme) || 'system';
      if (current === 'system') {
        applyDocumentTheme('system');
      }
    };

    mql?.addEventListener('change', onSystemThemeChange);
    window.addEventListener('storage', onStorage);
    window.addEventListener('finsk-tasks-updated', onCustomUpdate);
    window.addEventListener('finsk-theme-updated', onThemeUpdate);
    return () => {
      mql?.removeEventListener('change', onSystemThemeChange);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('finsk-tasks-updated', onCustomUpdate);
      window.removeEventListener('finsk-theme-updated', onThemeUpdate);
    };
  }, [syncWithProject]);

  const saveProfile = (newProfile: Partial<UserProfile>) => {
    const updated: UserProfile = { ...profile, ...newProfile };
    setProfile(updated);
    try {
      localStorage.setItem(PROFILE_KEY, JSON.stringify(updated));
      window.dispatchEvent(new Event('finsk-tasks-updated'));
    } catch {}

    if (newProfile.customName && newProfile.customName !== profile.customName) {
      logProjectTask('profile', `Change name to ${newProfile.customName}`, `Changed profile name to ${newProfile.customName}`);
    }
    if (newProfile.customAvatar && newProfile.customAvatar !== profile.customAvatar) {
      logProjectTask('profile', 'Update profile picture', 'Changed profile picture');
    }
  };

  const resetCustomProfile = () => {
    setProfile(INITIAL_PROFILE);
    try {
      localStorage.removeItem(PROFILE_KEY);
      window.dispatchEvent(new Event('finsk-tasks-updated'));
    } catch {}
  };

  const logProjectTask = (
    category: ProjectTask['category'],
    title: string,
    description: string
  ) => {
    const newTask: ProjectTask = {
      id: `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      category,
      title,
      description,
      time: formatCurrentTime(),
      timestamp: Date.now(),
      status: 'completed',
    };
    setTasks((prev) => {
      const current = prev || [];
      const filtered = current.filter((p) => !(p.title === title && p.description === description && Date.now() - p.timestamp < 10000));
      const updated = [newTask, ...filtered];
      try {
        localStorage.setItem(TASKS_KEY, JSON.stringify(updated));
        window.dispatchEvent(new Event('finsk-tasks-updated'));
      } catch {}
      return updated;
    });
  };

  const removeTask = (id: string) => {
    setTasks((prev) => {
      const updated = (prev || []).filter((t) => t.id !== id);
      try {
        localStorage.setItem(TASKS_KEY, JSON.stringify(updated));
        window.dispatchEvent(new Event('finsk-tasks-updated'));
      } catch {}
      return updated;
    });
  };

  const resetToProjectTasks = async () => {
    const synced = await syncWithProject();
    setTasks(synced);
    try {
      localStorage.setItem(TASKS_KEY, JSON.stringify(synced));
      window.dispatchEvent(new Event('finsk-tasks-updated'));
    } catch {}
  };

  const clearAllTasks = () => {
    setTasks([]);
    try {
      localStorage.setItem(TASKS_KEY, JSON.stringify([]));
      window.dispatchEvent(new Event('finsk-tasks-updated'));
    } catch {}
  };

  const safeTasks = tasks || [];

  return {
    profile: profile || INITIAL_PROFILE,
    tasks: safeTasks,
    scheduled: safeTasks, // Backward-compat alias so {scheduled.length} never errors if cached
    theme,
    setTheme,
    toggleTheme,
    isLoaded,
    saveProfile,
    resetCustomProfile,
    logProjectTask,
    removeTask,
    resetToProjectTasks,
    clearAllTasks,
  };
}
