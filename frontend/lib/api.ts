const configuredApiUrl = (process.env.NEXT_PUBLIC_API_URL ?? 'http://127.0.0.1:8000').replace(/\/$/, '');

export const apiUrl = configuredApiUrl;

function apiBase(): string {
  if (typeof window !== 'undefined') {
    return '';
  }
  return configuredApiUrl;
}

export type BackendStatus = {
  app?: string;
  app_name?: string;
  environment?: string;
  status?: string;
  timestamp?: string;
  collection?: string;
  qdrant_collection?: string;
  qdrant_nodes_count?: number;
  qdrantConfigured?: boolean;
  chatConfigured?: boolean;
  oauthConfigured?: boolean;
  maxUploadMb?: number;
};

export type AuthUser = {
  id: string;
  email: string;
  name: string;
  picture: string;
};

export type AuthStatus = {
  authenticated: boolean;
  oauth_configured: boolean;
  user: AuthUser | null;
};

/** One uploaded document = one graph. */
export type GraphInfo = {
  id: string;
  name: string;
  filename: string;
  color: string;
  node_count: number;
  edge_count: number;
  created_at: string;
};

export type GraphNode = {
  uid: string;
  key: string;
  graph_id: string;
  label: string;
  type: string;
  text?: string | null;
};

export type GraphEdge = {
  source: string;
  target: string;
  type: string;
  cross: boolean;
};

export type GraphData = {
  nodes: GraphNode[];
  edges: GraphEdge[];
};

export type SearchHit = {
  uid: string;
  key: string;
  graph_id: string;
  label: string;
  type: string;
  text?: string;
  score: number;
};

export type StoredMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
  graph_ids: string[];
  sources: SearchHit[];
};

export type ChatSummary = {
  id: string;
  title: string;
  graph_ids: string[];
  pinned?: boolean;
  created_at: string;
  updated_at: string;
  message_count: number;
  last_message?: string;
};

export type ChatSession = {
  id: string;
  title: string;
  graph_ids: string[];
  pinned?: boolean;
  created_at: string;
  updated_at: string;
  messages: StoredMessage[];
};

export type ChatTurn = {
  chat: ChatSession;
  reply: StoredMessage;
};

export type UploadResponse = {
  graph: GraphInfo;
  extracted_nodes?: number;
  ingested_nodes: number;
  collection?: string;
  debug?: string[];
  timings?: Record<string, number>;
  cached?: boolean;
};

export type UploadJobAccepted = {
  job_id: string;
  filename: string;
  size: number;
  max_upload_mb: number;
  debug?: string[];
};

export type UploadJobStatus = {
  job_id: string;
  status: 'queued' | 'extracting' | 'saving' | 'done' | 'error';
  stage?: string;
  message?: string;
  percent?: number;
  done?: number;
  total?: number;
  chunks_total?: number;
  chunks_processed?: number;
  chunks_failed?: number;
  timings?: Record<string, number>;
  error?: string | null;
  result?: UploadResponse | null;
  debug?: string[];
};

export type ApiFailure = Error & { debug?: string[] };

function asFailure(message: string, debug: string[] = []): ApiFailure {
  const error = new Error(message) as ApiFailure;
  error.debug = debug;
  return error;
}

async function readError(response: Response): Promise<ApiFailure> {
  const text = await response.text();
  try {
    const body = JSON.parse(text) as { detail?: unknown; message?: unknown; debug?: unknown };
    const topDebug = Array.isArray(body.debug) ? body.debug.map(String) : [];
    const detail = body.detail;
    if (detail && typeof detail === 'object' && !Array.isArray(detail)) {
      const record = detail as { message?: unknown; debug?: unknown };
      const debug = Array.isArray(record.debug) ? record.debug.map(String) : topDebug;
      const message = typeof record.message === 'string' ? record.message : `Request failed (${response.status})`;
      return asFailure(message, debug);
    }
    if (typeof detail === 'string' && detail.trim()) return asFailure(detail, topDebug);
    if (typeof body.message === 'string' && body.message.trim()) return asFailure(body.message, topDebug);
  } catch {
    const plain = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (plain) return asFailure(plain.slice(0, 400));
  }
  return asFailure(`Request failed (${response.status})`);
}

// ------------------------------------------------------------ client-side cache & deduplication
const apiCache = new Map<string, { time: number; data: unknown }>();
const inFlight = new Map<string, Promise<unknown>>();
const CACHE_TTL_MS = 15000; // 15 seconds in-memory cache for ultra-fast tab navigation

export function clearClientApiCache() {
  apiCache.clear();
  inFlight.clear();
}

