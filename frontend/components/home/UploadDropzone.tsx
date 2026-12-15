'use client';

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getBackendStatus, getUploadJob, startUpload, type UploadJobStatus, type UploadResponse } from '@/lib/api';
import { toast } from '@/lib/toast';

const POLL_MS = 1400;
const STEPS = ['Uploading', 'Extracting', 'Mapping links', 'Done'];

function stepIndex(status?: UploadJobStatus['status']): number {
  if (status === 'done') return 3;
  if (status === 'saving') return 2;
  if (status === 'extracting') return 1;
  return 0;
}

function stepPercent(step: number, job?: UploadJobStatus): number {
  if (step >= 3) return 100;
  if (typeof job?.percent === 'number' && job.percent > 0) return Math.min(96, Math.round(job.percent));
  return [12, 46, 78, 100][step];
}

export default function UploadDropzone({
  onUploaded,
  onRefresh,
}: {
  onUploaded: (result: UploadResponse) => void;
  onRefresh: () => void;
}) {
  const reduce = useReducedMotion();
  const [dragging, setDragging] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(0);
  const [percent, setPercent] = useState(0);
  const [stageText, setStageText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<UploadResponse | null>(null);
  const [limitMb, setLimitMb] = useState(200);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    getBackendStatus()
      .then((status) => {
        if (status?.maxUploadMb) setLimitMb(status.maxUploadMb);
      })
      .catch(() => {});
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const validate = (f: File): string | null => {
    const ext = f.name.split('.').pop()?.toLowerCase();
    if (ext !== 'pdf' && ext !== 'csv') return 'Only PDF and CSV files are supported.';
    if (limitMb > 0 && f.size > limitMb * 1024 * 1024) {
      return `This file is ${(f.size / (1024 * 1024)).toFixed(1)} MB. The limit is ${limitMb} MB.`;
    }
    return null;
  };

  const runUpload = useCallback(async (picked: File) => {
    const invalid = validate(picked);
    if (invalid) {
      setError(invalid);
      toast(invalid, 'error');
      return;
    }
    setFile(picked);
    setError(null);
    setResult(null);
    setBusy(true);
    setStep(0);
    setPercent(8);
    setStageText('Uploading');
    try {
      const name = picked.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
      const started = await startUpload(picked, name);
      setPercent(14);
      let finished: UploadJobStatus | null = null;
      for (;;) {
        const status = await getUploadJob(started.job_id);
        if (!mountedRef.current) return;
        const activeStep = stepIndex(status.status);
        setStep(activeStep);
        setPercent((prev) => {
          const next = stepPercent(activeStep, status);
          // Keep the ring moving forward smoothly while the job runs.
          return status.status === 'done' ? 100 : Math.max(prev, Math.min(96, next));
        });
        setStageText(status.message || STEPS[activeStep]);
        if (status.status === 'done' || status.status === 'error') {
          finished = status;
          break;
        }
        await new Promise((resolve) => window.setTimeout(resolve, POLL_MS));
      }
      if (finished.status === 'error' || !finished.result) {
        throw new Error(finished.error || 'Upload failed');
      }
      setResult(finished.result);
      setStep(3);
      setPercent(100);
      setStageText(STEPS[3]);
      setBusy(false);
      toast(`“${finished.result.graph.name}” is ready`, 'success');
      onUploaded(finished.result);
      onRefresh();
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('gm:chats-changed'));
    } catch (cause) {
      if (!mountedRef.current) return;
      const message = cause instanceof Error ? cause.message : 'Upload failed';
      setError(message);
      setBusy(false);
      toast(message, 'error');
    }
  }, [limitMb, onRefresh, onUploaded]);

  const handleFiles = (files: FileList | null) => {
    const first = files?.[0];
    if (first) void runUpload(first);
  };

  const reset = () => {
    setFile(null);
    setResult(null);
    setError(null);
    setBusy(false);
    setStep(0);
    setPercent(0);
    setStageText('');
    if (inputRef.current) inputRef.current.value = '';
  };

  const radius = 34;
  const circumference = 2 * Math.PI * radius;

  return (
    <section className="upload-studio" aria-labelledby="upload-title">
      <div className="upload-head">
        <span className="mono-label">Build a graph</span>
        <h2 id="upload-title">Drop a document. Watch it become a graph.</h2>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept=".csv,.pdf"
        className="upload-file-input"
        onChange={(event) => handleFiles(event.target.files)}
        aria-label="Choose a PDF or CSV file"
      />

      <AnimatePresence mode="wait">
        {result ? (
          <motion.div
            key="done"
            className="upload-success"
            initial={{ opacity: 0, y: reduce ? 0 : 10, scale: reduce ? 1 : 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          >
            <motion.div
              className="upload-success-mark"
              initial={{ scale: reduce ? 1 : 0.5 }}
              animate={{ scale: 1 }}
              transition={{ type: 'spring', stiffness: 300, damping: 18 }}
              aria-hidden
            >
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <motion.path
                  d="m5 12.5 4.5 4.5L19 7.5"
                  initial={{ pathLength: reduce ? 1 : 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: reduce ? 0 : 0.35, delay: reduce ? 0 : 0.15 }}
                />
              </svg>
            </motion.div>
            <div className="upload-success-copy">
              <strong>{result.graph.name} is ready.</strong>
              <span>
                {result.ingested_nodes || result.graph.node_count} nodes · {result.graph.edge_count} links mapped.
              </span>
            </div>
            <div className="upload-success-actions">
              <Link href={`/graph?ids=${encodeURIComponent(result.graph.id)}`} className="btn">
                Open graph
              </Link>
              <button type="button" className="btn btn-outline" onClick={reset}>
                Add another
              </button>
            </div>
          </motion.div>
        ) : busy ? (
          <motion.div
            key="busy"
            className="upload-progress-card"
            initial={{ opacity: 0, y: reduce ? 0 : 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
          >
            <div className="upload-ring-wrap">
              <svg width="88" height="88" viewBox="0 0 88 88" aria-hidden>
                <circle cx="44" cy="44" r={radius} className="upload-ring-track" />
                <motion.circle
                  cx="44"
                  cy="44"
                  r={radius}
                  className="upload-ring-bar"
                  strokeDasharray={circumference}
                  animate={{ strokeDashoffset: circumference * (1 - percent / 100) }}
                  transition={{ duration: reduce ? 0 : 0.5, ease: 'easeOut' }}
                  transform="rotate(-90 44 44)"
                />
              </svg>
              <span className="upload-ring-num">{percent}%</span>
            </div>
            <div className="upload-progress-body">
              <strong>{file?.name ?? 'Uploading…'}</strong>
              <span className="upload-stage-text">{stageText || 'Uploading the file…'}</span>
              <ol className="upload-steps">
                {STEPS.map((label, i) => (
                  <li key={label} className={`upload-step ${i < step ? 'is-done' : ''} ${i === step ? 'is-active' : ''}`}>
                    <span className="upload-step-dot" aria-hidden>
                      {i < step ? '✓' : ''}
                    </span>
                    {label}
                  </li>
                ))}
              </ol>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="idle"
            className={`dropzone-studio ${dragging ? 'is-drag' : ''} ${error ? 'has-error' : ''}`}
            animate={{ scale: dragging && !reduce ? 1.012 : 1 }}
            transition={{ type: 'spring', stiffness: 320, damping: 24 }}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              handleFiles(event.dataTransfer.files);
            }}
            role="button"
            tabIndex={0}
            aria-label="Drop a PDF or CSV file here, or press Enter to choose a file"
            onClick={() => inputRef.current?.click()}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                inputRef.current?.click();
              }
            }}
          >
            <motion.span
              className="dropzone-studio-icon"
              animate={
                reduce
                  ? undefined
                  : dragging
                    ? { y: 4, rotate: 0 }
                    : { y: [0, -5, 0] }
              }
              transition={{ duration: 2.6, repeat: reduce ? 0 : Infinity, ease: 'easeInOut' }}
              aria-hidden
            >
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 16V4M7 9l5-5 5 5" />
                <path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
              </svg>
            </motion.span>
            <strong>{dragging ? 'Drop to build your graph' : 'Drag your PDF or CSV here'}</strong>
            <span className="muted">
              or <span className="dropzone-browse">browse files</span> · up to {limitMb} MB
            </span>
            {error && <span className="dropzone-error">{error}</span>}
            <div className="dropzone-tags" aria-hidden>
              <span>PDF</span>
              <span>CSV</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
