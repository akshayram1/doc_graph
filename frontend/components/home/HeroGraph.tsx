'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getGraph, listGraphs } from '@/lib/api';
import { typeStyle } from '@/lib/nodeTypes';

type PreviewNode = {
  uid: string;
  label: string;
  type: string;
  x: number;
  y: number;
  r: number;
  phase: number;
  degree: number;
};

type PreviewLink = { source: string; target: string };

const SAMPLE = [
  ['Placement Portal', 'concept'], ['Python', 'skill'], ['React', 'skill'], ['Machine Learning', 'concept'],
  ['Dr. Meera Iyer', 'faculty'], ['Priya Nair', 'student'], ['Hassan Ali', 'student'], ['Sana Qureshi', 'student'],
  ['Microsoft', 'company'], ['Razorpay', 'company'], ['Google', 'company'], ['Software Engineer', 'job'],
  ['Data Structures', 'course'], ['Algorithms', 'course'], ['Embedded Systems', 'course'], ['Full Stack Development', 'course'],
  ['Campus Knowledge Graph', 'project'], ['Placement Portal Project', 'project'], ['Campus Drive', 'process'], ['Interview Prep', 'process'],
  ['Neural Networks', 'algorithm'], ['Graph Search', 'algorithm'], ['Arjun Mehta', 'student'], ['Dr. Ananya Rao', 'faculty'],
  ['Machine Learning Engineer', 'job'], ['Backend Engineer', 'job'], ['Firmware Engineer', 'job'], ['JavaScript', 'skill'],
  ['TypeScript', 'skill'], ['SQL', 'skill'], ['Docker', 'skill'], ['Computer Science', 'department'],
  ['Electronics', 'department'], ['IIT Bombay', 'institution'], ['NIT Trichy', 'institution'], ['Embedded C', 'skill'],
  ['Placement Report', 'metric'], ['CGPA', 'metric'], ['Hiring Rate', 'metric'], ['Frontend Engineer', 'job'],
] as const;

const SAMPLE_LINKS: Array<[number, number]> = [
  [0, 16], [0, 17], [0, 18], [0, 19], [1, 3], [1, 12], [1, 27], [2, 0], [2, 27], [2, 28],
  [3, 20], [3, 21], [3, 36], [4, 0], [4, 12], [4, 31], [5, 0], [5, 8], [5, 25], [5, 38],
  [6, 9], [6, 26], [6, 37], [7, 0], [7, 13], [7, 39], [8, 11], [8, 25], [8, 38], [9, 11],
  [9, 26], [10, 11], [10, 31], [11, 24], [12, 13], [12, 36], [13, 21], [14, 35], [14, 36], [15, 0],
  [15, 28], [15, 39], [16, 3], [16, 17], [17, 6], [18, 0], [18, 38], [19, 11], [20, 3], [21, 13],
  [22, 7], [22, 34], [23, 12], [23, 33], [24, 3], [24, 27], [25, 8], [25, 9], [26, 6], [27, 2],
  [28, 15], [29, 27], [30, 3], [31, 16], [32, 33], [33, 34], [34, 35], [36, 0], [37, 0], [38, 24],
  [39, 15], [5, 16], [7, 16], [23, 0], [4, 33], [22, 32],
];

