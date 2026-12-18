'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Markdown from '@/components/Markdown';
import {
  getGraph,
  sendChatMessage,
  type ChatSession,
  type GraphData,
  type GraphInfo,
  type StoredMessage,
} from '@/lib/api';
import { typeStyle } from '@/lib/nodeTypes';
import { useProfileAndTasks } from '@/lib/useProfileAndTasks';

type Props = {
  chat: ChatSession;
  graphs: GraphInfo[];
  onChat: (chat: ChatSession) => void;
  onSources: (uids: string[]) => void;
  onSourceClick: (uid: string) => void;
  activeSource?: string | null;
  /** Text pushed in from elsewhere (e.g. "Ask about this" in the graph). */
  draft?: { text: string; n: number } | null;
};

/** The model's "nothing matched" phrasing — answer with a gentle nudge instead of plain text. */
const NO_RESULT = /couldn['’]t find|could not find|didn['’]t find|no (matching|relevant|related) (nodes|results|information)|not able to find/i;

function buildSuggestions(docs: GraphInfo[], graphData: GraphData | null): string[] {
  if (docs.length === 0) return [];

  const nodes = graphData?.nodes ?? [];
  const edges = graphData?.edges ?? [];

  if (nodes.length > 0) {
    const degree = new Map<string, number>();
    for (const edge of edges) {
      degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1);
      degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1);
    }

    const ranked = [...nodes]
      .filter((n) => n.label && n.label.trim().length > 1)
      .sort((a, b) => (degree.get(b.uid) ?? 0) - (degree.get(a.uid) ?? 0) || a.label.localeCompare(b.label));

    const genericLabels = new Set(['file', 'data', 'user', 'users', 'system', 'item', 'items', 'type', 'page', 'document']);
    const seenLabels = new Set<string>();
    const uniqueRanked = ranked.filter((n) => {
      const key = n.label.trim().toLowerCase();
      if (seenLabels.has(key)) return false;
      seenLabels.add(key);
      return true;
    });
    const specificNodes = uniqueRanked.filter((n) => !genericLabels.has(n.label.trim().toLowerCase()));
    const topNodes = specificNodes.length >= 3 ? specificNodes : uniqueRanked;

    if (docs.length === 1) {
      const name = docs[0].name;
      const list = [`Summarize “${name}” and its key topics`];
      if (topNodes[0]) {
        list.push(`Explain ${topNodes[0].label} in “${name}”`);
      }
      if (topNodes[1] && topNodes[2]) {
        list.push(`How do ${topNodes[1].label} and ${topNodes[2].label} relate?`);
      } else if (topNodes[1]) {
        list.push(`How does ${topNodes[1].label} work?`);
      }
      if (list.length === 3) return list;
    } else {
      const [a, b] = docs;
      const crossEdge = edges.find((e) => e.cross);
      const crossNode = crossEdge ? nodes.find((n) => n.uid === crossEdge.source || n.uid === crossEdge.target) : null;
      return [
        `Compare “${a.name}” and “${b.name}”`,
        crossNode
          ? `How does ${crossNode.label} appear across these documents?`
          : 'Which topics or concepts appear in more than one document?',
        'Summarize each document in two lines',
      ];
    }
  }

  if (docs.length === 1) {
    const name = docs[0].name;
    return [
      `Summarize “${name}” in a few bullet points`,
      `What are the main topics covered in “${name}”?`,
      `What are the most connected concepts in “${name}”?`,
    ];
  }

  const [a, b] = docs;
  return [
    `Compare “${a.name}” and “${b.name}”`,
    'Which topics appear in more than one document?',
    'Summarize each document in two lines',
  ];
}

