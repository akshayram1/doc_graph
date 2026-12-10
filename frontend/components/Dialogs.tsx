'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { createChat, getBackendStatus, getUploadJob, startUpload, type GraphInfo, type UploadJobStatus, type UploadResponse } from '@/lib/api';
import { plural } from '@/lib/format';
import { useProfileAndTasks } from '@/lib/useProfileAndTasks';

function Modal({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p className="muted">{subtitle}</p>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- upload

const POLL_INTERVAL_MS = 1500;
const UPLOAD_TIMEOUT_MS = 45 * 60 * 1000;

/** Poll until the backend finishes building the graph. */
async function waitForUpload(
  jobId: string,
  onUpdate: (status: UploadJobStatus) => void
): Promise<UploadJobStatus> {
  const deadline = Date.now() + UPLOAD_TIMEOUT_MS;
  for (;;) {
    const status = await getUploadJob(jobId);
    onUpdate(status);
    if (status.status === 'done' || status.status === 'error') return status;
    if (Date.now() > deadline) {
      throw new Error('The graph build did not finish. Check the backend window for details.');
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}

export function UploadDialog({
  onClose,
  onUploaded,
}: {
  onClose: () => void;
  onUploaded: (res: UploadResponse) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [debug, setDebug] = useState<string[]>([]);
  const [progress, setProgress] = useState<{ percent: number; message: string }>({ percent: 0, message: '' });
  const [limitMb, setLimitMb] = useState(200);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const { logProjectTask } = useProfileAndTasks();

  useEffect(() => {
    let cancelled = false;
    void getBackendStatus().then((status) => {
      if (!cancelled && status?.maxUploadMb) setLimitMb(status.maxUploadMb);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const pick = (f: File | undefined) => {
    if (!f) return;
    const ext = f.name.split('.').pop()?.toLowerCase();
    if (ext !== 'csv' && ext !== 'pdf') {
      setError('Only .pdf and .csv files are supported.');
      return;
    }
    if (limitMb > 0 && f.size > limitMb * 1024 * 1024) {
      setError(
        `This file is ${(f.size / (1024 * 1024)).toFixed(1)} MB. The limit is ${limitMb} MB — split it or reduce it first.`
      );
      return;
    }
    setError(null);
    setFile(f);
    if (!name) setName(f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
  };

  const submit = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    setProgress({ percent: 0, message: '' });
    const trace = [`POST /api/upload`, `file ${file.name} (${file.size} bytes)`, name.trim() ? `name ${name.trim()}` : 'name from filename'];
    setDebug(trace);
    try {
      const started = await startUpload(file, name);
      setDebug([...trace, `job ${started.job_id} queued`]);

      const status = await waitForUpload(started.job_id, (job) => {
        setProgress({ percent: job.percent ?? 0, message: job.message ?? '' });
        if (job.debug?.length) setDebug(job.debug.slice(-10));
      });

      if (status.status === 'error' || !status.result) {
        const failure = new Error(status.error || 'Upload failed') as Error & { debug?: string[] };
        failure.debug = status.debug ?? [];
        throw failure;
      }

      const result: UploadResponse = status.result;
      setDebug([...(result.debug ?? trace), `saved ${result.ingested_nodes} nodes in ${result.collection}`]);
      logProjectTask(
        'ingestion',
        `Document Ingested: ${name || file.name}`,
        `Extracted & indexed ${result.ingested_nodes} knowledge graph nodes into Qdrant (${result.collection})`
      );
      onUploaded(result);
    } catch (cause) {
      const extra = cause instanceof Error && 'debug' in cause && Array.isArray((cause as { debug?: string[] }).debug)
        ? (cause as { debug: string[] }).debug
        : [];
      setDebug(extra.length ? extra : [...trace, cause instanceof Error ? cause.message : 'Upload failed']);
      setError(cause instanceof Error ? cause.message : 'Upload failed');
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Add a document"
      subtitle="Each document becomes its own knowledge graph you can chat with."
      onClose={busy ? () => {} : onClose}
    >
      <div
        className={`dropzone ${dragging ? 'is-drag' : ''} ${file ? 'has-file' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          pick(e.dataTransfer.files?.[0]);
        }}
        onClick={() => !busy && inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => e.key === 'Enter' && inputRef.current?.click()}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".csv,.pdf"
          hidden
          onChange={(e) => pick(e.target.files?.[0])}
        />
        {file ? (
          <>
            <span className="file-badge">{file.name.split('.').pop()?.toUpperCase()}</span>
            <strong>{file.name}</strong>
            <span className="muted">{(file.size / 1024).toFixed(0)} KB · click to choose another</span>
          </>
        ) : (
          <>
            <span className="dropzone-icon" aria-hidden>
              ↑
            </span>
            <strong>Drop a PDF or CSV here</strong>
            <span className="muted">or click to browse · up to {limitMb} MB</span>
          </>
        )}
      </div>

      <label className="field">
        <span>Graph name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Placement report 2026" disabled={busy} />
      </label>

      {error && <div className="alert alert-error">{error}</div>}
      {busy && (
        <div
          className="upload-progress"
          style={{ height: 6, borderRadius: 999, background: 'var(--line, #e5e7eb)', overflow: 'hidden', marginTop: 4 }}
          role="progressbar"
          aria-valuenow={progress.percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Graph build progress"
        >
          <div style={{ height: '100%', width: `${progress.percent}%`, background: 'var(--teal)', transition: 'width 0.3s ease' }} />
        </div>
      )}
      {debug.length > 0 && (
        <pre className="upload-debug" aria-label="Upload debug log">
          {debug.join('\n')}
        </pre>
      )}

      <div className="modal-actions">
        {busy && (
          <span className="busy-note">
            <span className="spinner" />{' '}
            {progress.message
              ? `${progress.message}${progress.percent ? ` · ${progress.percent}%` : ''}`
              : 'Uploading the document…'}
          </span>
        )}
        <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="btn" onClick={() => void submit()} disabled={!file || busy}>
          {busy ? 'Building graph…' : 'Build graph'}
        </button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- new chat

export function NewChatDialog({
  graphs,
  initial = [],
  onClose,
}: {
  graphs: GraphInfo[];
  initial?: string[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>(initial.length ? initial : graphs.length === 1 ? [graphs[0].id] : []);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { logProjectTask } = useProfileAndTasks();

  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]));

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const chat = await createChat(selected, title);
      logProjectTask(
        'chat',
        `Created Chat: "${chat.title}"`,
        `Connected to ${selected.length} document graph${selected.length === 1 ? '' : 's'}`
      );
      router.push(`/chat/${chat.id}`);
      onClose();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('gm:chats-changed'));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create chat');
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Start a new chat"
      subtitle="Select which document graphs to search and answer from."
      onClose={busy ? () => {} : onClose}
    >
      <div className="new-chat-dialog-content">
        <label className="field">
          <span>Chat title (optional)</span>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Compare 2024 and 2025"
            className="new-chat-title-input"
          />
        </label>

        <div className="field">
          <div className="new-chat-docs-header">
            <span>
              Documents (<strong>{plural(selected.length, 'graph')} selected</strong>)
            </span>
            <div className="new-chat-quick-actions">
              <button
                type="button"
                className="btn-link-action"
                onClick={() => setSelected(graphs.map((g) => g.id))}
                disabled={selected.length === graphs.length}
              >
                Select all
              </button>
              <span className="action-sep">·</span>
              <button
                type="button"
                className="btn-link-action"
                onClick={() => setSelected([])}
                disabled={selected.length === 0}
              >
                Clear
              </button>
            </div>
          </div>

          <div className="new-chat-picker-list">
            {graphs.length === 0 && (
              <p className="muted tiny" style={{ padding: '12px 0' }}>
                No document graphs available. Add a document first.
              </p>
            )}
            {graphs.map((g) => {
              const on = selected.includes(g.id);
              return (
                <div
                  key={g.id}
                  className={`new-chat-picker-card ${on ? 'is-selected' : ''}`}
                  onClick={() => toggle(g.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === ' ' || e.key === 'Enter') {
                      e.preventDefault();
                      toggle(g.id);
                    }
                  }}
                >
                  <div className="picker-card-left">
                    <span className="picker-color-dot" style={{ background: 'var(--teal)' }} />
                    <div className="picker-info">
                      <span className="picker-title" title={g.name}>{g.name}</span>
                      <span className="picker-meta-count">
                        {plural(g.node_count, 'node')} · {plural(g.edge_count, 'link')}
                      </span>
                    </div>
                  </div>
                  <div className={`picker-checkbox ${on ? 'is-checked' : ''}`}>
                    {on && (
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void start()}
            disabled={selected.length === 0 || busy}
          >
            {busy ? 'Creating chat…' : selected.length > 1 ? `Start chat (${selected.length} graphs)` : 'Start chat'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- confirm delete dialog

export function ConfirmDialog({
  title = 'Confirm deletion',
  message,
  confirmLabel = 'Delete',
  isDanger = true,
  onConfirm,
  onClose,
}: {
  title?: string;
  message: string;
  confirmLabel?: string;
  isDanger?: boolean;
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);

  const handleConfirm = async () => {
    try {
      setBusy(true);
      await onConfirm();
    } finally {
      setBusy(false);
      onClose();
    }
  };

  return (
    <Modal title={title} onClose={onClose}>
      <div style={{ padding: '6px 0 20px', color: 'var(--ink-soft)', fontSize: '14px', lineHeight: 1.6 }}>
        {message}
      </div>
      <div className="modal-actions">
        <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button
          type="button"
          className={`btn ${isDanger ? 'btn-danger' : ''}`}
          onClick={() => void handleConfirm()}
          disabled={busy}
          autoFocus
        >
          {busy ? 'Deleting…' : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
