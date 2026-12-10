let memoryAuthToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;
const mutationListeners = new Set<() => void>();

export interface ApiActivityState {
  activeMutations: number;
  activeGets: number;
  isUpdating: boolean;
}

const activityListeners = new Set<(state: ApiActivityState) => void>();
let activeMutations = 0;
let activeGets = 0;
let postMutationGets = 0;
let postMutationGraceTimer: ReturnType<typeof setTimeout> | null = null;
let postMutationWindowActive = false;
let lastMutationAt = 0;

function getActivitySnapshot(): ApiActivityState {
  return {
    activeMutations,
    activeGets,
    isUpdating: activeMutations > 0 || postMutationGets > 0 || postMutationWindowActive,
  };
}

function emitActivity() {
  const snap = getActivitySnapshot();
  activityListeners.forEach((cb) => {
    try {
      cb(snap);
    } catch {
      // ignore listener errors
    }
  });
}

export function subscribeApiActivity(cb: (state: ApiActivityState) => void): () => void {
  activityListeners.add(cb);
  cb(getActivitySnapshot());
  return () => {
    activityListeners.delete(cb);
  };
}

export function onApiMutation(cb: () => void): () => void {
  mutationListeners.add(cb);
  return () => {
    mutationListeners.delete(cb);
  };
}

export function setAuthToken(token: string | null) {
  memoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return memoryAuthToken;
}

export function setUnauthorizedHandler(cb: () => void) {
  onUnauthorizedCallback = cb;
}

export async function apiRequest<T = unknown>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    skipAuth?: boolean;
    silent?: boolean;
    fresh?: boolean;
  } = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const isMutation = method !== 'GET' && method !== 'HEAD';
  const silent = Boolean(options.silent);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (!options.skipAuth && memoryAuthToken) {
    headers.Authorization = `Bearer ${memoryAuthToken}`;
  }

  // After any edit/create/delete, force fresh Google Sheets reads for 20s so
  // multi-instance serverless caches never snap the UI back to stale values.
  if (!isMutation && (options.fresh || Date.now() - lastMutationAt < 20_000)) {
    headers['X-Fresh-Read'] = '1';
  }

  let countedAsPostMutationGet = false;
  if (!silent) {
    if (isMutation) {
      if (postMutationGraceTimer) {
        clearTimeout(postMutationGraceTimer);
        postMutationGraceTimer = null;
      }
      postMutationWindowActive = false;
      activeMutations += 1;
      emitActivity();
    } else {
      activeGets += 1;
      if (postMutationWindowActive || activeMutations > 0) {
        countedAsPostMutationGet = true;
        postMutationGets += 1;
        if (postMutationGraceTimer) {
          clearTimeout(postMutationGraceTimer);
          postMutationGraceTimer = null;
        }
        postMutationWindowActive = false;
      }
      emitActivity();
    }
  }

  try {
    const res = await fetch(path, {
      method,
      headers,
      cache: method === 'GET' ? 'no-store' : undefined,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });

    const text = await res.text();
    let data: unknown = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text || `Request failed (${res.status})` };
    }

    if (!res.ok) {
      if (res.status === 401 && !options.skipAuth && onUnauthorizedCallback) {
        onUnauthorizedCallback();
      }
      const errMsg = (data as { error?: string })?.error || `Request failed (${res.status})`;
      throw new Error(errMsg);
    }

    if (isMutation) {
      lastMutationAt = Date.now();
      mutationListeners.forEach((cb) => {
        try {
          cb();
        } catch {
          // ignore listener errors
        }
      });
    }

    return data as T;
  } finally {
    if (!silent) {
      if (isMutation) {
        activeMutations = Math.max(0, activeMutations - 1);
        if (activeMutations === 0) {
          // Hold overlay briefly so immediate post-save GET refreshes stay smoothly covered
          postMutationWindowActive = true;
          emitActivity();
          postMutationGraceTimer = setTimeout(() => {
            postMutationWindowActive = false;
            postMutationGraceTimer = null;
            emitActivity();
          }, 140);
        } else {
          emitActivity();
        }
      } else {
        activeGets = Math.max(0, activeGets - 1);
        if (countedAsPostMutationGet) {
          postMutationGets = Math.max(0, postMutationGets - 1);
        }
        emitActivity();
      }
    }
  }
}

export async function fetchAuthenticatedPdfBytes(
  path: string
): Promise<{ data: Uint8Array; blobUrl: string }> {
  const headers: Record<string, string> = {};
  if (memoryAuthToken) {
    headers.Authorization = `Bearer ${memoryAuthToken}`;
  }
  const res = await fetch(path, { headers });
  if (!res.ok) {
    const text = await res.text();
    let msg = `Unable to load file (${res.status})`;
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed.error) msg = parsed.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const arrayBuf = await res.arrayBuffer();
  const data = new Uint8Array(arrayBuf);
  const blobUrl = URL.createObjectURL(new Blob([data], { type: 'application/pdf' }));
  return { data, blobUrl };
}

export async function fetchAuthenticatedImageBlobUrl(
  path: string
): Promise<{ blobUrl: string; mimeType: string }> {
  const headers: Record<string, string> = {};
  if (memoryAuthToken) {
    headers.Authorization = `Bearer ${memoryAuthToken}`;
  }
  const res = await fetch(path, { headers });
  if (!res.ok) {
    const text = await res.text();
    let msg = `Unable to load image (${res.status})`;
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed.error) msg = parsed.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const mimeType = res.headers.get('content-type') || 'image/jpeg';
  const blob = await res.blob();
  const blobUrl = URL.createObjectURL(blob);
  return { blobUrl, mimeType };
}
