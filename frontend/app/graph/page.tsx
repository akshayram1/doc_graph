'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import DocToggleBar from '@/components/DocToggleBar';
import GraphVisualizer from '@/components/GraphVisualizer';
import { ConfirmDialog } from '@/components/Dialogs';
import TopNav from '@/components/TopNav';
import { createChat, deleteGraph, listGraphs, type GraphInfo } from '@/lib/api';

function Explorer() {
  const router = useRouter();
  const params = useSearchParams();
  const [graphs, setGraphs] = useState<GraphInfo[]>([]);
  const [ids, setIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [showConfirmDelete, setShowConfirmDelete] = useState(false);

  useEffect(() => {
    listGraphs()
      .then((g) => {
        setGraphs(g);
        const fromUrl = (params.get('ids') ?? '').split(',').filter((id) => g.some((x) => x.id === id));
        setIds(fromUrl);
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not load graphs'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const change = (next: string[]) => {
    setIds(next);
    router.replace(`/graph?ids=${next.join(',')}`, { scroll: false });
  };

  const handleExecuteDelete = async () => {
    const chosen = graphs.filter((graph) => ids.includes(graph.id));
    if (chosen.length === 0) return;
    try {
      await Promise.all(chosen.map((graph) => deleteGraph(graph.id)));
      router.push('/');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not delete the graph');
    }
  };

  const deleteLabel = () => {
    const chosen = graphs.filter((graph) => ids.includes(graph.id));
    return chosen.length === 1 ? `“${chosen[0].name}”` : `${chosen.length} graphs`;
  };

  return (
    <div className="explorer">
      <TopNav />
      <header className="explorer-top">
        <DocToggleBar graphs={graphs} selected={ids} onChange={change} label="Showing" />
        <span className="spacer" />
        <button type="button" className="btn btn-sm btn-danger" disabled={ids.length === 0} onClick={() => setShowConfirmDelete(true)}>
          {ids.length > 1 ? 'Delete graphs' : 'Delete graph'}
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={ids.length === 0}
          onClick={async () => router.push(`/chat/${(await createChat(ids)).id}`)}
        >
          Chat with {ids.length > 1 ? `these ${ids.length}` : 'this graph'}
        </button>
      </header>
      {error && <div className="alert alert-error">{error}</div>}
      <div className="explorer-stage" style={{ position: 'relative' }}>
        <GraphVisualizer
          graphs={graphs}
          graphIds={ids}
          focusUid={params.get('node')}
          title={ids.length === 1 ? graphs.find((g) => g.id === ids[0])?.name ?? 'Graph' : `${ids.length} documents`}
        />
      </div>

      {showConfirmDelete && (
        <ConfirmDialog
          title="Delete graph"
          message={`Are you sure you want to delete ${deleteLabel()}? The nodes will be removed from vector storage. Chats keep their text messages but lose access to these graphs.`}
          confirmLabel="Delete Graphs"
          onConfirm={handleExecuteDelete}
          onClose={() => setShowConfirmDelete(false)}
        />
      )}
    </div>
  );
}

export default function GraphPage() {
  return (
    <Suspense fallback={null}>
      <Explorer />
    </Suspense>
  );
}
