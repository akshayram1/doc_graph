'use client';

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listChats, listGraphs, type ChatSummary, type GraphInfo } from '@/lib/api';

type CommandItem = {
  id: string;
  group: 'Pages' | 'Documents' | 'Chats' | 'Actions';
  label: string;
  hint?: string;
  run: () => void;
};

const PAGES = [
  { href: '/', label: 'Home' },
  { href: '/documents', label: 'Documents' },
  { href: '/chats', label: 'Chats' },
  { href: '/graph', label: 'Graph explorer' },
];

export default function CommandPalette() {
  const router = useRouter();
  const pathname = usePathname();
  const reduceMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [graphs, setGraphs] = useState<GraphInfo[]>([]);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const close = useCallback(() => {
    setOpen(false);
    setQuery('');
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((prev) => !prev);
      } else if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('gm:open-command', onOpen);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('gm:open-command', onOpen);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    window.setTimeout(() => inputRef.current?.focus(), 20);
    Promise.allSettled([listGraphs(), listChats()]).then(([g, c]) => {
      if (g.status === 'fulfilled') setGraphs(g.value);
      if (c.status === 'fulfilled') setChats(c.value);
    });
  }, [open]);

  useEffect(() => {
    close();
  }, [pathname, close]);

  const items = useMemo<CommandItem[]>(() => {
    const pages: CommandItem[] = PAGES.map((page) => ({
      id: `page-${page.href}`,
      group: 'Pages',
      label: page.label,
      hint: 'Page',
      run: () => router.push(page.href),
    }));
    const docs: CommandItem[] = graphs.map((graph) => ({
      id: `doc-${graph.id}`,
      group: 'Documents',
      label: graph.name,
      hint: `${graph.node_count} nodes`,
      run: () => router.push(`/graph?ids=${encodeURIComponent(graph.id)}`),
    }));
    const chatItems: CommandItem[] = chats.map((chat) => ({
      id: `chat-${chat.id}`,
      group: 'Chats',
      label: chat.title || 'Untitled chat',
      hint: 'Open chat',
      run: () => router.push(`/chat/${chat.id}`),
    }));
    const actions: CommandItem[] = [
      {
        id: 'action-new-chat',
        group: 'Actions',
        label: 'Start a new chat',
        hint: 'Action',
        run: () => window.dispatchEvent(new Event('gm:new-chat')),
      },
      {
        id: 'action-settings',
        group: 'Actions',
        label: 'Open settings',
        hint: 'Theme, profile, tasks',
        run: () => window.dispatchEvent(new Event('gm:open-dashboard')),
      },
    ];
    return [...actions, ...pages, ...docs, ...chatItems];
  }, [graphs, chats, router]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 14);
    return items.filter((item) => `${item.label} ${item.group}`.toLowerCase().includes(q)).slice(0, 18);
  }, [items, query]);

  useEffect(() => {
    setActive(0);
  }, [query, open]);

  const choose = (item: CommandItem | undefined) => {
    if (!item) return;
    close();
    item.run();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(filtered[active]);
    }
  };

  useEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    row?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  let lastGroup = '';

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="cmdk-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.16 }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) close();
          }}
        >
          <motion.div
            className="cmdk-panel"
            role="dialog"
            aria-modal="true"
            aria-label="Command palette"
            initial={{ opacity: 0, y: reduceMotion ? 0 : -10, scale: reduceMotion ? 1 : 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: reduceMotion ? 0 : -6, scale: reduceMotion ? 1 : 0.98 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="cmdk-input-row">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <input
                ref={inputRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={onKeyDown}
                placeholder="Jump to a page, document, or chat…"
                aria-label="Search commands"
              />
              <kbd>Esc</kbd>
            </div>
            <div className="cmdk-list" ref={listRef} role="listbox" aria-label="Commands">
              {filtered.length === 0 && <div className="cmdk-empty">No matches. Try another word.</div>}
              {filtered.map((item, index) => {
                const showGroup = item.group !== lastGroup;
                lastGroup = item.group;
                return (
                  <div key={item.id}>
                    {showGroup && <div className="cmdk-group">{item.group}</div>}
                    <button
                      type="button"
                      role="option"
                      aria-selected={index === active}
                      data-index={index}
                      className={`cmdk-item ${index === active ? 'is-active' : ''}`}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => choose(item)}
                    >
                      <span className="cmdk-item-label">{item.label}</span>
                      {item.hint && <span className="cmdk-item-hint">{item.hint}</span>}
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="cmdk-foot">
              <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
              <span><kbd>Enter</kbd> open</span>
              <span><kbd>Ctrl</kbd><kbd>K</kbd> toggle</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
