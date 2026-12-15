'use client';

import { motion, useReducedMotion } from 'framer-motion';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createChat,
  deleteGraph,
  getBackendStatus,
  getChat,
  getDocumentPreview,
  getGraph,
  sendChatMessage,
  type ChatSummary,
  type GraphEdge,
  type GraphInfo,
  type GraphNode,
} from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { typeStyle } from '@/lib/nodeTypes';
import { toast } from '@/lib/toast';

const SUGGESTIONS = ['Summarize my latest document', 'What are the top skills?', 'How is placement connected?'];

function formatSize(bytes?: number) {
  if (!bytes || bytes <= 0) return null;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileType(graph: GraphInfo) {
  const ext = graph.filename.split('.').pop()?.toUpperCase();
  return ext === 'PDF' || ext === 'CSV' ? ext : 'DOC';
}

function CardSkeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="wd-skeleton" aria-hidden>
      {Array.from({ length: lines }).map((_, i) => (
        <span key={i} className={`skeleton-line ${i === 0 ? 'skeleton-line-lg' : i % 2 ? 'skeleton-line-sm' : 'skeleton-line-md'}`} />
      ))}
    </div>
  );
}

function EmptyMini({ title, text }: { title: string; text: string }) {
  return (
    <div className="wd-empty">
      <svg viewBox="0 0 120 64" width="120" height="64" aria-hidden>
        <line x1="22" y1="22" x2="56" y2="38" className="wd-empty-line" />
        <line x1="56" y1="38" x2="96" y2="20" className="wd-empty-line" />
        <line x1="56" y1="38" x2="70" y2="56" className="wd-empty-line" />
        <circle cx="22" cy="22" r="6" className="wd-empty-node" />
        <circle cx="56" cy="38" r="8" className="wd-empty-node is-hot" />
        <circle cx="96" cy="20" r="5" className="wd-empty-node" />
        <circle cx="70" cy="56" r="5" className="wd-empty-node" />
      </svg>
      <strong>{title}</strong>
      <span>{text}</span>
    </div>
  );
}

// ---------------------------------------------------------------- recent documents

