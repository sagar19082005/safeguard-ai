/**
 * API client — handles fetch, auth headers, and error normalization.
 *
 * In development, Vite proxies /api to the backend.
 * In production, VITE_API_URL points to the deployed backend.
 */

const TOKEN_KEY = "sg_token";
const API_BASE = import.meta.env.VITE_API_URL || "";

// ── Token helpers ────────────────────────────────────────────

export const token = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

// ── Main API function ────────────────────────────────────────

export async function api(path, { method = "GET", body, form } = {}) {
  const headers = {};

  if (token.get()) {
    headers.Authorization = `Bearer ${token.get()}`;
  }

  if (body) {
    headers["Content-Type"] = "application/json";
  }

  const url = `${API_BASE}/api${path}`;

  const res = await fetch(url, {
    method,
    headers,
    body: form ?? (body ? JSON.stringify(body) : undefined),
  });

  // Handle expired sessions
  if (res.status === 401 && token.get()) {
    token.clear();
    window.location.assign("/login");
    return;
  }

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    const detail = data.detail;
    throw new Error(
      typeof detail === "string"
        ? detail
        : Array.isArray(detail)
          ? detail.map((e) => e.msg).join(". ")
          : "Request failed."
    );
  }

  return data;
}
