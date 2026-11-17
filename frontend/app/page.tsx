'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import TopNav from '@/components/TopNav';
import { listChats, listGraphs } from '@/lib/api';

// ---------------------------------------------------------------- hero network art

const NODES = [
  { x: 60, y: 310, r: 9, c: '#818cf8' },
  { x: 150, y: 190, r: 12, c: '#2dd4bf' },
  { x: 245, y: 285, r: 8, c: '#fbbf24' },
  { x: 330, y: 150, r: 11, c: '#818cf8' },
  { x: 445, y: 235, r: 8, c: '#2dd4bf' },
  { x: 265, y: 80, r: 9, c: '#2dd4bf' },
  { x: 425, y: 55, r: 10, c: '#fbbf24' },
  { x: 470, y: 325, r: 12, c: '#818cf8' },
  { x: 135, y: 55, r: 7, c: '#fbbf24' },
  { x: 350, y: 335, r: 8, c: '#2dd4bf' },
];

const EDGES: Array<[number, number]> = [
  [0, 1],
  [0, 2],
  [1, 2],
  [1, 5],
  [2, 3],
  [2, 9],
  [3, 4],
  [3, 6],
  [4, 7],
  [5, 6],
  [5, 8],
  [7, 9],
  [3, 7],
];

function HeroGraph() {
  return (
    <svg className="land-svg" viewBox="0 0 520 400" aria-hidden>
      {EDGES.map(([a, b], i) => (
        <line
          key={i}
          className="land-edge"
          x1={NODES[a].x}
          y1={NODES[a].y}
          x2={NODES[b].x}
          y2={NODES[b].y}
          style={{ animationDelay: `${i * -0.22}s` }}
        />
      ))}
      {NODES.map((n, i) => (
        <g key={i} className="land-node" style={{ animationDelay: `${i * -0.45}s` }}>
          <circle cx={n.x} cy={n.y} r={n.r * 2.1} fill={n.c} opacity={0.14} />
          <circle cx={n.x} cy={n.y} r={n.r} fill={n.c} />
        </g>
      ))}
    </svg>
  );
}

// ---------------------------------------------------------------- count-up hook

function useCountUp(target: number | null, duration = 900): number {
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
      if (t < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        current.current = target;
      }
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
    text: 'Drop in a PDF or CSV. Every file becomes its own document graph — nothing gets mixed together.',
  },
  {
    title: 'Extract',
    text: 'An AI model reads the file, finds the entities and the relations between them, and stores the graph in Qdrant.',
  },
  {
    title: 'Chat & explore',
    text: 'Ask anything across one or many documents. Answers cite the graph nodes they came from.',
  },
];

const FEATURES = [
  {
    icon: '🧠',
    tint: '#eef0ff',
    title: 'AI entity extraction',
    text: 'People, courses, companies, skills, concepts — the model maps what is inside your file and how everything connects.',
  },
  {
    icon: '🕸️',
    tint: '#ecfdf5',
    title: 'Merged graph views',
    text: 'Graphs stay per-document, but select any mix of files and shared entities bridge the graphs automatically.',
  },
  {
    icon: '💬',
    tint: '#fffbeb',
    title: 'Grounded answers',
    text: 'Replies are built from retrieved graph nodes, and every source is one click away in the explorer.',
  },
  {
    icon: '⚡',
    tint: '#eef0ff',
    title: 'Instant retrieval',
    text: 'A BM25 index over all your graphs surfaces the right nodes, even inside long documents.',
  },
];

// ---------------------------------------------------------------- page

