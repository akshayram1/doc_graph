'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  createContext,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  clearClientApiCache,
  getAuthStatus,
  logoutAuth,
  type AuthUser,
} from '@/lib/api';

type AuthContextValue = {
  user: AuthUser | null;
  loading: boolean;
  oauthConfigured: boolean;
  authError: string | null;
  refreshAuth: () => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  oauthConfigured: true,
  authError: null,
  refreshAuth: async () => {},
  logout: async () => {},
});

export function useAuth() {
  return useContext(AuthContext);
}

function AuthGuardInner({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const isLoginRoute = pathname === '/login' || pathname.startsWith('/login/');

  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [oauthConfigured, setOauthConfigured] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const refreshAuth = useCallback(async () => {
    try {
      const status = await getAuthStatus();
      setOauthConfigured(status.oauth_configured);
      setUser(status.authenticated ? status.user : null);
      setAuthError(null);
    } catch (err) {
      setUser(null);
      setAuthError(err instanceof Error ? err.message : 'Unable to verify session.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAuth();
  }, [pathname, refreshAuth]);

  useEffect(() => {
    if (loading) return;

    if (!isLoginRoute && !user) {
      const query = searchParams.toString();
      const target = query ? `${pathname}?${query}` : pathname;
      const loginUrl =
        target && target !== '/' ? `/login?next=${encodeURIComponent(target)}` : '/login';
      router.replace(loginUrl);
      return;
    }

    if (isLoginRoute && user && !searchParams.get('error')) {
      const nextParam = searchParams.get('next');
      const safeNext =
        nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//')
          ? nextParam
          : '/';
      router.replace(safeNext);
    }
  }, [isLoginRoute, loading, pathname, router, searchParams, user]);

  const logout = useCallback(async () => {
    try {
      await logoutAuth();
    } catch {
      clearClientApiCache();
    } finally {
      setUser(null);
      router.replace('/login');
    }
  }, [router]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      oauthConfigured,
      authError,
      refreshAuth,
      logout,
    }),
    [user, loading, oauthConfigured, authError, refreshAuth, logout],
  );

  if (!isLoginRoute && (loading || !user)) {
    return (
      <AuthContext.Provider value={value}>
        <main className="auth-gate-shell" aria-busy="true" aria-label="Checking authentication">
          <div className="auth-gate-card">
            <span className="gx-spinner" aria-hidden="true" />
            <p className="auth-gate-text">
              {loading ? 'Verifying your session…' : 'Redirecting to sign in…'}
            </p>
          </div>
        </main>
      </AuthContext.Provider>
    );
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export default function AuthProvider({ children }: { children: React.ReactNode }) {
  return (
    <Suspense
      fallback={
        <main className="auth-gate-shell" aria-busy="true" aria-label="Loading">
          <div className="auth-gate-card">
            <span className="gx-spinner" aria-hidden="true" />
            <p className="auth-gate-text">Loading Graph Mentor…</p>
          </div>
        </main>
      }
    >
      <AuthGuardInner>{children}</AuthGuardInner>
    </Suspense>
  );
}
