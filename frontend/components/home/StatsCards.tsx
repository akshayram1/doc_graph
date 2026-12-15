'use client';

import { motion, useInView, useReducedMotion, useSpring, useTransform } from 'framer-motion';
import Link from 'next/link';
import { useMemo, useRef } from 'react';
import type { ChatSummary, GraphInfo } from '@/lib/api';
import AnimatedNumber from '@/components/home/AnimatedNumber';

type Bucket = { t: number; v: number };

function makeSparkline(points: number[], width = 96, height = 26) {
  if (points.length === 0) return '';
  const max = Math.max(...points, 1);
  const min = Math.min(...points, 0);
  const span = max - min || 1;
  const step = width / Math.max(1, points.length - 1);
  return points
    .map((value, i) => {
      const x = i * step;
      const y = height - ((value - min) / span) * (height - 4) - 2;
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');
}

function growthSeries<T extends { created_at: string }>(items: T[], count: (list: T[]) => number, buckets: Bucket[]): number[] {
  const counts = buckets.map((bucket) => count(items.filter((item) => new Date(item.created_at).getTime() <= bucket.t)));
  return counts;
}

function recentDays(days: number, bucketsCount = 8): Bucket[] {
  const now = Date.now();
  const out: Bucket[] = [];
  for (let i = bucketsCount - 1; i >= 0; i -= 1) {
    out.push({ t: now - (i * (days / (bucketsCount - 1))) * 86400000, v: 0 });
  }
  return out;
}

function TiltCard({
  children,
  href,
  delay,
}: {
  children: React.ReactNode;
  href: string;
  delay: number;
}) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement | null>(null);
  const rx = useSpring(0, { stiffness: 220, damping: 20 });
  const ry = useSpring(0, { stiffness: 220, damping: 20 });
  const rotateX = useTransform(rx, (v) => `${v}deg`);
  const rotateY = useTransform(ry, (v) => `${v}deg`);

  return (
    <motion.div
      ref={ref}
      className="stat-tilt"
      style={reduce ? undefined : { rotateX, rotateY, transformPerspective: 900 }}
      initial={{ opacity: 0, y: reduce ? 0 : 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.3 }}
      transition={{ duration: reduce ? 0 : 0.45, delay: reduce ? 0 : delay, ease: [0.22, 1, 0.36, 1] }}
      onPointerMove={(event) => {
        if (reduce) return;
        const box = ref.current?.getBoundingClientRect();
        if (!box) return;
        const px = (event.clientX - box.left) / box.width - 0.5;
        const py = (event.clientY - box.top) / box.height - 0.5;
        ry.set(px * 10);
        rx.set(-py * 8);
      }}
      onPointerLeave={() => {
        rx.set(0);
        ry.set(0);
      }}
    >
      <Link href={href} className="stat-card">
        {children}
      </Link>
    </motion.div>
  );
}

export default function StatsCards({
  graphs,
  chats,
  loading,
  failed,
  updatedAt,
}: {
  graphs: GraphInfo[] | null;
  chats: ChatSummary[] | null;
  loading: boolean;
  failed: boolean;
  updatedAt: Date | null;
}) {
  const reduce = useReducedMotion();
  const sectionRef = useRef<HTMLDivElement | null>(null);
  const inView = useInView(sectionRef, { once: true, amount: 0.3 });

  const stats = useMemo(() => {
    const list = graphs ?? [];
    const chatList = chats ?? [];
    const totalNodes = list.reduce((sum, g) => sum + g.node_count, 0);
    const totalLinks = list.reduce((sum, g) => sum + g.edge_count, 0);
    const buckets = recentDays(30, 8);
    return [
      {
        key: 'documents',
        label: 'Documents',
        value: list.length,
        href: '/documents',
        series: growthSeries(list, (items) => items.length, buckets),
      },
      {
        key: 'nodes',
        label: 'Nodes',
        value: totalNodes,
        href: '/graph',
        series: growthSeries(list, (items) => items.reduce((sum, g) => sum + g.node_count, 0), buckets),
      },
      {
        key: 'links',
        label: 'Links',
        value: totalLinks,
        href: '/graph',
        series: growthSeries(list, (items) => items.reduce((sum, g) => sum + g.edge_count, 0), buckets),
      },
      {
        key: 'chats',
        label: 'Chats',
        value: chatList.length,
        href: '/chats',
        series: growthSeries(chatList, (items) => items.length, buckets),
      },
    ];
  }, [graphs, chats]);

  return (
    <section aria-label="Library totals" className="stats-studio" ref={sectionRef}>
      <div className="stats-grid">
        {stats.map((stat, i) =>
          loading ? (
            <div key={stat.key} className="stat-card stat-card-skeleton skeleton" aria-hidden>
              <span className="skeleton-line skeleton-line-sm" />
              <span className="skeleton-line skeleton-line-lg" />
              <span className="skeleton-line skeleton-line-md" />
            </div>
          ) : (
            <TiltCard key={stat.key} href={stat.href} delay={i * 0.06}>
              <div className="stat-card-top">
                <span className="stat-label">{stat.label}</span>
                <svg className="stat-spark" width="96" height="26" viewBox="0 0 96 26" aria-hidden>
                  <motion.path
                    d={makeSparkline(stat.series)}
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    initial={reduce ? { pathLength: 1 } : { pathLength: 0 }}
                    animate={inView ? { pathLength: 1 } : undefined}
                    transition={{ duration: reduce ? 0 : 0.9, delay: reduce ? 0 : 0.25 + i * 0.08 }}
                  />
                </svg>
              </div>
              <div className="stat-value">{failed ? '—' : <AnimatedNumber value={stat.value} start={inView} />}</div>
              <span className="stat-link-hint">Open {stat.label.toLowerCase()} →</span>
            </TiltCard>
          )
        )}
      </div>
      <div className="stats-foot">
        <span className="mono-label">
          {failed
            ? 'Could not load your totals.'
            : loading
              ? 'Loading totals…'
              : `Last updated ${updatedAt ? updatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'just now'}`}
        </span>
        {failed && (
          <button type="button" className="btn btn-sm btn-outline" onClick={() => window.location.reload()}>
            Retry
          </button>
        )}
      </div>
    </section>
  );
}
