'use client';

import { useEffect, useRef, useState } from 'react';
import type { GraphInfo } from '@/lib/api';

type Props = {
  graphs: GraphInfo[];
  selected: string[];
  onChange: (ids: string[]) => void;
  label?: string;
  disabled?: boolean;
};

/** Compact multi-select of document graphs. Opens a list with every document. */
export default function DocToggleBar({ graphs, selected, onChange, label = 'Graphs', disabled }: Props) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const all = graphs.length > 0 && graphs.every((g) => selected.includes(g.id));
  const chosen = graphs.filter((g) => selected.includes(g.id));
  const summary =
    chosen.length === 0
      ? 'No documents'
      : chosen.length === 1
        ? chosen[0].name
        : `${chosen.length} documents`;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const toggle = (id: string) => {
    onChange(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]);
  };

  return (
    <div className="doc-toggle-bar" ref={wrapRef}>
      <span className="doc-toggle-label">{label}</span>
      <div className="doc-toggle-anchor">
      <button
        type="button"
        className="doc-toggle-trigger"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="true"
        aria-expanded={open}
        disabled={disabled}
        title={`${label}: ${summary}. Click to choose documents.`}
      >
        <span className="doc-toggle-summary">{summary}</span>
        <span className="doc-toggle-caret" aria-hidden>
          ▾
        </span>
      </button>
      {open && (
        <div className="doc-toggle-panel">
          <div className="doc-toggle-list" role="group" aria-label={label}>
            {graphs.map((g) => {
              const on = selected.includes(g.id);
              return (
                <button
                  key={g.id}
                  type="button"
                  className={`doc-toggle ${on ? 'is-on' : ''}`}
                  onClick={() => toggle(g.id)}
                  aria-pressed={on}
                  disabled={disabled}
                  title={`${on ? 'Remove' : 'Add'} “${g.name}” ${on ? 'from' : 'to'} this chat`}
                >
                  <span className="doc-toggle-check" aria-hidden>
                    {on ? '✓' : ''}
                  </span>
                  <span className="doc-toggle-name">{g.name}</span>
                  <span className="doc-toggle-count">{g.node_count}</span>
                </button>
              );
            })}
          </div>
          {graphs.length > 1 && (
            <button
              type="button"
              className="doc-toggle-all"
              onClick={() => onChange(all ? [] : graphs.map((g) => g.id))}
              disabled={disabled}
            >
              {all ? 'Clear' : 'Select all'}
            </button>
          )}
        </div>
      )}
      </div>
    </div>
  );
}
