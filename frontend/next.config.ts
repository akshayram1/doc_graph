import type { NextConfig } from 'next';
import fs from 'fs';
import path from 'path';
import { loadEnvConfig } from '@next/env';

function findRoot(): string {
  const start = process.cwd();
  const candidates = [start, path.resolve(start, '..'), path.resolve(start, '../..')];

  for (const dir of candidates) {
    if (
      fs.existsSync(path.join(dir, '.env')) &&
      fs.existsSync(path.join(dir, 'backend')) &&
      fs.existsSync(path.join(dir, 'frontend'))
    ) {
      return dir;
    }
  }

  return path.resolve(start, '..');
}

const rootDir = findRoot();
const { combinedEnv } = loadEnvConfig(rootDir);
const apiUrl = (
  process.env.NEXT_PUBLIC_API_URL ||
  combinedEnv.NEXT_PUBLIC_API_URL ||
  'http://127.0.0.1:8000'
).replace(/\/$/, '');

const nextConfig: NextConfig = {
  outputFileTracingRoot: rootDir,
  env: {
    NEXT_PUBLIC_API_URL: apiUrl,
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      { source: '/health', destination: `${apiUrl}/health` },
      // Proxy the API from config, not a route handler: the handler was dropped from
      // Next's route table mid-session, and its 180s timeout could not survive a
      // large upload. Rewrites stream the body and pass any status straight through.
      { source: '/api/:path*', destination: `${apiUrl}/api/:path*` },
    ];
  },
};

export default nextConfig;
