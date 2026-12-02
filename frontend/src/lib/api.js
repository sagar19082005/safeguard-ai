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

export async function api(path, { method = "GET", body, form, signal } = {}) {
  const headers = {};

  if (token.get()) {
    headers.Authorization = `Bearer ${token.get()}`;
  }

  if (body) {
    headers["Content-Type"] = "application/json";
  }

  const url = `${API_BASE}/api${path}`;

  let res;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: form ?? (body ? JSON.stringify(body) : undefined),
      signal,
    });
  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error("The API request timed out or was cancelled before a response was received.");
    }
    throw new Error(
      `Could not reach the API at ${API_BASE || window.location.origin}. The backend may be unavailable, the connection may have been interrupted, or CORS may have blocked the response.`
    );
  }

  // Handle expired sessions
  if (res.status === 401 && token.get()) {
    token.clear();
    window.location.assign("/login");
    return;
  }

  const contentType = (res.headers.get("content-type") || "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  const bodyText = await res.text();
  let data = {};
  if (bodyText.trim()) {
    if (contentType !== "application/json" && !contentType.endsWith("+json")) {
      throw new Error(
        `The API returned HTTP ${res.status} with ${contentType || "no content type"} instead of JSON. Check VITE_API_URL and the requested API endpoint.`
      );
    }
    try {
      data = JSON.parse(bodyText);
    } catch {
      throw new Error(`The API returned invalid JSON (HTTP ${res.status}). Please try again.`);
    }
  }

  if (!res.ok) {
    const detail = data.detail;
    const error = new Error(
      typeof detail === "string"
        ? detail
        : Array.isArray(detail)
          ? detail.map((e) => e.msg).join(". ")
          : `API request failed (HTTP ${res.status}).`
    );
    error.status = res.status;
    throw error;
  }

  return data;
}