function RecentDocuments({
  graphs,
  loading,
  onRefresh,
}: {
  graphs: GraphInfo[] | null;
  loading: boolean;
  onRefresh: () => void;
}) {
  const router = useRouter();
  const [sizes, setSizes] = useState<Record<string, { type: string | null; size?: number }>>({});
  const [deleting, setDeleting] = useState<string | null>(null);

  const recent = useMemo(
    () => [...(graphs ?? [])].sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at)).slice(0, 4),
    [graphs]
  );
  const idsKey = recent.map((g) => g.id).join(',');

  useEffect(() => {
    if (!recent.length) return;
    let cancelled = false;
    Promise.allSettled(recent.map((g) => getDocumentPreview(g.id))).then((results) => {
      if (cancelled) return;
      const next: Record<string, { type: string | null; size?: number }> = {};
      results.forEach((result, i) => {
        if (result.status === 'fulfilled') {
          next[recent[i].id] = { type: result.value.file_type, size: result.value.file_size };
        }
      });
      setSizes(next);
    });
    return () => {
      cancelled = true;
    };
  }, [idsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const openChat = async (graph: GraphInfo) => {
    try {
      const chat = await createChat([graph.id]);
      window.dispatchEvent(new Event('gm:chats-changed'));
      router.push(`/chat/${chat.id}`);
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : 'Could not start a chat', 'error');
    }
  };

  const removeGraph = async (graph: GraphInfo) => {
    setDeleting(graph.id);
    try {
      await deleteGraph(graph.id);
      toast(`Deleted “${graph.name}”`, 'success');
      onRefresh();
      window.dispatchEvent(new Event('gm:chats-changed'));
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : 'Could not delete the document', 'error');
    } finally {
      setDeleting(null);
    }
  };

  return (
    <article className="wd-card wd-recent" aria-labelledby="wd-recent-title">
      <div className="wd-head">
        <div>
          <span className="mono-label">Library</span>
          <h3 id="wd-recent-title">Recent documents</h3>
        </div>
        <Link href="/documents" className="wd-more">
          All documents →
        </Link>
      </div>
      {loading ? (
        <CardSkeleton lines={4} />
      ) : recent.length === 0 ? (
        <EmptyMini title="No documents yet" text="Upload a PDF or CSV to start your library." />
      ) : (
        <ul className="wd-doc-list">
          {recent.map((graph) => {
            const info = sizes[graph.id];
            const kind = info?.type?.toUpperCase() ?? fileType(graph);
            const size = formatSize(info?.size);
            return (
              <li key={graph.id} className="wd-doc-row">
                <span className={`wd-doc-chip wd-doc-chip-${kind.toLowerCase()}`}>{kind}</span>
                <div className="wd-doc-meta">
                  <strong title={graph.name}>{graph.name}</strong>
                  <span>
                    {size ? `${size} · ` : ''}
                    {graph.node_count} nodes · {timeAgo(graph.created_at)}
                  </span>
                </div>
                <div className="wd-doc-actions">
                  <Link href={`/graph?ids=${encodeURIComponent(graph.id)}`} className="wd-action">
                    Open
                  </Link>
                  <button type="button" className="wd-action" onClick={() => void openChat(graph)}>
                    Chat
                  </button>
                  <button
                    type="button"
                    className="wd-action wd-action-danger"
                    onClick={() => void removeGraph(graph)}
                    disabled={deleting === graph.id}
                  >
                    {deleting === graph.id ? 'Deleting…' : 'Delete'}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
}

// ---------------------------------------------------------------- top concepts

function TopConcepts({ graphs, loading }: { graphs: GraphInfo[] | null; loading: boolean }) {
  const [concepts, setConcepts] = useState<Array<{ node: GraphNode; degree: number }> | null>(null);

  const idsKey = useMemo(() => (graphs ?? []).map((g) => g.id).sort().join(','), [graphs]);

  useEffect(() => {
    if (!idsKey) {
      setConcepts([]);
      return;
    }
    let cancelled = false;
    setConcepts(null);
    getGraph(idsKey.split(','))
      .then((data) => {
        if (cancelled) return;
        const degree = new Map<string, number>();
        for (const edge of data.edges as GraphEdge[]) {
          degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1);
          degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1);
        }
        const ranked = data.nodes
          .map((node) => ({ node, degree: degree.get(node.uid) ?? 0 }))
          .sort((a, b) => b.degree - a.degree || a.node.label.localeCompare(b.node.label))
          .slice(0, 8);
        setConcepts(ranked);
      })
      .catch(() => {
        if (!cancelled) setConcepts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [idsKey]);

  const max = concepts?.reduce((m, item) => Math.max(m, item.degree), 0) || 1;
  const ready = concepts !== null && concepts.length > 0;

  return (
    <article className="wd-card wd-concepts" aria-labelledby="wd-concepts-title">
      <div className="wd-head">
        <div>
          <span className="mono-label">Connections</span>
          <h3 id="wd-concepts-title">Top concepts</h3>
        </div>
        <Link href="/graph" className="wd-more">
          Explore →
        </Link>
      </div>
      {loading || (concepts === null && idsKey) ? (
        <CardSkeleton lines={5} />
      ) : !idsKey || (concepts && concepts.length === 0) ? (
        <EmptyMini title="No concepts yet" text="Top connected nodes appear after you add a document." />
      ) : (
        <ul className="wd-bar-list">
          {concepts!.map((item, i) => (
            <li key={item.node.uid}>
              <Link
                href={`/graph?ids=${encodeURIComponent(item.node.graph_id)}&node=${encodeURIComponent(item.node.uid)}`}
                className="wd-bar-row"
              >
                <span className="wd-bar-label">
                  <span className="wd-bar-dot" style={{ background: typeStyle(item.node.type).cssColor }} />
                  <span className="wd-bar-name">{item.node.label}</span>
                  <span className="wd-bar-num">{item.degree}</span>
                </span>
                <span className="wd-bar-track">
                  <motion.span
                    className="wd-bar-fill"
                    initial={{ width: '0%' }}
                    animate={{ width: ready ? `${Math.max(8, (item.degree / max) * 100)}%` : '0%' }}
                    transition={{ duration: 0.7, delay: i * 0.05, ease: [0.22, 1, 0.36, 1] }}
                  />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

// ---------------------------------------------------------------- graph growth

function GraphGrowth({ graphs, loading }: { graphs: GraphInfo[] | null; loading: boolean }) {
  const reduce = useReducedMotion();
  const [range, setRange] = useState<7 | 30>(7);
  const [hover, setHover] = useState<number | null>(null);

  const points = useMemo(() => {
    const list = graphs ?? [];
    const now = new Date();
    now.setHours(23, 59, 59, 999);
    const out: Array<{ t: number; label: string; value: number }> = [];
    const start = new Date(now);
    start.setDate(start.getDate() - (range - 1));
    start.setHours(0, 0, 0, 0);
    for (let i = 0; i < range; i += 1) {
      const day = new Date(start);
      day.setDate(start.getDate() + i);
      day.setHours(23, 59, 59, 999);
      const nodes = list
        .filter((g) => +new Date(g.created_at) <= +day)
        .reduce((sum, g) => sum + g.node_count, 0);
      out.push({
        t: +day,
        label: day.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
        value: nodes,
      });
    }
    return out;
  }, [graphs, range]);

  const max = Math.max(1, ...points.map((p) => p.value));
  const w = 320;
  const h = 118;
  const padX = 8;
  const padTop = 10;
  const padBottom = 20;
  const xAt = (i: number) => padX + (i / Math.max(1, points.length - 1)) * (w - padX * 2);
  const yAt = (v: number) => padTop + (1 - v / max) * (h - padTop - padBottom);
  const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)} ${yAt(p.value).toFixed(1)}`).join(' ');
  const hoverPoint = hover !== null ? points[hover] : null;

  return (
    <article className="wd-card wd-growth" aria-labelledby="wd-growth-title">
      <div className="wd-head">
        <div>
          <span className="mono-label">Over time</span>
          <h3 id="wd-growth-title">Graph growth</h3>
        </div>
        <div className="wd-toggle" role="group" aria-label="Growth range">
          {([7, 30] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={range === value ? 'is-active' : ''}
              aria-pressed={range === value}
              onClick={() => {
                setRange(value);
                setHover(null);
              }}
            >
              {value} days
            </button>
          ))}
        </div>
      </div>
      {loading ? (
        <CardSkeleton lines={3} />
      ) : !graphs || graphs.length === 0 ? (
        <EmptyMini title="No growth yet" text="Your node count over time will show here." />
      ) : (
        <>
          <div className="wd-chart-wrap">
            <svg
              viewBox={`0 0 ${w} ${h}`}
              className="wd-chart"
              role="img"
              aria-label={`Nodes over the last ${range} days. Current total ${points[points.length - 1]?.value ?? 0} nodes.`}
              onPointerMove={(event) => {
                const box = event.currentTarget.getBoundingClientRect();
                const rel = (event.clientX - box.left) / box.width;
                const idx = Math.min(points.length - 1, Math.max(0, Math.round(rel * (points.length - 1))));
                setHover(idx);
              }}
              onPointerLeave={() => setHover(null)}
            >
              <line x1={padX} y1={h - padBottom} x2={w - padX} y2={h - padBottom} className="wd-chart-axis" />
              <motion.path
                key={range}
                d={d}
                fill="none"
                stroke="var(--accent)"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                initial={reduce ? { pathLength: 1 } : { pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: reduce ? 0 : 0.8, ease: 'easeOut' }}
              />
              {hover !== null && (
                <>
                  <line x1={xAt(hover)} y1={padTop} x2={xAt(hover)} y2={h - padBottom} className="wd-chart-guide" />
                  <circle cx={xAt(hover)} cy={yAt(points[hover].value)} r="4.5" fill="var(--accent)" stroke="var(--surface)" strokeWidth="2" />
                </>
              )}
              <text x={padX} y={h - 5} className="wd-chart-label">
                {points[0]?.label}
              </text>
              <text x={w - padX} y={h - 5} textAnchor="end" className="wd-chart-label">
                {points[points.length - 1]?.label}
              </text>
            </svg>
            {hoverPoint && (
              <div
                className="wd-chart-tip"
                style={{ left: `${(xAt(hover!) / w) * 100}%`, top: `${(yAt(hoverPoint.value) / h) * 100}%` }}
              >
                <strong>{hoverPoint.value.toLocaleString()} nodes</strong>
                <span>{hoverPoint.label}</span>
              </div>
            )}
          </div>
          <div className="wd-growth-foot">
            <span className="mono-label">Peak {max.toLocaleString()} nodes</span>
            <span className="mono-label">Now {points[points.length - 1]?.value.toLocaleString() ?? 0}</span>
          </div>
        </>
      )}
    </article>
  );
}

// ---------------------------------------------------------------- recent chats

type ChatPreview = { question: string; answer: string; cited: number };

function RecentChats({ chats, loading }: { chats: ChatSummary[] | null; loading: boolean }) {
  const [details, setDetails] = useState<Record<string, ChatPreview>>({});
  const recent = useMemo(
    () => [...(chats ?? [])].sort((a, b) => +new Date(b.updated_at) - +new Date(a.updated_at)).slice(0, 3),
    [chats]
  );
  const idsKey = recent.map((c) => c.id).join(',');

  useEffect(() => {
    if (!recent.length) return;
    let cancelled = false;
    Promise.allSettled(recent.map((c) => getChat(c.id))).then((results) => {
      if (cancelled) return;
      const next: Record<string, ChatPreview> = {};
      results.forEach((result, i) => {
        if (result.status !== 'fulfilled') return;
        const messages = result.value.messages;
        const lastUser = [...messages].reverse().find((m) => m.role === 'user');
        const lastBot = [...messages].reverse().find((m) => m.role === 'assistant');
        next[recent[i].id] = {
          question: lastUser?.content?.trim() || recent[i].title || 'Untitled chat',
          answer: lastBot?.content?.trim() || recent[i].last_message || '',
          cited: lastBot?.sources?.length ?? 0,
        };
      });
      setDetails(next);
    });
    return () => {
      cancelled = true;
    };
  }, [idsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <article className="wd-card wd-chats" aria-labelledby="wd-chats-title">
      <div className="wd-head">
        <div>
          <span className="mono-label">Conversations</span>
          <h3 id="wd-chats-title">Recent chats</h3>
        </div>
        <Link href="/chats" className="wd-more">
          All chats →
        </Link>
      </div>
      {loading ? (
        <CardSkeleton lines={4} />
      ) : recent.length === 0 ? (
        <EmptyMini title="No chats yet" text="Ask a question from the Quick ask box to start one." />
      ) : (
        <ul className="wd-chat-list">
          {recent.map((chat) => {
            const detail = details[chat.id];
            const question = detail?.question ?? (chat.title || 'Untitled chat');
            const answer = detail?.answer ?? chat.last_message ?? '';
            return (
              <li key={chat.id}>
                <Link href={`/chat/${chat.id}`} className="wd-chat-card">
                  <span className="wd-chat-q">{question}</span>
                  {answer && <span className="wd-chat-a">{answer.replace(/[#*_`>]/g, '').slice(0, 140)}</span>}
                  <span className="wd-chat-meta">
                    <span>{detail ? `${detail.cited} cited ${detail.cited === 1 ? 'node' : 'nodes'}` : `${chat.message_count} messages`}</span>
                    <span>{timeAgo(chat.updated_at)}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
}

// ---------------------------------------------------------------- quick ask

function QuickAsk({ graphs }: { graphs: GraphInfo[] | null }) {
  const router = useRouter();
  const reduce = useReducedMotion();
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [placeholder, setPlaceholder] = useState(SUGGESTIONS[0]);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (reduce) {
      setPlaceholder('Ask anything about your documents…');
      return;
    }
    let suggestion = 0;
    let chars = 0;
    let deleting = false;
    let timer = 0;
    const tick = () => {
      const word = SUGGESTIONS[suggestion];
      if (!deleting) {
        chars += 1;
        if (chars >= word.length) {
          setPlaceholder(word);
          deleting = true;
          timer = window.setTimeout(tick, 1500);
          return;
        }
      } else {
        chars -= 1;
        if (chars <= 0) {
          chars = 0;
          deleting = false;
          suggestion = (suggestion + 1) % SUGGESTIONS.length;
        }
      }
      setPlaceholder(word.slice(0, chars));
      timer = window.setTimeout(tick, deleting ? 26 : 62);
    };
    timer = window.setTimeout(tick, 500);
    return () => window.clearTimeout(timer);
  }, [reduce]);

  const submit = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const text = question.trim();
    if (!text || busy) return;
    if (!graphs || graphs.length === 0) {
      toast('Add a document first so the chat has something to read.', 'info');
      router.push('/documents');
      return;
    }
    setBusy(true);
    try {
      const chat = await createChat(graphs.map((g) => g.id), text.slice(0, 64));
      await sendChatMessage(chat.id, text);
      window.dispatchEvent(new Event('gm:chats-changed'));
      router.push(`/chat/${chat.id}`);
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : 'Could not start the chat', 'error');
      setBusy(false);
    }
  };

  return (
    <article className="wd-card wd-ask" aria-labelledby="wd-ask-title">
      <div className="wd-head">
        <div>
          <span className="mono-label">Quick ask</span>
          <h3 id="wd-ask-title">Ask your documents anything.</h3>
        </div>
      </div>
      <form className="wd-ask-form" onSubmit={(event) => void submit(event)}>
        <label className="sr-only" htmlFor="home-quick-ask">
          Ask a question about your documents
        </label>
        <input
          id="home-quick-ask"
          ref={inputRef}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder={placeholder}
          disabled={busy}
          autoComplete="off"
        />
        <button type="submit" className="btn wd-ask-send" disabled={busy || !question.trim()}>
          {busy ? 'Opening…' : 'Ask'}
        </button>
      </form>
      <div className="wd-ask-chips">
        {SUGGESTIONS.map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            className="wd-chip"
            onClick={() => {
              setQuestion(suggestion);
              inputRef.current?.focus();
            }}
          >
            {suggestion}
          </button>
        ))}
      </div>
    </article>
  );
}

// ---------------------------------------------------------------- system status

function SystemStatus() {
  const [state, setState] = useState<{ online: boolean | null; ms: number | null; at: Date | null }>({
    online: null,
    ms: null,
    at: null,
  });

  const ping = useCallback(async () => {
    const t0 = performance.now();
    const status = await getBackendStatus();
    setState({ online: status !== null, ms: Math.round(performance.now() - t0), at: new Date() });
  }, []);

  useEffect(() => {
    void ping();
    const timer = window.setInterval(() => void ping(), 30000);
    return () => window.clearInterval(timer);
  }, [ping]);

  const online = state.online;

  return (
    <article className="wd-card wd-status" aria-labelledby="wd-status-title">
      <div className="wd-head">
        <div>
          <span className="mono-label">System</span>
          <h3 id="wd-status-title">System status</h3>
        </div>
      </div>
      <div className="wd-status-row">
        <span className={`wd-pulse ${online === false ? 'is-down' : online ? 'is-online' : ''}`} aria-hidden />
        <span className="wd-status-text">
          {online === null ? 'Checking the API…' : online ? 'API online' : 'API offline'}
        </span>
      </div>
      <div className="wd-status-grid">
        <div>
          <span className="mono-label">Response</span>
          <strong>{state.ms === null ? '—' : `${state.ms} ms`}</strong>
        </div>
        <div>
          <span className="mono-label">Checked</span>
          <strong>{state.at ? state.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}</strong>
        </div>
      </div>
    </article>
  );
}

// ---------------------------------------------------------------- layout

export default function DashboardWidgets({
  graphs,
  chats,
  loading,
  onRefresh,
}: {
  graphs: GraphInfo[] | null;
  chats: ChatSummary[] | null;
  loading: boolean;
  onRefresh: () => void;
}) {
  return (
    <section className="dash-studio" aria-label="Dashboard">
      <div className="dash-grid">
        <div className="dash-cell dash-ask">
          <QuickAsk graphs={graphs} />
        </div>
        <div className="dash-cell dash-status">
          <SystemStatus />
        </div>
        <div className="dash-cell dash-recent">
          <RecentDocuments graphs={graphs} loading={loading} onRefresh={onRefresh} />
        </div>
        <div className="dash-cell dash-concepts">
          <TopConcepts graphs={graphs} loading={loading} />
        </div>
        <div className="dash-cell dash-growth">
          <GraphGrowth graphs={graphs} loading={loading} />
        </div>
        <div className="dash-cell dash-chats">
          <RecentChats chats={chats} loading={loading} />
        </div>
      </div>
    </section>
  );
}
