'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { getBackendStatus, type BackendStatus } from '@/lib/api';

const LINKS = [
  { href: '/', label: 'Home' },
  { href: '/documents', label: 'Documents' },
  { href: '/chats', label: 'Chats' },
  { href: '/graph', label: 'Graph explorer' },
];

export default function TopNav() {
  const pathname = usePathname();
  const [status, setStatus] = useState<BackendStatus | null | undefined>(undefined);

  useEffect(() => {
    void getBackendStatus().then(setStatus);
  }, []);

  const isActive = (href: string) => {
    if (href === '/') return pathname === '/';
    // The chat detail page lives at /chat/[id], so it counts as the Chats tab.
    if (href === '/chats') return pathname === '/chats' || pathname.startsWith('/chat/');
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  return (
    <header className="topbar">
      <Link href="/" className="brand">
        <span className="brand-mark" aria-hidden>
          <i />
          <i />
          <i />
        </span>
        Finsk
      </Link>
      <nav className="topbar-links" aria-label="Main navigation">
        {LINKS.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className={`topbar-link ${isActive(link.href) ? 'is-active' : ''}`}
            aria-current={isActive(link.href) ? 'page' : undefined}
          >
            {link.label}
          </Link>
        ))}
      </nav>
      <span className={`status-pill ${status ? 'ok' : status === null ? 'down' : ''}`}>
        <span className="dot" />
        {status === undefined ? 'Checking…' : status ? 'API online' : 'API offline'}
      </span>
    </header>
  );
}
