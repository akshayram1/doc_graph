import { NextResponse, type NextRequest } from 'next/server';

const COOKIE_NAME = 'gm_session';
const PUBLIC_PATHS = ['/login'];

function b64UrlToUint8Array(segment: string): Uint8Array {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function isValidSessionCookie(token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;

  const [headerB64, payloadB64, sigB64] = parts;
  try {
    const header = JSON.parse(new TextDecoder().decode(b64UrlToUint8Array(headerB64))) as { alg?: string };
    if (header.alg !== 'HS256') return false;

    const payload = JSON.parse(new TextDecoder().decode(b64UrlToUint8Array(payloadB64))) as {
      sub?: string;
      exp?: number;
    };
    const now = Math.floor(Date.now() / 1000);
    if (!payload.sub || typeof payload.exp !== 'number' || payload.exp <= now) {
      return false;
    }

    const secret = process.env.AUTH_SECRET?.trim();
    if (secret) {
      const key = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['verify'],
      );
      const signature = b64UrlToUint8Array(sigB64);
      const signedInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
      const ok = await crypto.subtle.verify(
        'HMAC',
        key,
        signature.buffer as ArrayBuffer,
        signedInput,
      );
      if (!ok) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (
    pathname.startsWith('/api/') ||
    pathname.startsWith('/_next/') ||
    pathname === '/health' ||
    pathname === '/favicon.ico' ||
    /\.[a-z0-9]+$/i.test(pathname)
  ) {
    return NextResponse.next();
  }

  const isPublic = PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const hasSession = await isValidSessionCookie(request.cookies.get(COOKIE_NAME)?.value);

  if (!isPublic && !hasSession) {
    const loginUrl = new URL('/login', request.url);
    const nextPath = `${pathname}${search}`;
    if (nextPath && nextPath !== '/') {
      loginUrl.searchParams.set('next', nextPath);
    }
    return NextResponse.redirect(loginUrl);
  }

  if (pathname === '/login' && hasSession && !request.nextUrl.searchParams.get('error')) {
    return NextResponse.redirect(new URL('/', request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