export default function ChatPanel({ chat, graphs, onChat, onSources, onSourceClick, activeSource, draft }: Props) {
  const [input, setInput] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [welcomeGraph, setWelcomeGraph] = useState<GraphData | null>(null);
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(null);
  const [flashQuestionId, setFlashQuestionId] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  const questionRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const flashTimerRef = useRef<number | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const { logProjectTask } = useProfileAndTasks();

  const graphById = useMemo(() => new Map(graphs.map((g) => [g.id, g])), [graphs]);
  const scopeDocs = useMemo(
    () => chat.graph_ids.map((id) => graphById.get(id)).filter(Boolean) as GraphInfo[],
    [chat.graph_ids, graphById]
  );
  const noScope = scopeDocs.length === 0;
  const userQuestions = useMemo(
    () => chat.messages.filter((m) => m.role === 'user'),
    [chat.messages]
  );
  const starterQuestions = useMemo(
    () => buildSuggestions(scopeDocs, welcomeGraph),
    [scopeDocs, welcomeGraph]
  );

  const scopeKey = chat.graph_ids.join(',');

  useEffect(() => {
    if (chat.messages.length > 0 || chat.graph_ids.length === 0) {
      return;
    }
    let cancelled = false;
    getGraph(chat.graph_ids)
      .then((data) => {
        if (!cancelled) setWelcomeGraph(data);
      })
      .catch(() => {
        if (!cancelled) setWelcomeGraph(null);
      });
    return () => {
      cancelled = true;
    };
  }, [chat.id, chat.messages.length, scopeKey, chat.graph_ids]);

  useEffect(() => {
    if (userQuestions.length > 0) {
      setActiveQuestionId(userQuestions[userQuestions.length - 1].id);
    } else {
      setActiveQuestionId(null);
    }
  }, [userQuestions]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const container = logRef.current;
    if (!container || userQuestions.length === 0) return;

    const updateActiveFromScroll = () => {
      const containerTop = container.getBoundingClientRect().top;
      let currentId = userQuestions[0].id;
      for (const q of userQuestions) {
        const el = questionRefs.current.get(q.id);
        if (!el) continue;
        if (el.getBoundingClientRect().top - containerTop <= 140) {
          currentId = q.id;
        }
      }
      setActiveQuestionId(currentId);
    };

    container.addEventListener('scroll', updateActiveFromScroll, { passive: true });
    return () => container.removeEventListener('scroll', updateActiveFromScroll);
  }, [userQuestions]);

  const jumpToQuestion = (id: string) => {
    const el = questionRefs.current.get(id);
    if (!el) return;
    setActiveQuestionId(id);
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setFlashQuestionId(id);
    if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => {
      setFlashQuestionId(null);
    }, 1400);
  };

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [chat.messages.length, pending]);

  useEffect(() => {
    if (draft) {
      setInput(draft.text);
      inputRef.current?.focus();
    }
  }, [draft]);

  // Light up the sources of the latest answer when a chat opens.
  useEffect(() => {
    const last = [...chat.messages].reverse().find((m) => m.role === 'assistant');
    onSources(last?.sources.map((s) => s.uid) ?? []);
  }, [chat.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || pending || noScope) return;
    setPending(message);
    setInput('');
    setError(null);
    try {
      const turn = await sendChatMessage(chat.id, message);
      onChat(turn.chat);
      onSources(turn.reply.sources.map((s) => s.uid));
      if (turn.chat.title !== chat.title) {
        window.dispatchEvent(new Event('gm:chats-changed'));
      }
      
      // Auto-log real project task
      const shortMsg = message.length > 40 ? `${message.slice(0, 40)}…` : message;
      const count = turn.reply.sources.length;
      logProjectTask(
        'chat',
        `Query: ${shortMsg}`,
        count > 0 ? `Retrieved & linked ${count} graph node${count === 1 ? '' : 's'}` : 'Answered from conversation context'
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Chat request failed');
      setInput(message);
    } finally {
      setPending(null);
    }
  };

  const scopeChanged = (m: StoredMessage, prev?: StoredMessage) =>
    m.role === 'user' && (!prev || [...m.graph_ids].sort().join() !== [...(prev.graph_ids ?? [])].sort().join());

  return (
    <div className="chat">
      <div className="chat-log-wrap">
        <div
          ref={logRef}
          className={`chat-log ${userQuestions.length > 0 ? 'has-jump-rail' : ''}`}
        >
          {chat.messages.length === 0 && (
            <div className="chat-welcome">
              <div className="chat-welcome-mark" aria-hidden>
                <i />
                <i />
                <i />
              </div>
              <h3>{noScope ? 'Pick a graph to start' : 'Ask anything about'}</h3>
              {!noScope && (
                <div className="chat-welcome-docs">
                  {scopeDocs.map((g) => (
                    <span key={g.id} className="mini-doc">
                      {g.name}
                    </span>
                  ))}
                </div>
              )}
              <p className="muted">
                {noScope
                  ? 'Select one or more document graphs above. Answers come only from the graphs you select.'
                  : 'Answers cite the graph nodes they used. Click a source to find it in the graph.'}
              </p>
              {!noScope && (
                <div className="suggest">
                  {starterQuestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className="suggest-btn"
                      onClick={() => void send(s)}
                      disabled={Boolean(pending)}
                    >
                      <span className="suggest-btn-icon" aria-hidden="true">
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
                        </svg>
                      </span>
                      <span className="suggest-btn-text">{s}</span>
                      <span className="suggest-btn-arrow" aria-hidden="true">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M5 12h14" />
                          <path d="m12 5 7 7-7 7" />
                        </svg>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {chat.messages.map((m, i) => {
            const prevUser = [...chat.messages.slice(0, i)].reverse().find((x) => x.role === 'user');
            const isQuestion = m.role === 'user';
            return (
              <div
                key={m.id}
                ref={(node) => {
                  if (!isQuestion) return;
                  if (node) {
                    questionRefs.current.set(m.id, node);
                  } else {
                    questionRefs.current.delete(m.id);
                  }
                }}
                className={isQuestion ? 'chat-question-block' : undefined}
              >
                {scopeChanged(m, prevUser) && m.graph_ids.length > 0 && (
                  <div className="scope-divider">
                    <span>
                      Answering from{' '}
                      {m.graph_ids.map((id, idx) => (
                        <b key={id}>
                          {idx > 0 ? ', ' : ''}
                          {graphById.get(id)?.name ?? 'deleted graph'}
                        </b>
                      ))}
                    </span>
                  </div>
                )}
                <div
                  className={`msg msg-${m.role} ${isQuestion && flashQuestionId === m.id ? 'is-jump-target' : ''}`}
                >
                  <div className="msg-body">
                    {m.role === 'assistant' ? <Markdown text={m.content} /> : <p>{m.content}</p>}
                  </div>
                  {m.role === 'assistant' && NO_RESULT.test(m.content) && (
                    <div className="msg-hint">
                      <span>Nothing in this graph matched that exactly.</span>
                      <button type="button" onClick={() => inputRef.current?.focus()}>
                        Try a more specific question
                      </button>
                    </div>
                  )}
                  {m.sources.length > 0 && (
                    <div className="msg-sources">
                      <span className="msg-sources-label">Sources</span>
                      {m.sources.map((s) => {
                        const doc = graphById.get(s.graph_id);
                        return (
                          <button
                            key={s.uid}
                            type="button"
                            className={`src ${activeSource === s.uid ? 'is-on' : ''}`}
                            onClick={() => onSourceClick(s.uid)}
                            title={`${typeStyle(s.type).label}${doc ? ` · ${doc.name}` : ''} · score ${s.score.toFixed(2)}`}
                          >
                            <span className="src-dot" style={{ background: typeStyle(s.type).cssColor }} />
                            {s.label}
                            {m.graph_ids.length > 1 && doc && <span className="src-doc" style={{ background: 'var(--teal)' }} />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {pending && (
            <>
              <div className="msg msg-user">
                <div className="msg-body">
                  <p>{pending}</p>
                </div>
              </div>
              <div className="msg msg-assistant">
                <div className="msg-body typing">
                  <span />
                  <span />
                  <span />
                  <em className="muted">
                    Searching {scopeDocs.length > 1 ? `${scopeDocs.length} graphs` : 'the graph'}…
                  </em>
                </div>
              </div>
            </>
          )}

          {error && <div className="alert alert-error">{error}</div>}
          <div ref={endRef} />
        </div>

        {userQuestions.length > 0 && (
          <nav className="chat-jump-rail" aria-label="Jump to asked questions">
            {userQuestions.map((q, idx) => {
              const snippet = q.content.length > 52 ? `${q.content.slice(0, 52)}…` : q.content;
              const active = activeQuestionId === q.id;
              return (
                <button
                  key={q.id}
                  type="button"
                  className={`chat-jump-item ${active ? 'is-active' : ''}`}
                  onClick={() => jumpToQuestion(q.id)}
                  aria-label={`Jump to question ${idx + 1}: ${snippet}`}
                  aria-current={active ? 'location' : undefined}
                >
                  <span className="chat-jump-mark" aria-hidden="true" />
                  <span className="chat-jump-tip" role="tooltip">
                    <strong>Q{idx + 1}</strong> {snippet}
                  </span>
                </button>
              );
            })}
          </nav>
        )}
      </div>

      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <textarea
          ref={inputRef}
          value={input}
          rows={1}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void send(input);
            }
          }}
          placeholder={
            noScope
              ? 'Select a graph above to start chatting'
              : scopeDocs.length > 1
                ? `Ask across ${scopeDocs.length} graphs…`
                : `Ask about ${scopeDocs[0].name}…`
          }
          disabled={noScope || Boolean(pending)}
          aria-label="Message"
        />
        <button type="submit" className="send" disabled={noScope || Boolean(pending) || !input.trim()} aria-label="Send">
          <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden>
            <path d="M3 10h12M11 5l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </form>
    </div>
  );
}
