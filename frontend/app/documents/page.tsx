'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import TopNav from '@/components/TopNav';
import { ConfirmDialog, UploadDialog } from '@/components/Dialogs';

import {
  createChat,
  deleteGraph,
  listChats,
  listGraphs,
  type ChatSummary,
  type GraphInfo,
} from '@/lib/api';
import { plural, timeAgo } from '@/lib/format';

export default function DocumentsPage() {
  const router = useRouter();
  const [graphs, setGraphs] = useState<GraphInfo[] | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [showUpload, setShowUpload] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [graphToDelete, setGraphToDelete] = useState<GraphInfo | null>(null);

  const refresh = useCallback(async () => {
    const [graphsResult, chatsResult] = await Promise.allSettled([listGraphs(), listChats()]);
    if (graphsResult.status === 'fulfilled') {
      setGraphs(graphsResult.value);
    } else {
      setGraphs([]);
    }
    if (chatsResult.status === 'fulfilled') {
      setChats(chatsResult.value);
    }
    const failed = [graphsResult, chatsResult].find((result) => result.status === 'rejected');
    if (failed?.status === 'rejected') {
      const cause = failed.reason;
      setError(cause instanceof Error ? cause.message : 'Could not reach the API');
    } else {
      setError(null);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const graphById = useMemo(() => new Map((graphs ?? []).map((g) => [g.id, g])), [graphs]);

  const quickChat = async (ids: string[]) => {
    const chat = await createChat(ids);
    router.push(`/chat/${chat.id}`);
  };

  const handleConfirmDeleteGraph = async () => {
    if (!graphToDelete) return;
    const target = graphToDelete;
    // Optimistic instant UI update
    setGraphs((prev) => (prev ?? []).filter((x) => x.id !== target.id));
    setPicked((prev) => prev.filter((id) => id !== target.id));
    try {
      await deleteGraph(target.id);
      void refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not delete document');
      void refresh();
    }
  };

  const togglePick = (id: string) =>
    setPicked((prev) => (prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]));

  return (
    <div className="app">
      <TopNav />
      <main className="workspace">
        <section className="ws-hero">
          <div>
            <h1>Documents</h1>
            <p className="muted">
              Upload a PDF or CSV — each file becomes its own knowledge graph you can chat with and explore.
            </p>
          </div>
          <div className="ws-hero-actions">
            <button type="button" className="btn" onClick={() => setShowUpload(true)}>
              ＋ Add document
            </button>
          </div>
        </section>

        {error && <div className="alert alert-error">{error}</div>}
        {notice && (
          <div className="alert alert-ok" onClick={() => setNotice(null)}>
            {notice}
          </div>
        )}

        <section className="ws-section">
          <div className="ws-section-head">
            <h2>
              All documents <span className="count">{graphs?.length ?? 0}</span>
            </h2>
            {picked.length > 0 && (
              <div className="pick-bar">
                <span>{picked.length} selected</span>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setPicked([])}>
                  Clear
                </button>
                <Link className="btn btn-sm btn-ghost" href={`/graph?ids=${picked.join(',')}`}>
                  {picked.length > 1 ? 'View together' : 'View graph'}
                </Link>
                <button type="button" className="btn btn-sm" onClick={() => void quickChat(picked)}>
                  Chat with {picked.length > 1 ? `these ${picked.length}` : 'this'}
                </button>
              </div>
            )}
          </div>

          <div className="doc-grid">
            {graphs === null &&
              [0, 1].map((i) => <div key={i} className="doc-card skeleton" aria-hidden />)}

            {graphs?.map((g) => {
              const on = picked.includes(g.id);
              const chatCount = chats.filter((c) => c.graph_ids.includes(g.id)).length;
              return (
                <article
                  key={g.id}
                  className={`doc-card ${on ? 'is-picked' : ''}`}
                  style={{ ['--doc' as string]: g.color }}
                >
                  <button
                    type="button"
                    className="doc-check"
                    onClick={() => togglePick(g.id)}
                    aria-pressed={on}
                    aria-label={`Select ${g.name}`}
                    title="Select to chat with several documents at once"
                  >
                    {on ? '✓' : ''}
                  </button>
                  <div className="doc-card-body" onClick={() => togglePick(g.id)}>
                    <span className="doc-chip">{/\.([a-z0-9]{1,5})$/i.exec(g.filename)?.[1].toUpperCase() ?? 'DOC'}</span>
                    <h3>{g.name}</h3>
                    <p className="muted doc-file" title={g.filename}>
                      {g.filename}
                    </p>
                    <div className="doc-stats">
                      <span>
                        <b>{g.node_count}</b> nodes
                      </span>
                      <span>
                        <b>{g.edge_count}</b> links
                      </span>
                      <span>
                        <b>{chatCount}</b> {plural(chatCount, 'chat')}
                      </span>
                    </div>
                  </div>
                  <div className="doc-actions">
                    <button type="button" className="btn btn-sm" onClick={() => void quickChat([g.id])}>
                      Chat
                    </button>
                    <Link className="btn btn-sm btn-ghost" href={`/graph?ids=${g.id}`}>
                      Graph
                    </Link>
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => setGraphToDelete(g)}>
                      Delete
                    </button>
                    <span className="spacer" />
                    <span className="muted tiny">{timeAgo(g.created_at)}</span>
                  </div>
                </article>
              );
            })}
          </div>

          {graphs !== null && graphs.length === 0 && !error && (
            <div className="empty-card">
              <strong>No documents yet</strong>
              <p className="muted">Upload your first PDF or CSV to build a knowledge graph.</p>
            </div>
          )}
        </section>
      </main>

      {showUpload && (
        <UploadDialog
          onClose={() => setShowUpload(false)}
          onUploaded={(result) => {
            setShowUpload(false);
            setNotice(
              `“${result.graph.name}” is ready: ${result.extracted_nodes} nodes, ${result.graph.edge_count} links.`
            );
            setPicked((prev) => [...prev, result.graph.id]);
            void refresh();
          }}
        />
      )}

      {graphToDelete && (
        <ConfirmDialog
          title="Delete document graph"
          message={`Are you sure you want to delete “${graphToDelete.name}” and its ${graphToDelete.node_count} nodes? The nodes will be removed from vector storage. Chats keep their text messages but lose this document graph.`}
          confirmLabel="Delete Document"
          onConfirm={handleConfirmDeleteGraph}
          onClose={() => setGraphToDelete(null)}
        />
      )}

    </div>
  );
}
