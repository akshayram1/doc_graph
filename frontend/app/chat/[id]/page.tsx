'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import ChatPanel from '@/components/ChatPanel';
import DocToggleBar from '@/components/DocToggleBar';
import { ConfirmDialog } from '@/components/Dialogs';
import GraphVisualizer from '@/components/GraphVisualizer';
import TopNav from '@/components/TopNav';
import {
  deleteChat,
  getChat,
  listGraphs,
  updateChat,
  type ChatSession,
  type GraphInfo,
} from '@/lib/api';

export default function ChatPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();

  const [chat, setChat] = useState<ChatSession | null>(null);
  const [graphs, setGraphs] = useState<GraphInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [highlighted, setHighlighted] = useState<string[]>([]);
  const [focus, setFocus] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ text: string; n: number } | null>(null);
  const [showGraph, setShowGraph] = useState(true);
  const [editingTitle, setEditingTitle] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [split, setSplit] = useState(44);
  const splitRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setChat(null);
    setHighlighted([]);
    setFocus(null);
    Promise.all([getChat(id), listGraphs()])
      .then(([c, g]) => {
        setChat(c);
        setGraphs(g);
        setError(null);
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Chat not found'));
  }, [id]);

  useEffect(() => {
    const syncChat = () => {
      void getChat(id).then(setChat).catch(() => {});
    };
    window.addEventListener('gm:chats-changed', syncChat);
    return () => window.removeEventListener('gm:chats-changed', syncChat);
  }, [id]);

  const graphById = useMemo(() => new Map(graphs.map((g) => [g.id, g])), [graphs]);

  const changeScope = async (ids: string[]) => {
    if (!chat) return;
    setFocus(null);
    setChat({ ...chat, graph_ids: ids }); // optimistic
    try {
      setChat(await updateChat(chat.id, { graph_ids: ids }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update the chat');
    }
  };

  const handleExecuteDeleteChat = async () => {
    if (!chat) return;
    try {
      await deleteChat(chat.id);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('gm:chats-changed'));
      }
      router.push('/');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not delete the chat');
    }
  };

  const rename = async (title: string) => {
    setEditingTitle(false);
    if (!chat || !title.trim() || title === chat.title) return;
    setChat(await updateChat(chat.id, { title }));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('gm:chats-changed'));
    }
  };

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const box = splitRef.current?.getBoundingClientRect();
    if (!box) return;
    const move = (ev: PointerEvent) => {
      setSplit(Math.min(70, Math.max(28, ((ev.clientX - box.left) / box.width) * 100)));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('is-resizing');
    };
    document.body.classList.add('is-resizing');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div className="chat-app">
      <TopNav />

      <main className="chat-main">
        <header className="chat-top">
          <div className="chat-top-row">
            {editingTitle && chat ? (
              <input
                className="title-input"
                defaultValue={chat.title}
                autoFocus
                onBlur={(e) => void rename(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void rename((e.target as HTMLInputElement).value);
                  if (e.key === 'Escape') setEditingTitle(false);
                }}
              />
            ) : (
              <h1 className="chat-title" onDoubleClick={() => setEditingTitle(true)} title="Double-click to rename">
                {chat?.title ?? (error ? 'Chat not found' : 'Loading…')}
              </h1>
            )}
            <span className="spacer" />
            {chat && (
              <button type="button" className="btn btn-sm btn-danger" onClick={() => setShowDeleteConfirm(true)}>
                Delete chat
              </button>
            )}
            <button
              type="button"
              className={`btn btn-sm ${showGraph ? 'btn-ghost' : ''}`}
              onClick={() => setShowGraph((v) => !v)}
            >
              {showGraph ? 'Hide graph' : 'Show graph'}
            </button>
          </div>
          {chat && (
            <DocToggleBar
              graphs={graphs}
              selected={chat.graph_ids}
              onChange={(ids) => void changeScope(ids)}
              label="Chatting with"
            />
          )}
        </header>

        {error && !chat && (
          <div className="center-note">
            <strong>{error}</strong>
            <button type="button" className="btn" onClick={() => router.push('/')}>
              Back to home
            </button>
          </div>
        )}

        {chat && (
          <div
            ref={splitRef}
            className={`split ${showGraph ? '' : 'split-single'}`}
            style={showGraph ? { gridTemplateColumns: `${split}% 8px 1fr` } : undefined}
          >
            <ChatPanel
              chat={chat}
              graphs={graphs}
              onChat={(c) => {
                setChat(c);
              }}
              onSources={setHighlighted}
              onSourceClick={(uid) => {
                setShowGraph(true);
                setFocus(null);
                requestAnimationFrame(() => setFocus(uid));
              }}
              activeSource={focus}
              draft={draft}
            />

            {showGraph && (
              <>
                <div className="split-handle" onPointerDown={startResize} title="Drag to resize" />
                <div className="chat-graph-pane">
                  <GraphVisualizer
                    graphs={graphs}
                    graphIds={chat.graph_ids}
                    highlightedUids={highlighted}
                    focusUid={focus}
                    onSelectNode={setFocus}
                    onAskAbout={(node) =>
                      setDraft({ text: `Tell me about ${node.label}`, n: Date.now() })
                    }
                    title={chat.graph_ids.length > 1 ? `${chat.graph_ids.length} documents` : graphById.get(chat.graph_ids[0])?.name ?? 'Graph'}
                  />
                </div>
              </>
            )}
          </div>
        )}
      </main>

      {showDeleteConfirm && chat && (
        <ConfirmDialog
          title="Delete chat"
          message={`Are you sure you want to delete the chat "${chat.title}"? This action cannot be undone.`}
          confirmLabel="Delete Chat"
          isDanger
          onConfirm={handleExecuteDeleteChat}
          onClose={() => setShowDeleteConfirm(false)}
        />
      )}
    </div>
  );
}
