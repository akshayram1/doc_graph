'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { listChats } from '@/lib/api';

export default function ChatsPage() {
  const router = useRouter();

  useEffect(() => {
    listChats()
      .then((chats) => {
        if (chats && chats.length > 0) {
          router.replace(`/chat/${chats[0].id}`);
        } else {
          router.replace('/documents');
        }
      })
      .catch(() => {
        router.replace('/documents');
      });
  }, [router]);

  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', color: 'var(--ink-faint)' }}>
      <p>Opening chat…</p>
    </div>
  );
}