export default function Home() {
  const heroRef = useRef<HTMLElement | null>(null);
  const [stats, setStats] = useState<{ docs: number; nodes: number; links: number; chats: number } | null>(null);

  useEffect(() => {
    Promise.all([listGraphs(), listChats()])
      .then(([g, c]) =>
        setStats({
          docs: g.length,
          nodes: g.reduce((sum, x) => sum + x.node_count, 0),
          links: g.reduce((sum, x) => sum + x.edge_count, 0),
          chats: c.length,
        })
      )
      .catch(() => setStats({ docs: 0, nodes: 0, links: 0, chats: 0 }));
  }, []);

  // Reveal-on-scroll for the lower sections.
  useEffect(() => {
    const els = Array.from(document.querySelectorAll('[data-reveal]'));
    if (!('IntersectionObserver' in window)) {
      els.forEach((el) => el.classList.add('in'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('in');
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12 }
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  const docsUp = useCountUp(stats?.docs ?? null);
  const nodesUp = useCountUp(stats?.nodes ?? null);
  const linksUp = useCountUp(stats?.links ?? null);
  const chatsUp = useCountUp(stats?.chats ?? null);

  const heroStats = [
    { label: 'Documents', value: stats === null ? null : docsUp },
    { label: 'Nodes', value: stats === null ? null : nodesUp },
    { label: 'Links', value: stats === null ? null : linksUp },
    { label: 'Chats', value: stats === null ? null : chatsUp },
  ];

  const trackPointer = (e: React.PointerEvent<HTMLElement>) => {
    const el = heroRef.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    el.style.setProperty('--mx', ((e.clientX - box.left) / box.width - 0.5).toFixed(3));
    el.style.setProperty('--my', ((e.clientY - box.top) / box.height - 0.5).toFixed(3));
  };

  const resetPointer = () => {
    const el = heroRef.current;
    if (!el) return;
    el.style.setProperty('--mx', '0');
    el.style.setProperty('--my', '0');
  };

  return (
    <div className="app">
      <TopNav />

      {/* hero */}
      <section className="land-hero" ref={heroRef} onPointerMove={trackPointer} onPointerLeave={resetPointer}>
        <div className="land-dots" aria-hidden />
        <div className="land-blob land-blob-a" aria-hidden />
        <div className="land-blob land-blob-b" aria-hidden />

        <div className="land-hero-inner">
          <div className="land-copy">
            <span className="land-badge" data-hero style={{ animationDelay: '0.02s' }}>
              🎓 Final year project · AI knowledge graphs
            </span>
            <h1 data-hero style={{ animationDelay: '0.1s' }}>
              Your documents, as <span className="land-grad">living graphs</span> you can chat with.
            </h1>
            <p className="land-lead" data-hero style={{ animationDelay: '0.18s' }}>
              Graph Mentor reads your PDFs and CSVs, extracts the entities and relations inside, and turns them into a
              visual knowledge graph — then answers your questions with every source one click away.
            </p>
            <div className="land-cta" data-hero style={{ animationDelay: '0.26s' }}>
              <Link href="/documents" className="btn btn-lg">
                ＋ Add a document
              </Link>
              <Link href="/graph" className="btn btn-lg btn-glass">
                Explore a graph →
              </Link>
            </div>
            <dl className="land-stats" data-hero style={{ animationDelay: '0.34s' }}>
              {heroStats.map((stat) => (
                <div key={stat.label} className="land-stat">
                  <dd>{stat.value === null ? '…' : stat.value}</dd>
                  <dt>{stat.label}</dt>
                </div>
              ))}
            </dl>
          </div>

          <div data-hero style={{ animationDelay: '0.2s' }}>
            <div className="land-svg-wrap">
              <HeroGraph />
            </div>
          </div>
        </div>
      </section>

      {/* how it works */}
      <section className="land-band" data-reveal>
        <div className="land-wrap">
          <h2>How it works</h2>
          <p className="land-sub muted">Three steps from a raw file to an answer you can trust.</p>
          <div className="land-steps">
            {STEPS.map((step, i) => (
              <article className="land-step" key={step.title}>
                <span className="step-num">{String(i + 1).padStart(2, '0')}</span>
                <h3>{step.title}</h3>
                <p className="muted">{step.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* features */}
      <section className="land-band" data-reveal>
        <div className="land-wrap">
          <h2>What Graph Mentor does</h2>
          <p className="land-sub muted">A small stack with one goal: make your documents answerable.</p>
          <div className="land-features">
            {FEATURES.map((feature) => (
              <article className="land-feature" key={feature.title}>
                <span className="feat-icon" style={{ background: feature.tint }} aria-hidden>
                  {feature.icon}
                </span>
                <h3>{feature.title}</h3>
                <p className="muted">{feature.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* quick access */}
      <section className="land-band" data-reveal>
        <div className="land-wrap">
          <h2>Jump in</h2>
          <p className="land-sub muted">Everything lives one click away.</p>
          <div className="land-cards">
            <Link href="/documents" className="land-card">
              <span className="hub-icon" aria-hidden>
                📄
              </span>
              <h3>Documents</h3>
              <p className="muted">Upload and manage your files.</p>
              <span className="go">
                {stats === null ? '…' : `${stats.docs} ${stats.docs === 1 ? 'document' : 'documents'}`} <i>→</i>
              </span>
            </Link>
            <Link href="/chats" className="land-card">
              <span className="hub-icon" aria-hidden>
                💬
              </span>
              <h3>Chats</h3>
              <p className="muted">Conversations grounded in your graphs.</p>
              <span className="go">
                {stats === null ? '…' : `${stats.chats} ${stats.chats === 1 ? 'chat' : 'chats'}`} <i>→</i>
              </span>
            </Link>
            <Link href="/graph" className="land-card">
              <span className="hub-icon" aria-hidden>
                🕸️
              </span>
              <h3>Graph explorer</h3>
              <p className="muted">Drag, zoom and highlight the connections.</p>
              <span className="go">
                {stats === null ? '…' : `${stats.nodes} nodes · ${stats.links} links`} <i>→</i>
              </span>
            </Link>
          </div>
        </div>
      </section>

      <footer className="land-footer">
        <span>
          <b>Graph Mentor</b> — final year project · documents in, knowledge out
        </span>
        <span className="muted tiny">Next.js · FastAPI · Qdrant · Groq</span>
      </footer>
    </div>
  );
}
