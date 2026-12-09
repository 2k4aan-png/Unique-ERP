let memoryAuthToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;
const mutationListeners = new Set<() => void>();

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
  } = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (!options.skipAuth && memoryAuthToken) {
    headers.Authorization = `Bearer ${memoryAuthToken}`;
  }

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

  if (method !== 'GET' && method !== 'HEAD') {
    mutationListeners.forEach((cb) => {
      try {
        cb();
      } catch {
        // ignore listener errors
      }
    });
  }

  return data as T;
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

