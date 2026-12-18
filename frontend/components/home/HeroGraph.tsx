'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getGraph, type GraphInfo } from '@/lib/api';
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

function seeded(i: number) {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** Local, lazy-loaded interactive graph preview for the Home hero (latest document only). */
export default function HeroGraph({
  graphs,
  loading = false,
}: {
  graphs: GraphInfo[] | null;
  loading?: boolean;
}) {
  const router = useRouter();
  const reduce = useReducedMotion();
  const [rawNodes, setRawNodes] = useState<Array<{ uid: string; label: string; type: string }>>([]);
  const [rawLinks, setRawLinks] = useState<PreviewLink[]>([]);
  const [fetching, setFetching] = useState(false);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const nodeEls = useRef(new Map<string, SVGGElement>());
  const cursorRef = useRef<{ x: number; y: number } | null>(null);
  const offsets = useRef(new Map<string, { x: number; y: number }>());

  const latestGraph = useMemo(() => {
    const withNodes = (graphs ?? []).filter((g) => g.node_count > 0);
    if (withNodes.length === 0) return null;
    return [...withNodes].sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))[0];
  }, [graphs]);

  const targetId = latestGraph?.id ?? null;

  useEffect(() => {
    let cancelled = false;
    if (!targetId) {
      setRawNodes([]);
      setRawLinks([]);
      setFetching(false);
      return;
    }

    setFetching(true);
    (async () => {
      try {
        const data = await getGraph([targetId]);
        if (cancelled) return;

        const deg = new Map<string, number>();
        for (const e of data.edges) {
          deg.set(e.source, (deg.get(e.source) ?? 0) + 1);
          deg.set(e.target, (deg.get(e.target) ?? 0) + 1);
        }

        const picked = [...data.nodes]
          .sort((a, b) => (deg.get(b.uid) ?? 0) - (deg.get(a.uid) ?? 0))
          .slice(0, 40);

        const ids = new Set(picked.map((n) => n.uid));
        const links = data.edges
          .filter((e) => ids.has(e.source) && ids.has(e.target))
          .sort(
            (a, b) =>
              (deg.get(b.source) ?? 0) +
              (deg.get(b.target) ?? 0) -
              ((deg.get(a.source) ?? 0) + (deg.get(a.target) ?? 0)),
          )
          .slice(0, 85)
          .map((e) => ({ source: e.source, target: e.target }));

        setRawNodes(picked.map((n) => ({ uid: n.uid, label: n.label, type: n.type })));
        setRawLinks(links);
      } catch {
        if (!cancelled) {
          setRawNodes([]);
          setRawLinks([]);
        }
      } finally {
        if (!cancelled) setFetching(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [targetId, latestGraph?.node_count]);

  const { nodes, links } = useMemo(() => {
    if (rawNodes.length === 0) {
      return { nodes: [] as PreviewNode[], links: [] as PreviewLink[] };
    }

    const degrees = new Map<string, number>();
    for (const e of rawLinks) {
      degrees.set(e.source, (degrees.get(e.source) ?? 0) + 1);
      degrees.set(e.target, (degrees.get(e.target) ?? 0) + 1);
    }

    const w = 520;
    const h = 420;
    const outNodes: PreviewNode[] = rawNodes.map((node, i) => {
      const count = rawNodes.length;
      const angle = i * 2.399963;
      const radius = Math.sqrt((i + 0.6) / count);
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
    return { nodes: outNodes, links: rawLinks };
  }, [rawNodes, rawLinks]);

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.uid, n])), [nodes]);
  const topLabelIds = useMemo(
    () => new Set([...nodes].sort((a, b) => b.degree - a.degree).slice(0, 6).map((n) => n.uid)),
    [nodes],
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
    if (nodes.length === 0) return;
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
    if (targetId) {
      router.push(`/graph?ids=${encodeURIComponent(targetId)}&node=${encodeURIComponent(node.uid)}`);
    } else {
      router.push('/graph');
    }
  };

  const hovered = hoverId ? nodeById.get(hoverId) : null;

  if (loading || fetching) {
    return <div className="hg-skeleton skeleton" aria-label="Loading latest document graph preview" />;
  }

  if (!latestGraph || nodes.length === 0) {
    return (
      <div className="hg-wrap hg-empty" role="status">
        <svg viewBox="0 0 120 64" width="120" height="64" aria-hidden="true">
          <line x1="22" y1="22" x2="56" y2="38" className="wd-empty-line" />
          <line x1="56" y1="38" x2="96" y2="20" className="wd-empty-line" />
          <line x1="56" y1="38" x2="70" y2="56" className="wd-empty-line" />
          <circle cx="22" cy="22" r="6" className="wd-empty-node" />
          <circle cx="56" cy="38" r="8" className="wd-empty-node is-hot" />
          <circle cx="96" cy="20" r="5" className="wd-empty-node" />
          <circle cx="70" cy="56" r="5" className="wd-empty-node" />
        </svg>
        <strong>No document graph to preview yet</strong>
        <span>Upload a PDF or CSV below to see nodes from your latest document here.</span>
      </div>
    );
  }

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
        aria-label={`Interactive knowledge graph preview for ${latestGraph.name}. Hover a node to see its name. Click a node to open it in Graph explorer.`}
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
