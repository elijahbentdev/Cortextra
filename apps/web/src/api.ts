// Thin fetch wrapper; every panel mutation goes through the PRD-04 API (R-06.4:
// never a parallel code path).
async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let detail = res.statusText;
    try { detail = (await res.json()).error ?? detail; } catch { /* text body */ }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const api = {
  get: <T = any>(p: string) => request<T>("GET", p),
  post: <T = any>(p: string, b?: unknown) => request<T>("POST", p, b),
  put: <T = any>(p: string, b?: unknown) => request<T>("PUT", p, b),
  patch: <T = any>(p: string, b?: unknown) => request<T>("PATCH", p, b),
  delete: <T = any>(p: string) => request<T>("DELETE", p),
  bin: async (p: string): Promise<ArrayBuffer> => {
    const res = await fetch(p);
    if (!res.ok) throw new Error(res.statusText);
    return res.arrayBuffer();
  },
};
