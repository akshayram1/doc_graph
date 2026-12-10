'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  getDocumentPreview,
  getDocumentCsvData,
  attachDocumentFile,
  createChat,
  type DocumentPreviewData,
  type CsvPreviewData,
  type GraphInfo,
} from '@/lib/api';
import { typeStyle } from '@/lib/nodeTypes';

type Props = {
  graph: GraphInfo;
  onClose: () => void;
};

type PreviewTab = 'file' | 'entities' | 'overview';

export default function DocumentPreviewModal({ graph, onClose }: Props) {
  const router = useRouter();
  const [data, setData] = useState<DocumentPreviewData | null>(null);
  const [csvData, setCsvData] = useState<CsvPreviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [attaching, setAttaching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<PreviewTab>('file');
  const [copied, setCopied] = useState(false);

  // Reader search query
  const [readerQuery, setReaderQuery] = useState('');

  // Entities tab filters
  const [entityQuery, setEntityQuery] = useState('');
  const [selectedType, setSelectedType] = useState<string>('all');

  // CSV search filter
  const [csvQuery, setCsvQuery] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const loadPreview = async () => {
    setLoading(true);
    setError(null);
    try {
      const preview = await getDocumentPreview(graph.id);
      setData(preview);
      if (preview.file_type === 'csv' && preview.has_file) {
        try {
          const csv = await getDocumentCsvData(graph.id);
          setCsvData(csv);
        } catch {}
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load document preview');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPreview();
  }, [graph.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleStartChat = async () => {
    try {
      const chat = await createChat([graph.id]);
      router.push(`/chat/${chat.id}`);
    } catch {
      router.push(`/chats`);
    }
  };

  const handleAttachFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAttaching(true);
    try {
      await attachDocumentFile(graph.id, file);
      await loadPreview();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to attach file');
    } finally {
      setAttaching(false);
    }
  };

  const handleCopyFullText = () => {
    if (!data) return;
    const fullText = data.nodes
      .filter((n) => n.text)
      .map((n) => `### ${n.label} (${n.type})\n${n.text}`)
      .join('\n\n');
    navigator.clipboard.writeText(fullText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2200);
  };

  const filteredNodes = (data?.nodes ?? []).filter((n) => {
    const matchesType = selectedType === 'all' || n.type === selectedType;
    const matchesQuery =
      !entityQuery.trim() ||
      n.label.toLowerCase().includes(entityQuery.toLowerCase()) ||
      n.text.toLowerCase().includes(entityQuery.toLowerCase());
    return matchesType && matchesQuery;
  });

  const readerNodes = (data?.nodes ?? []).filter((n) => {
    if (!readerQuery.trim()) return true;
    const q = readerQuery.toLowerCase();
    return n.label.toLowerCase().includes(q) || n.text.toLowerCase().includes(q);
  });

  const filteredCsvRows = (csvData?.rows ?? []).filter((row) => {
    if (!csvQuery.trim()) return true;
    return row.some((cell) => cell.toLowerCase().includes(csvQuery.toLowerCase()));
  });

  const fileExt = (graph.filename.split('.').pop() || 'DOC').toUpperCase();

  return (
    <div className="doc-preview-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="doc-preview-modal" role="dialog" aria-modal="true" aria-label={`Preview ${graph.name}`}>
        {/* Top Header */}
        <div className="doc-preview-header">
          <div className="doc-preview-header-left">
            <span className="doc-preview-chip">
              {fileExt}
            </span>
            <div className="doc-preview-titles">
              <h2 className="doc-preview-title">{graph.name}</h2>
              <div className="doc-preview-meta">
                <span className="doc-preview-filename" title={graph.filename}>
                  {graph.filename}
                </span>
                <span className="meta-sep">·</span>
                <span className="doc-preview-stats">
                  <b>{graph.node_count}</b> nodes · <b>{graph.edge_count}</b> links
                </span>
              </div>
            </div>
          </div>

          <div className="doc-preview-header-actions">
            <button type="button" className="btn btn-sm btn-ghost" onClick={handleStartChat}>
              💬 Chat
            </button>
            <Link href={`/graph?ids=${graph.id}`} className="btn btn-sm btn-ghost">
              🕸️ View Graph
            </Link>
            {data?.has_file && data.file_url ? (
              <a
                href={data.file_url}
                target="_blank"
                rel="noreferrer"
                className="btn btn-sm btn-ghost"
                title="Open raw document file in a new tab"
              >
                ↗ Open File
              </a>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={attaching}
                  title="Link the original PDF/CSV file from your device to enable full visual page preview"
                >
                  {attaching ? 'Attaching…' : '📂 Attach Original File'}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.csv"
                  style={{ display: 'none' }}
                  onChange={handleAttachFile}
                />
              </>
            )}
            <button type="button" className="doc-preview-close-btn" onClick={onClose} aria-label="Close preview">
              ✕
            </button>
          </div>
        </div>

        {/* Tab Navigation Bar */}
        <div className="doc-preview-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'file'}
            className={`doc-preview-tab-btn ${tab === 'file' ? 'is-active' : ''}`}
            onClick={() => setTab('file')}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
            </svg>
            <span>{data?.has_file ? 'Original File View' : 'Document Reader View'}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'entities'}
            className={`doc-preview-tab-btn ${tab === 'entities' ? 'is-active' : ''}`}
            onClick={() => setTab('entities')}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="18" cy="5" r="3" />
              <circle cx="6" cy="12" r="3" />
              <circle cx="18" cy="19" r="3" />
              <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
              <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
            </svg>
            <span>Knowledge Entities ({graph.node_count})</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'overview'}
            className={`doc-preview-tab-btn ${tab === 'overview' ? 'is-active' : ''}`}
            onClick={() => setTab('overview')}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <path d="M3 9h18M9 21V9" />
            </svg>
            <span>Summary & Stats</span>
          </button>
        </div>

        {/* Modal Main Body */}
        <div className="doc-preview-body">
          {loading && (
            <div className="doc-preview-loading">
              <span className="gx-spinner" />
              <span>Loading document preview…</span>
            </div>
          )}

          {error && (
            <div className="alert alert-error" style={{ margin: 20 }}>
              {error}
            </div>
          )}

          {!loading && !error && data && (
            <>
              {/* TAB 1: FILE PREVIEW */}
              {tab === 'file' && (
                <div className="doc-file-view-container">
                  {/* PDF embedded viewer */}
                  {data.has_file && data.file_type === 'pdf' && data.file_url && (
                    <div className="pdf-frame-wrapper">
                      <iframe
                        src={`${data.file_url}#toolbar=1&navpanes=0`}
                        className="doc-pdf-iframe"
                        title={data.filename}
                      />
                    </div>
                  )}

                  {/* CSV spreadsheet table viewer */}
                  {data.has_file && data.file_type === 'csv' && csvData && (
                    <div className="csv-table-view">
                      <div className="csv-toolbar">
                        <input
                          type="text"
                          placeholder="Search in spreadsheet data…"
                          value={csvQuery}
                          onChange={(e) => setCsvQuery(e.target.value)}
                          className="csv-search-input"
                        />
                        <span className="csv-count-badge">
                          Showing {filteredCsvRows.length} of {csvData.total_rows} rows
                        </span>
                      </div>
                      <div className="csv-table-scroll">
                        <table className="csv-data-table">
                          <thead>
                            <tr>
                              <th>#</th>
                              {csvData.columns.map((col, idx) => (
                                <th key={idx}>{col}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {filteredCsvRows.map((row, rIdx) => (
                              <tr key={rIdx}>
                                <td className="csv-row-num">{rIdx + 1}</td>
                                {row.map((val, cIdx) => (
                                  <td key={cIdx}>{val}</td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Document Reader Mode (Formatted reading view + Option to attach original PDF) */}
                  {!data.has_file && (
                    <div className="doc-reader-view">
                      {/* Notice Banner */}
                      <div className="doc-attach-banner">
                        <div className="doc-attach-banner-left">
                          <span className="doc-banner-icon">💡</span>
                          <div>
                            <strong>Want to view the original visual PDF pages?</strong>
                            <p className="muted tiny" style={{ margin: 0 }}>
                              Attach the original file from your device once to view the actual PDF pages with layout and fonts.
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={attaching}
                        >
                          {attaching ? 'Uploading…' : '📂 Attach Original File'}
                        </button>
                      </div>

                      {/* Continuous Document Reader Toolbar */}
                      <div className="doc-reader-toolbar">
                        <div className="doc-reader-search-wrap">
                          <input
                            type="text"
                            placeholder="Search keywords within this document…"
                            value={readerQuery}
                            onChange={(e) => setReaderQuery(e.target.value)}
                            className="doc-reader-search-input"
                          />
                        </div>
                        <div className="doc-reader-actions">
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            onClick={handleCopyFullText}
                            title="Copy full document text to clipboard"
                          >
                            {copied ? '✓ Copied!' : '📋 Copy All Text'}
                          </button>
                          <span className="doc-reader-count">
                            {readerNodes.length} sections
                          </span>
                        </div>
                      </div>

                      {/* Document Book / Article Reader View */}
                      <article className="doc-reader-article">
                        <header className="doc-reader-title-block">
                          <h1 className="doc-reader-doc-title">{data.name}</h1>
                          <p className="doc-reader-doc-sub muted">
                            Source Document: <code>{data.filename}</code> · Indexed {data.node_count} key sections
                          </p>
                          <hr className="doc-reader-divider" />
                        </header>

                        <div className="doc-reader-sections">
                          {readerNodes.length === 0 && (
                            <div className="entities-empty-msg">No sections matched your keyword search.</div>
                          )}
                          {readerNodes.map((node, idx) => (
                            <section key={node.uid} className="doc-reader-section">
                              <div className="doc-reader-sec-head">
                                <span className="doc-reader-sec-num">{idx + 1}.</span>
                                <h3 className="doc-reader-sec-title">{node.label}</h3>
                                <span
                                  className="fallback-type-pill"
                                  style={{
                                    color: typeStyle(node.type).cssColor,
                                    borderColor: `color-mix(in srgb, ${typeStyle(node.type).cssColor} 40%, transparent)`,
                                  }}
                                >
                                  {typeStyle(node.type).label}
                                </span>
                              </div>
                              <p className="doc-reader-sec-text">
                                {node.text || 'No text extracted for this entity.'}
                              </p>
                            </section>
                          ))}
                        </div>
                      </article>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: EXTRACTED ENTITIES */}
              {tab === 'entities' && (
                <div className="doc-entities-view">
                  {/* Filter Toolbar */}
                  <div className="entities-toolbar">
                    <input
                      type="text"
                      className="entities-search-input"
                      placeholder="Search extracted entities or facts…"
                      value={entityQuery}
                      onChange={(e) => setEntityQuery(e.target.value)}
                    />

                    <div className="entities-type-pills">
                      <button
                        type="button"
                        className={`type-filter-btn ${selectedType === 'all' ? 'is-active' : ''}`}
                        onClick={() => setSelectedType('all')}
                      >
                        All ({data.nodes.length})
                      </button>
                      {Object.entries(data.type_counts).map(([t, count]) => {
                        const style = typeStyle(t);
                        return (
                          <button
                            key={t}
                            type="button"
                            className={`type-filter-btn ${selectedType === t ? 'is-active' : ''}`}
                            onClick={() => setSelectedType(t)}
                          >
                            <span className="type-dot" style={{ background: style.cssColor }} />
                            <span>{style.label}</span>
                            <span className="type-count">({count})</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Entities Grid / List */}
                  <div className="entities-card-list">
                    {filteredNodes.length === 0 && (
                      <div className="entities-empty-msg">No entities matching your search criteria.</div>
                    )}
                    {filteredNodes.map((node) => {
                      const style = typeStyle(node.type);
                      return (
                        <div key={node.uid} className="entity-preview-card">
                          <div className="entity-card-head">
                            <span
                              className="entity-type-badge"
                              style={{
                                color: style.cssColor,
                                borderColor: `color-mix(in srgb, ${style.cssColor} 40%, transparent)`,
                              }}
                            >
                              {style.label}
                            </span>
                            <strong className="entity-card-label">{node.label}</strong>
                          </div>
                          {node.text && <p className="entity-card-text">{node.text}</p>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* TAB 3: SUMMARY & STATS */}
              {tab === 'overview' && (
                <div className="doc-overview-view">
                  <div className="overview-stats-grid">
                    <div className="overview-stat-box">
                      <span className="stat-box-num">
                        {data.node_count}
                      </span>
                      <span className="stat-box-lbl">Knowledge Entities</span>
                    </div>
                    <div className="overview-stat-box">
                      <span className="stat-box-num">{data.edge_count}</span>
                      <span className="stat-box-lbl">Graph Connections</span>
                    </div>
                    <div className="overview-stat-box">
                      <span className="stat-box-num">{Object.keys(data.type_counts).length}</span>
                      <span className="stat-box-lbl">Entity Types</span>
                    </div>
                    <div className="overview-stat-box">
                      <span className="stat-box-num">{fileExt}</span>
                      <span className="stat-box-lbl">Format</span>
                    </div>
                  </div>

                  <div className="overview-details-card">
                    <h3>Document Metadata</h3>
                    <div className="dash-field-row">
                      <span className="dash-field-lbl">Graph ID:</span>
                      <span className="dash-field-val"><code>{data.id}</code></span>
                    </div>
                    <div className="dash-field-row">
                      <span className="dash-field-lbl">Original File:</span>
                      <span className="dash-field-val">{data.filename}</span>
                    </div>
                    <div className="dash-field-row">
                      <span className="dash-field-lbl">Uploaded Date:</span>
                      <span className="dash-field-val">{data.created_at}</span>
                    </div>
                    <div className="dash-field-row">
                      <span className="dash-field-lbl">Preview Availability:</span>
                      <span className="dash-field-val">
                        {data.has_file ? '✅ Visual Document & Extracted Graph' : 'Extracted Document Knowledge'}
                      </span>
                    </div>
                  </div>

                  <div className="overview-details-card">
                    <h3>Entity Type Breakdown</h3>
                    <div className="overview-types-bar">
                      {Object.entries(data.type_counts).map(([t, count]) => {
                        const style = typeStyle(t);
                        return (
                          <div key={t} className="type-breakdown-row">
                            <span className="type-swatch" style={{ background: style.cssColor }} />
                            <span className="type-name">{style.label}</span>
                            <span className="spacer" />
                            <strong>{count} entities</strong>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
