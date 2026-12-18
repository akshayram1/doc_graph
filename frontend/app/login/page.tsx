'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/components/AuthProvider';
import ThemeToggle from '@/components/ThemeToggle';

const ERROR_MESSAGES: Record<string, string> = {
  cancelled: 'Google sign-in was cancelled. Click the button below when you are ready to try again.',
  network_error:
    'Could not connect to Google. Please check your internet connection and try again.',
  invalid_token:
    'Google returned an invalid or unverified token. Please sign in again.',
  token_exchange_failed:
    'Google rejected the authorization exchange. Check GOOGLE_CLIENT_SECRET and GOOGLE_REDIRECT_URI in your .env file.',
  invalid_state:
    'Your sign-in state expired or did not match. Please try signing in again.',
  session_expired:
    'Your session expired. Please sign in with Google again to continue.',
  oauth_not_configured:
    'Google OAuth is not configured yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to the root .env file and restart the backend.',
  oauth_failed: 'Google authentication could not be completed. Please try again.',
};

function LoginContent() {
  const searchParams = useSearchParams();
  const { oauthConfigured, authError } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);

  const errorCode = searchParams.get('error');
  const nextPath = searchParams.get('next') || '/';

  useEffect(() => {
    const syncOnline = () => setIsOffline(!navigator.onLine);
    syncOnline();
    window.addEventListener('online', syncOnline);
    window.addEventListener('offline', syncOnline);
    return () => {
      window.removeEventListener('online', syncOnline);
      window.removeEventListener('offline', syncOnline);
    };
  }, []);

  const displayError = useMemo(() => {
    if (localError) return localError;
    if (isOffline) {
      return 'You appear to be offline. Connect to the internet to sign in with Google.';
    }
    if (errorCode) {
      return ERROR_MESSAGES[errorCode] || ERROR_MESSAGES.oauth_failed;
    }
    if (!oauthConfigured) {
      return ERROR_MESSAGES.oauth_not_configured;
    }
    if (authError) {
      return authError;
    }
    return null;
  }, [authError, errorCode, isOffline, localError, oauthConfigured]);

  const handleGoogleLogin = () => {
    setLocalError(null);
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setLocalError('No internet connection detected. Please reconnect and try again.');
      return;
    }
    if (!oauthConfigured) {
      setLocalError(ERROR_MESSAGES.oauth_not_configured);
      return;
    }
    setSubmitting(true);
    const safeNext = nextPath.startsWith('/') && !nextPath.startsWith('//') ? nextPath : '/';
    const url = `/api/auth/google?next=${encodeURIComponent(safeNext)}`;
    window.location.assign(url);
  };

  return (
    <main className="login-page">
      <div className="login-theme-corner">
        <ThemeToggle />
      </div>

      <section className="login-card" aria-labelledby="login-title">
        <div className="login-brand-row">
          <span className="login-logo-mark" aria-hidden="true">
            <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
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
          <span className="login-brand-name">Graph Mentor</span>
        </div>

        <h1 id="login-title" className="login-title">
          Sign in to your workspace
        </h1>
        <p className="login-subtitle">
          Access your private knowledge graphs, uploaded PDFs &amp; CSVs, and multi-document AI chats.
        </p>

        {displayError && (
          <div className="login-alert" role="alert">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="login-alert-icon"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            <span>{displayError}</span>
          </div>
        )}

        <button
          type="button"
          className="gsi-material-button"
          onClick={handleGoogleLogin}
          disabled={submitting || isOffline}
          aria-busy={submitting}
        >
          <span className="gsi-material-button-state" aria-hidden="true" />
          <span className="gsi-material-button-content-wrapper">
            <span className="gsi-material-button-icon" aria-hidden="true">
              {/* Official Google "G" multi-color logo SVG (unmodified proportions & colors) */}
              <svg
                version="1.1"
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 48 48"
                width="20"
                height="20"
                style={{ display: 'block' }}
              >
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                />
                <path fill="none" d="M0 0h48v48H0z" />
              </svg>
            </span>
            <span className="gsi-material-button-contents">
              {submitting ? 'Redirecting to Google…' : 'Sign in with Google'}
            </span>
          </span>
        </button>

        <div className="login-security-note">
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
          <span>Secured with Google OAuth 2.0, PKCE &amp; HTTP-only session tokens</span>
        </div>
      </section>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <main className="auth-gate-shell" aria-busy="true">
          <div className="auth-gate-card">
            <span className="gx-spinner" aria-hidden="true" />
            <p className="auth-gate-text">Loading sign-in…</p>
          </div>
        </main>
      }
    >
      <LoginContent />
    </Suspense>
  );
}