function seeded(i: number) {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** Local, lazy-loaded interactive graph preview for the Home hero. */
export default function HeroGraph() {
  const router = useRouter();
  const reduce = useReducedMotion();
  const [rawNodes, setRawNodes] = useState<Array<{ uid: string; label: string; type: string }>>([]);
  const [rawLinks, setRawLinks] = useState<PreviewLink[]>([]);
  const [graphId, setGraphId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const nodeEls = useRef(new Map<string, SVGGElement>());
  const cursorRef = useRef<{ x: number; y: number } | null>(null);
  const offsets = useRef(new Map<string, { x: number; y: number }>());

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const graphs = await listGraphs();
        const withNodes = graphs.filter((g) => g.node_count > 0);
        if (withNodes.length === 0) return;
        const target = [...withNodes].sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))[0];
        const data = await getGraph([target.id]);
        if (cancelled) return;
        const deg = new Map<string, number>();
        for (const e of data.edges) {
          deg.set(e.source, (deg.get(e.source) ?? 0) + 1);
          deg.set(e.target, (deg.get(e.target) ?? 0) + 1);
        }
        const picked = [...data.nodes]
          .sort((a, b) => (deg.get(b.uid) ?? 0) - (deg.get(a.uid) ?? 0))
          .slice(0, 40);
        if (picked.length < 3) return;
        const ids = new Set(picked.map((n) => n.uid));
        const links = data.edges
          .filter((e) => ids.has(e.source) && ids.has(e.target))
          .sort((a, b) => (deg.get(b.source)! + deg.get(b.target)!) - (deg.get(a.source)! + deg.get(a.target)!))
          .slice(0, 85)
          .map((e) => ({ source: e.source, target: e.target }));
        setRawNodes(picked.map((n) => ({ uid: n.uid, label: n.label, type: n.type })));
        setRawLinks(links);
        setGraphId(target.id);
      } catch {
        // Fall back to sample data when the API is not ready.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const { nodes, links } = useMemo(() => {
    const source = rawNodes.length >= 3 ? rawNodes : SAMPLE.map(([label, type], i) => ({ uid: `sample-${i}`, label, type }));
    const degrees = new Map<string, number>();
    let linkPairs: PreviewLink[];
    if (rawLinks.length > 0) {
      linkPairs = rawLinks;
      for (const e of rawLinks) {
        degrees.set(e.source, (degrees.get(e.source) ?? 0) + 1);
        degrees.set(e.target, (degrees.get(e.target) ?? 0) + 1);
      }
    } else {
      linkPairs = SAMPLE_LINKS.map(([a, b]) => ({ source: source[a].uid, target: source[b].uid }));
      for (const e of linkPairs) {
        degrees.set(e.source, (degrees.get(e.source) ?? 0) + 1);
        degrees.set(e.target, (degrees.get(e.target) ?? 0) + 1);
      }
    }
    const w = 520;
    const h = 420;
    const outNodes: PreviewNode[] = source.map((node, i) => {
      const count = source.length;
      const angle = i * 2.399963;
      const radius = Math.sqrt((i + 0.6) / count) * 1;
      const jitterX = (seeded(i * 3 + 1) - 0.5) * 52;
      const jitterY = (seeded(i * 3 + 2) - 0.5) * 44;
      const deg = degrees.get(node.uid) ?? 1;
      return {
        uid: node.uid,
        label: node.label,
        type: node.type,
        x: Math.min(w - 42, Math.max(42, w / 2 + Math.cos(angle) * radius * 195 + jitterX)),
        y: Math.min(h - 36, Math.max(36, h / 2 + Math.sin(angle) * radius * 145 + jitterY)),
        r: 5.5 + Math.min(5, Math.sqrt(deg) * 1.5),
        phase: seeded(i + 90) * Math.PI * 2,
        degree: deg,
      };
    });
    return { nodes: outNodes, links: linkPairs };
  }, [rawNodes, rawLinks]);

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.uid, n])), [nodes]);
  const topLabelIds = useMemo(
    () => new Set([...nodes].sort((a, b) => b.degree - a.degree).slice(0, 6).map((n) => n.uid)),
    [nodes]
  );
  const neighbors = useMemo(() => {
    if (!hoverId) return new Set<string>();
    const set = new Set<string>([hoverId]);
    for (const l of links) {
      if (l.source === hoverId) set.add(l.target);
      if (l.target === hoverId) set.add(l.source);
    }
    return set;
  }, [hoverId, links]);

  // Gentle floating + slight pull toward the cursor.
  useEffect(() => {
    if (reduce) {
      nodes.forEach((n) => {
        nodeEls.current.get(n.uid)?.setAttribute('transform', `translate(${n.x.toFixed(1)} ${n.y.toFixed(1)})`);
      });
      return;
    }
    let raf = 0;
    const loop = (now: number) => {
      const cursor = cursorRef.current;
      for (const n of nodes) {
        const el = nodeEls.current.get(n.uid);
        if (!el) continue;
        let ox = 0;
        let oy = 0;
        if (cursor) {
          const dx = cursor.x - n.x;
          const dy = cursor.y - n.y;
          const dist = Math.hypot(dx, dy);
          const range = 150;
          if (dist < range && dist > 1) {
            const strength = (1 - dist / range) * 16;
            ox = (dx / dist) * strength;
            oy = (dy / dist) * strength;
          }
        }
        const prev = offsets.current.get(n.uid) ?? { x: 0, y: 0 };
        const next = { x: prev.x + (ox - prev.x) * 0.08, y: prev.y + (oy - prev.y) * 0.08 };
        offsets.current.set(n.uid, next);
        const fx = Math.sin(now * 0.0007 + n.phase) * 4;
        const fy = Math.cos(now * 0.0006 + n.phase * 1.3) * 3.5;
        el.setAttribute('transform', `translate(${(n.x + next.x + fx).toFixed(1)} ${(n.y + next.y + fy).toFixed(1)})`);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [nodes, reduce]);

  const onPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    cursorRef.current = {
      x: ((event.clientX - rect.left) / rect.width) * 520,
      y: ((event.clientY - rect.top) / rect.height) * 420,
    };
  }, []);

  const resetPointer = useCallback(() => {
    cursorRef.current = null;
  }, []);

  const openNode = (node: PreviewNode) => {
    if (graphId && !node.uid.startsWith('sample-')) {
      router.push(`/graph?ids=${encodeURIComponent(graphId)}&node=${encodeURIComponent(node.uid)}`);
    } else {
      router.push('/graph');
    }
  };

  const hovered = hoverId ? nodeById.get(hoverId) : null;

  return (
    <div
      className="hg-wrap"
      ref={wrapRef}
      onPointerMove={onPointerMove}
      onPointerLeave={() => {
        resetPointer();
        setHoverId(null);
      }}
    >
      <svg
        className="hg-svg"
        viewBox="0 0 520 420"
        role="img"
        aria-label="Interactive knowledge graph preview. Hover a node to see its name. Click a node to open it in Graph explorer."
      >
        <g>
          {links.map((link, i) => {
            const active = hoverId !== null && (link.source === hoverId || link.target === hoverId);
            const dim = hoverId !== null && !active;
            return (
              <motion.line
                key={`${link.source}-${link.target}-${i}`}
                x1={nodeById.get(link.source)?.x ?? 0}
                y1={nodeById.get(link.source)?.y ?? 0}
                x2={nodeById.get(link.target)?.x ?? 0}
                y2={nodeById.get(link.target)?.y ?? 0}
                className={`hg-link ${active ? 'is-active' : ''}`}
                style={{ opacity: dim ? 0.08 : active ? 0.85 : 0.32 }}
                initial={reduce ? { pathLength: 1, opacity: 0.32 } : { pathLength: 0, opacity: 0 }}
                animate={{ pathLength: 1, opacity: dim ? 0.08 : active ? 0.85 : 0.32 }}
                transition={{
                  pathLength: { duration: reduce ? 0 : 0.9, delay: reduce ? 0 : 0.15 + (i % 14) * 0.035, ease: 'easeOut' },
                  opacity: { duration: 0.18 },
                }}
              />
            );
          })}
        </g>
        <g>
          {nodes.map((node, i) => {
            const style = typeStyle(node.type);
            const isHover = hoverId === node.uid;
            const isNeighbor = neighbors.has(node.uid) && hoverId !== null;
            const dim = hoverId !== null && !isNeighbor;
            const showLabel = isHover || isNeighbor || topLabelIds.has(node.uid);
            return (
              <g
                key={node.uid}
                ref={(el) => {
                  if (el) nodeEls.current.set(node.uid, el);
                  else nodeEls.current.delete(node.uid);
                }}
                transform={`translate(${node.x} ${node.y})`}
                className={`hg-node ${isHover ? 'is-hover' : ''}`}
                style={{ opacity: dim ? 0.28 : 1, transition: 'opacity 0.18s ease' }}
                onMouseEnter={() => setHoverId(node.uid)}
                onFocus={() => setHoverId(node.uid)}
                onBlur={() => setHoverId(null)}
                onClick={() => openNode(node)}
                tabIndex={0}
                role="button"
                aria-label={`${node.label}, ${style.label}. Open in Graph explorer.`}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    openNode(node);
                  }
                }}
              >
                <motion.circle
                  r={node.r}
                  fill={style.cssColor}
                  stroke="var(--hg-surface)"
                  strokeWidth={2}
                  initial={reduce ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0 }}
                  animate={{ opacity: 1, scale: isHover ? 1.28 : 1 }}
                  transition={{
                    opacity: { duration: 0.4, delay: reduce ? 0 : 0.35 + (i % 10) * 0.03 },
                    scale: reduce
                      ? { duration: 0 }
                      : { type: 'spring', stiffness: 320, damping: 22, delay: i < 10 ? 0.35 + i * 0.03 : 0 },
                  }}
                />
                {showLabel && (
                  <text className="hg-label" y={node.r + 13} textAnchor="middle">
                    {node.label.length > 20 ? `${node.label.slice(0, 19)}…` : node.label}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>
      {hovered && (
        <div
          className="hg-tooltip"
          style={{
            left: `${(hovered.x / 520) * 100}%`,
            top: `${(hovered.y / 420) * 100}%`,
            borderColor: 'transparent',
          }}
          role="tooltip"
        >
          <span className="hg-tooltip-dot" style={{ background: typeStyle(hovered.type).cssColor }} />
          <span className="hg-tooltip-name">{hovered.label}</span>
          <span className="hg-tooltip-type">{typeStyle(hovered.type).label}</span>
        </div>
      )}
      <div className="hg-hint">Hover nodes · Click to open</div>
    </div>
  );
}
