'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import TopNav from '@/components/TopNav';
import { NewChatDialog } from '@/components/Dialogs';
import { deleteChat, listChats, listGraphs, type ChatSummary, type GraphInfo } from '@/lib/api';
import { plural, timeAgo } from '@/lib/format';

export default function ChatsPage() {
  const [chats, setChats] = useState<ChatSummary[] | null>(null);
  const [graphs, setGraphs] = useState<GraphInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [chatList, graphList] = await Promise.all([listChats(), listGraphs()]);
      setChats(chatList);
      setGraphs(graphList);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not reach the API');
      setChats((prev) => prev ?? []);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const graphById = useMemo(() => new Map(graphs.map((g) => [g.id, g])), [graphs]);

  const removeChat = async (c: ChatSummary) => {
    if (!window.confirm(`Delete the chat “${c.title}”?`)) return;
    await deleteChat(c.id);
    await refresh();
  };

  return (
    <div className="app">
      <TopNav />
      <main className="workspace">
        <section className="ws-hero">
          <div>
            <h1>Chats</h1>
            <p className="muted">Every conversation answers from the document graphs you pick for it.</p>
          </div>
          <div className="ws-hero-actions">
            <button type="button" className="btn" onClick={() => setShowNew(true)} disabled={graphs.length === 0}>
              ＋ New chat
            </button>
          </div>
        </section>

        {error && <div className="alert alert-error">{error}</div>}

        <section className="ws-section">
          <div className="ws-section-head">
            <h2>
              All chats <span className="count">{chats?.length ?? 0}</span>
            </h2>
          </div>

          {chats === null ? (
            <p className="muted">Loading chats…</p>
          ) : chats.length === 0 ? (
            <div className="empty-card">
              <strong>No chats yet</strong>
              <p className="muted">
                {graphs.length > 0
                  ? 'Start one below — pick the documents it should answer from.'
                  : 'Add a document first, then start a chat on it.'}
              </p>
              {graphs.length > 0 ? (
                <button type="button" className="btn" onClick={() => setShowNew(true)}>
                  ＋ New chat
                </button>
              ) : (
                <Link className="btn" href="/documents">
                  Go to documents
                </Link>
              )}
            </div>
          ) : (
            <ul className="chat-list">
              {chats.map((c) => (
                <li key={c.id}>
                  <Link href={`/chat/${c.id}`} className="chat-row">
                    <div className="chat-row-top">
                      <strong className="chat-row-title">{c.title}</strong>
                      <span className="muted tiny">{timeAgo(c.updated_at)}</span>
                    </div>
                    {c.last_message && <p className="chat-row-last muted">{c.last_message.replace(/[*#`_]/g, '')}</p>}
                    <div className="chat-row-docs">
                      {c.graph_ids.length === 0 && <span className="muted tiny">No graph selected</span>}
                      {c.graph_ids.map((id) => {
                        const g = graphById.get(id);
                        return g ? (
                          <span key={id} className="mini-doc" style={{ ['--doc' as string]: g.color }}>
                            {g.name}
                          </span>
                        ) : null;
                      })}
                      <span className="spacer" />
                      <span className="muted tiny">{plural(c.message_count, 'message')}</span>
                    </div>
                  </Link>
                  <button type="button" className="btn btn-sm btn-danger chat-row-del" onClick={() => void removeChat(c)}>
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      {showNew && <NewChatDialog graphs={graphs} onClose={() => setShowNew(false)} />}
    </div>
  );
}
