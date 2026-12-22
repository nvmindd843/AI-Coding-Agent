const TOKEN_KEY = 'aca.token';

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

export class ApiError extends Error {
  constructor(message, status, payload) {
    super(message);
    this.status = status;
    this.payload = payload;
  }
}

/** Thin fetch wrapper: attaches the bearer token and unwraps API errors. */
// keepSessionOn401: a credential check (e.g. "current password is wrong")
// legitimately answers 401 without the session being dead.
export async function api(path, { method = 'GET', body, signal, keepSessionOn401 = false } = {}) {
  const token = getToken();
  const res = await fetch(`/api${path}`, {
    method,
    signal,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const payload = await res.json().catch(() => ({}));

  if (!res.ok) {
    if (res.status === 401 && !keepSessionOn401) {
      setToken(null);
      // Let the auth provider notice and bounce to the sign-in screen.
      window.dispatchEvent(new CustomEvent('aca:unauthorized'));
    }
    const detail = payload.details?.map((d) => `${d.field}: ${d.message}`).join('; ');
    throw new ApiError(detail ? `${payload.error} ${detail}` : payload.error || res.statusText, res.status, payload);
  }

  return payload;
}

/** Download an authenticated CSV (or other file) the API serves, via a temporary link. */
export async function downloadFile(path, filename) {
  const token = getToken();
  const res = await fetch(`/api${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  if (!res.ok) {
    const payload = await res.json().catch(() => ({}));
    throw new ApiError(payload.error || res.statusText, res.status, payload);
  }
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
