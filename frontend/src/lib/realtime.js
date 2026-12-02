/**
 * Shared Server-Sent Events (SSE) client for real-time dashboard, alert, camera, and zone updates.
 */

import { useEffect, useRef } from "react";
import { token } from "./api";

const API_BASE = import.meta.env.VITE_API_URL || "";

const EVENT_TYPES = [
  "connected",
  "alert.created",
  "alert.updated",
  "camera.status",
  "zone.updated",
  "dashboard.updated",
];

class RealtimeClient {
  constructor() {
    this.source = null;
    this.listeners = new Set();
    this.activeToken = null;
    this.reconnectTimer = null;
  }

  subscribe(callback) {
    this.listeners.add(callback);
    this.ensureConnected();
    return () => {
      this.listeners.delete(callback);
      if (this.listeners.size === 0) {
        this.disconnect();
      }
    };
  }

  ensureConnected() {
    const jwt = token.get();
    if (!jwt) {
      this.disconnect();
      return;
    }
    if (this.source && this.activeToken === jwt && this.source.readyState !== EventSource.CLOSED) {
      return;
    }
    this.disconnect();
    this.activeToken = jwt;
    const url = `${API_BASE}/api/events/stream?token=${encodeURIComponent(jwt)}`;
    const es = new EventSource(url);
    this.source = es;

    es.onerror = () => {
      if (this.source === es && es.readyState === EventSource.CLOSED && this.listeners.size > 0) {
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          if (this.listeners.size > 0) this.ensureConnected();
        }, 3000);
      }
    };

    for (const type of EVENT_TYPES) {
      es.addEventListener(type, (evt) => {
        let parsed = null;
        try {
          parsed = evt.data ? JSON.parse(evt.data) : null;
        } catch {
          parsed = null;
        }
        const message = {
          type,
          payload: parsed?.payload ?? parsed ?? {},
          timestamp: parsed?.timestamp ?? null,
        };
        for (const cb of this.listeners) {
          try {
            cb(message);
          } catch {
            // Isolate listener errors
          }
        }
      });
    }
  }

  disconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.source) {
      this.source.close();
      this.source = null;
    }
    this.activeToken = null;
  }
}

export const realtimeClient = new RealtimeClient();

export function useRealtimeEvents(eventTypes, onEvent) {
  const handlerRef = useRef(onEvent);
  const typesKey = Array.isArray(eventTypes) ? eventTypes.join(",") : String(eventTypes || "");

  useEffect(() => {
    handlerRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    const allowed = new Set(typesKey.split(",").filter(Boolean));
    return realtimeClient.subscribe((event) => {
      if (allowed.size === 0 || allowed.has(event.type)) {
        handlerRef.current?.(event);
      }
    });
  }, [typesKey]);
}
