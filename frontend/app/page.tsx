'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { motion, useReducedMotion, useSpring, type Variants } from 'framer-motion';
import { useCallback, useEffect, useRef, useState } from 'react';
import TopNav from '@/components/TopNav';
import DashboardWidgets from '@/components/home/DashboardWidgets';
import HowItWorks from '@/components/home/HowItWorks';
import StatsCards from '@/components/home/StatsCards';
import UploadDropzone from '@/components/home/UploadDropzone';
import { listChats, listGraphs, type ChatSummary, type GraphInfo } from '@/lib/api';

const HeroGraph = dynamic(() => import('@/components/home/HeroGraph'), {
  ssr: false,
  loading: () => <div className="hg-skeleton skeleton" aria-label="Loading graph preview" />,
});

const HERO_WORDS: Array<{ text: string; living?: boolean }> = [
  { text: 'Your' },
  { text: 'documents,' },
  { text: 'as' },
  { text: 'living', living: true },
  { text: 'graphs' },
  { text: 'you' },
  { text: 'can' },
  { text: 'chat' },
  { text: 'with.' },
];

function MagneticLink({
  href,
  className,
  children,
}: {
  href: string;
  className: string;
  children: React.ReactNode;
}) {
  const reduce = useReducedMotion();
  const x = useSpring(0, { stiffness: 260, damping: 18 });
  const y = useSpring(0, { stiffness: 260, damping: 18 });
  const wrapRef = useRef<HTMLDivElement | null>(null);

  return (
    <motion.div
      ref={wrapRef}
      className="magnetic-wrap"
      style={reduce ? undefined : { x, y }}
      whileTap={reduce ? undefined : { scale: 0.965 }}
      transition={{ type: 'spring', stiffness: 340, damping: 22 }}
      onPointerMove={(event) => {
        if (reduce) return;
        const box = wrapRef.current?.getBoundingClientRect();
        if (!box) return;
        x.set(((event.clientX - box.left) / box.width - 0.5) * 14);
        y.set(((event.clientY - box.top) / box.height - 0.5) * 10);
      }}
      onPointerLeave={() => {
        x.set(0);
        y.set(0);
      }}
    >
      <Link href={href} className={className}>
        {children}
      </Link>
    </motion.div>
  );
}

export default function Home() {
  const reduce = useReducedMotion();
  const [graphs, setGraphs] = useState<GraphInfo[] | null>(null);
  const [chats, setChats] = useState<ChatSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const glowRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const [graphList, chatList] = await Promise.all([listGraphs(), listChats()]);
      setGraphs(graphList);
      setChats(chatList);
      setUpdatedAt(new Date());
    } catch {
      setFailed(true);
      setGraphs((prev) => prev ?? []);
      setChats((prev) => prev ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (media?.matches) return;
    const onMove = (event: PointerEvent) => {
      const el = glowRef.current;
      if (!el) return;
      el.style.transform = `translate3d(${event.clientX - 170}px, ${event.clientY - 170}px, 0)`;
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, []);

  const loading = graphs === null || chats === null;
  const latestGraph =
    graphs && graphs.length > 0
      ? [...graphs]
          .filter((g) => g.node_count > 0)
          .sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))[0] ?? null
      : null;

  const container: Variants = {
    hidden: {},
    show: { transition: { staggerChildren: reduce ? 0 : 0.065, delayChildren: reduce ? 0 : 0.08 } },
  };
  const word: Variants = {
    hidden: { opacity: 0, y: reduce ? 0 : 18 },
    show: { opacity: 1, y: 0, transition: { duration: reduce ? 0 : 0.5, ease: [0.22, 1, 0.36, 1] } },
  };

  return (
    <div className="app home-app">
      <TopNav />
      <div className="home-cursor-glow" ref={glowRef} aria-hidden />
      <main className="home home-studio">
        <section className="hero-studio" aria-labelledby="hero-title">
          <div className="hero-copy">
            <motion.span
              className="mono-label hero-kicker"
              initial={{ opacity: 0, y: reduce ? 0 : 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: reduce ? 0 : 0.4 }}
            >
              Final year project · AI knowledge graphs
            </motion.span>
            <motion.h1 id="hero-title" variants={container} initial="hidden" animate="show">
              {HERO_WORDS.map((item) =>
                item.living ? (
                  <motion.span key={item.text} className="hero-word hero-word-living" variants={word}>
                    living
                    <svg className="hero-underline" viewBox="0 0 220 14" preserveAspectRatio="none" aria-hidden>
                      <motion.path
                        d="M4 9c36-5 82-7 132-4 28 1.5 56 3 82 1"
                        fill="none"
                        stroke="var(--accent)"
                        strokeWidth="3.4"
                        strokeLinecap="round"
                        initial={{ pathLength: reduce ? 1 : 0 }}
                        animate={{ pathLength: 1 }}
                        transition={{ duration: reduce ? 0 : 0.75, delay: reduce ? 0 : 0.65, ease: 'easeInOut' }}
                      />
                    </svg>
                  </motion.span>
                ) : (
                  <motion.span key={item.text} className="hero-word" variants={word}>
                    {item.text}
                  </motion.span>
                )
              )}
            </motion.h1>
            <motion.p
              className="hero-lead"
              initial={{ opacity: 0, y: reduce ? 0 : 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: reduce ? 0 : 0.5, delay: reduce ? 0 : 0.45 }}
            >
              Drop a PDF or CSV. Graph Mentor reads what is inside, draws the connections, and answers your questions
              with the exact nodes it used.
            </motion.p>
            <motion.div
              className="hero-actions"
              initial={{ opacity: 0, y: reduce ? 0 : 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: reduce ? 0 : 0.5, delay: reduce ? 0 : 0.58 }}
            >
              <MagneticLink href="/documents" className="btn btn-lg hero-btn-primary">
                Add a document
              </MagneticLink>
              <Link href="/graph" className="btn btn-lg btn-outline hero-btn-outline">
                Explore a graph
              </Link>
            </motion.div>
            <motion.div
              className="hero-points"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: reduce ? 0 : 0.5, delay: reduce ? 0 : 0.72 }}
            >
              <span><b>PDF</b> and <b>CSV</b> files</span>
              <span>Cited answers</span>
              <span>Private graph per document</span>
            </motion.div>
          </div>

          <motion.div
            className="hero-visual"
            initial={{ opacity: 0, y: reduce ? 0 : 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reduce ? 0 : 0.6, delay: reduce ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="hero-graph-card">
              <div className="hero-graph-head">
                <span className="mono-label">
                  {latestGraph ? `Live preview · ${latestGraph.name}` : 'Live preview'}
                </span>
                <span className="hero-graph-note">Hover to highlight · click to explore</span>
              </div>
              <HeroGraph graphs={graphs} loading={loading} />
            </div>
          </motion.div>
        </section>

        <UploadDropzone onUploaded={() => undefined} onRefresh={() => void load()} />

        <StatsCards graphs={graphs} chats={chats} loading={loading} failed={failed} updatedAt={updatedAt} />

        <DashboardWidgets graphs={graphs} chats={chats} loading={loading} onRefresh={() => void load()} />

        <HowItWorks />
      </main>

      <footer className="home-foot">
        <span>Graph Mentor</span>
        <span className="mono-label">Documents in, knowledge out</span>
        <nav>
          <Link href="/documents">Documents</Link>
          <Link href="/chats">Chats</Link>
          <Link href="/graph">Graph explorer</Link>
        </nav>
      </footer>
    </div>
  );
}