async function request<T>(path: string, init?: RequestInit, options?: { noCache?: boolean }): Promise<T> {
  const method = (init?.method || 'GET').toUpperCase();
  const isGet = method === 'GET';
  const cacheable = isGet && !options?.noCache;

  // Invalidate cache on mutations
  if (!isGet) {
    clearClientApiCache();
  }

  // Check client cache for GET requests
  if (cacheable) {
    const cached = apiCache.get(path);
    if (cached && Date.now() - cached.time < CACHE_TTL_MS) {
      return cached.data as T;
    }

    // Deduplicate identical simultaneous in-flight requests (e.g. TopNav + Page mounting together)
    const existing = inFlight.get(path);
    if (existing) {
      return existing as Promise<T>;
    }
  }

  const exec = (async (): Promise<T> => {
    let response: Response;
    try {
      response = await fetch(`${apiBase()}${path}`, { cache: 'no-store', ...init });
    } catch {
      throw new Error(
        'Cannot reach the API. On Windows, stop the app and start it again with run.bat so the backend is running on http://127.0.0.1:8000.'
      );
    }
    if (!response.ok) {
      if (
        response.status === 401 &&
        typeof window !== 'undefined' &&
        !path.startsWith('/api/auth/') &&
        !window.location.pathname.startsWith('/login')
      ) {
        clearClientApiCache();
        window.location.assign('/login?error=session_expired');
      }
      throw await readError(response);
    }
    const data = await response.json();
    if (cacheable) {
      apiCache.set(path, { time: Date.now(), data });
    }
    return data as T;
  })();

  if (cacheable) {
    inFlight.set(path, exec as Promise<unknown>);
    exec.finally(() => inFlight.delete(path));
  }

  return exec;
}

function json(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

export async function getBackendStatus(): Promise<BackendStatus | null> {
  try {
    return await request<BackendStatus>('/api/status');
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- auth

export const getAuthStatus = () => request<AuthStatus>('/api/auth/status', undefined, { noCache: true });

export const getCurrentUser = () => request<AuthUser>('/api/auth/me', undefined, { noCache: true });

export async function logoutAuth(): Promise<void> {
  clearClientApiCache();
  await request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
}

// ---------------------------------------------------------------- graphs

export const listGraphs = () => request<GraphInfo[]>('/api/graphs');

export const deleteGraph = (id: string) => {
  clearClientApiCache();
  return request<{ id: string; deleted_nodes: number }>(`/api/graphs/${id}`, { method: 'DELETE' });
};

/** Merged graph for the given documents. An empty list returns an empty graph. */
export const getGraph = (graphIds: string[]) =>
  request<GraphData>(`/api/graph?graph_ids=${encodeURIComponent(graphIds.join(','))}`);

/** Uploads the file and returns a job id right away; the graph is built in the background. */
export function startUpload(file: File, name?: string): Promise<UploadJobAccepted> {
  clearClientApiCache();
  const formData = new FormData();
  formData.append('file', file);
  if (name?.trim()) formData.append('name', name.trim());
  return request<UploadJobAccepted>('/api/upload', { method: 'POST', body: formData });
}

export const getUploadJob = (jobId: string) =>
  request<UploadJobStatus>(`/api/upload/${encodeURIComponent(jobId)}`, undefined, { noCache: true });

// ---------------------------------------------------------------- chats

export const listChats = () => request<ChatSummary[]>('/api/chats');

export const getChat = (id: string) => request<ChatSession>(`/api/chats/${id}`);

export const createChat = (graphIds: string[], title?: string) => {
  clearClientApiCache();
  return request<ChatSession>('/api/chats', json('POST', { graph_ids: graphIds, title }));
};

export const updateChat = (id: string, patch: { title?: string; graph_ids?: string[]; pinned?: boolean }) => {
  clearClientApiCache();
  return request<ChatSession>(`/api/chats/${id}`, json('PATCH', patch));
};

export const deleteChat = (id: string) => {
  clearClientApiCache();
  return request<{ id: string }>(`/api/chats/${id}`, { method: 'DELETE' });
};

export const sendChatMessage = (id: string, message: string, graphIds?: string[]) =>
  request<ChatTurn>(`/api/chats/${id}/messages`, json('POST', { message, graph_ids: graphIds }));

export type DocumentPreviewData = {
  id: string;
  name: string;
  filename: string;
  color: string;
  node_count: number;
  edge_count: number;
  created_at: string;
  has_file: boolean;
  file_type: 'pdf' | 'csv' | null;
  file_size?: number;
  file_url?: string;
  type_counts: Record<string, number>;
  nodes: Array<{
    uid: string;
    key: string;
    label: string;
    type: string;
    text: string;
  }>;
  edges_count: number;
};

export type CsvPreviewData = {
  columns: string[];
  rows: string[][];
  total_rows: number;
};

export const getDocumentPreview = (graphId: string) =>
  request<DocumentPreviewData>(`/api/documents/${graphId}/preview`);

export const getDocumentCsvData = (graphId: string) =>
  request<CsvPreviewData>(`/api/documents/${graphId}/csv-data`);

export const attachDocumentFile = async (graphId: string, file: File) => {
  clearClientApiCache();
  const form = new FormData();
  form.append('file', file);
  return request<{ status: string; file_url: string }>(`/api/documents/${graphId}/attach-file`, {
    method: 'POST',
    body: form,
  });
};
