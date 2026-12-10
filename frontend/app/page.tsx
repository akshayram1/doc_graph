'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import TopNav from '@/components/TopNav';
import { listChats, listGraphs } from '@/lib/api';

// ---------------------------------------------------------------- count-up hook

function useCountUp(target: number | null, duration = 700): number {
  const [value, setValue] = useState(0);
  const current = useRef(0);

  useEffect(() => {
    if (target === null) return;
    const from = current.current;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = Math.round(from + (target - from) * eased);
      setValue(next);
      if (t < 1) raf = requestAnimationFrame(tick);
      else current.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);

  return value;
}

// ---------------------------------------------------------------- content

const STEPS = [
  {
    title: 'Upload',
    text: 'Drop a PDF or CSV. Each file keeps its own graph.',
  },
  {
    title: 'Extract',
    text: 'The model reads the file and maps the entities and the links between them.',
  },
  {
    title: 'Chat & explore',
    text: 'Ask across one file or several. Every answer shows the nodes it used.',
  },
];

export default function Home() {
  const [stats, setStats] = useState<{ docs: number; nodes: number; links: number; chats: number } | null>(null);
  const [failed, setFailed] = useState(false);

  const loadStats = useCallback(() => {
    setFailed(false);
    setStats(null);
    Promise.all([listGraphs(), listChats()])
      .then(([g, c]) => {
        setStats({
          docs: g.length,
          nodes: g.reduce((sum, x) => sum + x.node_count, 0),
          links: g.reduce((sum, x) => sum + x.edge_count, 0),
          chats: c.length,
        });
      })
      .catch(() => setFailed(true));
  }, []);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  const docsUp = useCountUp(failed ? 0 : stats?.docs ?? null);
  const nodesUp = useCountUp(failed ? 0 : stats?.nodes ?? null);
  const linksUp = useCountUp(failed ? 0 : stats?.links ?? null);
  const chatsUp = useCountUp(failed ? 0 : stats?.chats ?? null);

  const heroStats = [
    { label: 'Documents', value: docsUp },
    { label: 'Nodes', value: nodesUp },
    { label: 'Links', value: linksUp },
    { label: 'Chats', value: chatsUp },
  ];

  const loading = stats === null && !failed;

  return (
    <div className="app">
      <TopNav />

      <main className="home">
        <section className="home-hero">
          <p className="home-kicker">Final year project · AI knowledge graphs</p>
          <h1>
            Your documents, as{' '}
            <span className="hand">
              living graphs
              <svg viewBox="0 0 300 14" preserveAspectRatio="none" aria-hidden>
                <path d="M4 9c54-6 112-8 170-5 42 2 82 4 122 1" fill="none" stroke="var(--accent-3)" strokeWidth="5" strokeLinecap="round" />
              </svg>
            </span>{' '}
            you can chat with.
          </h1>
          <p className="home-lead">
            Drop a PDF or CSV (Comma-Separated Values) to start. Graph Mentor reads what is inside, draws the graph, and
            answers your questions with the exact nodes it used.
          </p>
          <div className="home-actions">
            <Link href="/documents" className="btn btn-lg">
              Add a document
            </Link>
            <Link href="/graph" className="btn btn-lg btn-outline">
              Explore a graph
            </Link>
          </div>
        </section>

        <section aria-label="Library totals">
          <dl className="index-grid" aria-busy={loading}>
            {heroStats.map((stat) => (
              <div key={stat.label} className={`index-card${loading ? ' is-loading' : ''}`}>
                <dd>{loading ? '' : failed ? '—' : stat.value}</dd>
                <dt>{stat.label}</dt>
              </div>
            ))}
          </dl>
          {failed && (
            <button type="button" className="home-retry" onClick={loadStats}>
              Couldn’t load your totals — retry
            </button>
          )}
        </section>

        <section className="home-how">
          <div className="home-how-head">
            <span className="mono-label">How it works</span>
            <h2>Three steps from a raw file to a cited answer.</h2>
          </div>
          <ol className="how-list">
            {STEPS.map((step, i) => (
              <li key={step.title}>
                <span className="how-num">{String(i + 1).padStart(2, '0')}</span>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </li>
            ))}
          </ol>
        </section>
      </main>

      <footer className="home-foot">
        <span>Graph Mentor</span>
        <span className="mono-label">Final year project · documents in, knowledge out</span>
        <nav>
          <Link href="/documents">Documents</Link>
          <Link href="/chats">Chats</Link>
          <Link href="/graph">Graph explorer</Link>
        </nav>
      </footer>
    </div>
  );
}
