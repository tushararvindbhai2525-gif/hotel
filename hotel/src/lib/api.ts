import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { PublicStaffUser, Restaurant, StaffRole } from '../shared/types';

interface StaffAuthState {
  token: string | null;
  staff: PublicStaffUser | null;
  restaurant: Restaurant | null;
  loading: boolean;
}

interface StaffAuthContextValue extends StaffAuthState {
  setAuthSession: (token: string, staff: PublicStaffUser, restaurant?: Restaurant) => void;
  logout: () => void;
  refreshMe: () => Promise<void>;
  hasRole: (...roles: StaffRole[]) => boolean;
}

const StaffAuthContext = createContext<StaffAuthContextValue | null>(null);

// Keep staff bearer token strictly in JS memory (never localStorage/sessionStorage)
let inMemoryStaffToken: string | null = null;

export function getStaffToken(): string | null {
  return inMemoryStaffToken;
}

export function StaffAuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<StaffAuthState>({
    token: null,
    staff: null,
    restaurant: null,
    loading: false,
  });

  const refreshMe = useCallback(async () => {
    if (!inMemoryStaffToken) {
      setState({ token: null, staff: null, restaurant: null, loading: false });
      return;
    }
    setState((prev) => ({ ...prev, loading: true }));
    try {
      const data = await apiFetch<{ staff: PublicStaffUser; restaurant: Restaurant }>('/api/auth/me');
      setState({
        token: inMemoryStaffToken,
        staff: data.staff,
        restaurant: data.restaurant,
        loading: false,
      });
    } catch {
      inMemoryStaffToken = null;
      setState({ token: null, staff: null, restaurant: null, loading: false });
    }
  }, []);

  const setAuthSession = useCallback(
    (token: string, staff: PublicStaffUser, restaurant?: Restaurant) => {
      inMemoryStaffToken = token;
      setState((prev) => ({
        ...prev,
        token,
        staff,
        restaurant: restaurant ?? prev.restaurant,
      }));
      void refreshMe();
    },
    [refreshMe],
  );

  const logout = useCallback(() => {
    inMemoryStaffToken = null;
    setState({ token: null, staff: null, restaurant: null, loading: false });
  }, []);

  const hasRole = useCallback(
    (...roles: StaffRole[]) => {
      if (!state.staff) return false;
      return roles.includes(state.staff.role);
    },
    [state.staff],
  );

  return React.createElement(
    StaffAuthContext.Provider,
    {
      value: {
        ...state,
        setAuthSession,
        logout,
        refreshMe,
        hasRole,
      },
    },
    children,
  );
}

export function useStaffAuth(): StaffAuthContextValue {
  const ctx = useContext(StaffAuthContext);
  if (!ctx) throw new Error('useStaffAuth must be used inside StaffAuthProvider');
  return ctx;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: Record<string, unknown>;

  constructor(message: string, status: number, data?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.data = data;
    this.code = typeof data?.code === 'string' ? data.code : undefined;
  }
}

export async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body && typeof init.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryStaffToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryStaffToken}`);
  }

  const res = await fetch(url, {
    ...init,
    headers,
    credentials: 'include',
  });

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (!res.ok) {
      throw new ApiError(`Request failed with status ${res.status}`, res.status);
    }
    return (await res.text()) as unknown as T;
  }

  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    const msg =
      typeof json.error === 'string'
        ? json.error
        : `Request failed with status ${res.status}`;
    throw new ApiError(msg, res.status, json);
  }

  return json as T;
}

export interface RealtimeEventPayload {
  type: string;
  restaurantId: string;
  tableId?: string;
  sessionId?: string;
  payload: Record<string, unknown>;
  timestamp: string;
}

const SYNC_CHANNEL_NAME = 'qr_restaurant_auto_sync';

export function notifyAutoSync(source = 'CLIENT_ACTION'): void {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
  try {
    const channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
    channel.postMessage({ source, timestamp: new Date().toISOString() });
    channel.close();
  } catch {
    // ignore BroadcastChannel failures in restricted environments
  }
}

export function useAutoSyncInterval(params: {
  enabled: boolean;
  intervalMs?: number;
  onSync: () => void;
}): void {
  const onSyncRef = useRef(params.onSync);
  onSyncRef.current = params.onSync;
  const intervalMs = params.intervalMs ?? 5000;

  useEffect(() => {
    if (!params.enabled) return;

    const triggerSync = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      onSyncRef.current();
    };

    const timer = setInterval(triggerSync, intervalMs);
    const handleVisibility = () => {
      if (!document.hidden) onSyncRef.current();
    };
    const handleFocus = () => onSyncRef.current();

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
        channel.onmessage = () => onSyncRef.current();
      } catch {
        channel = null;
      }
    }

    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
      channel?.close();
    };
  }, [params.enabled, intervalMs]);
}

export function useRealtimeStream(params: {
  enabled: boolean;
  scope: 'staff' | 'customer';
  intervalMs?: number;
  onEvent: (ev: RealtimeEventPayload) => void;
}): { connected: boolean } {
  const [connected, setConnected] = useState(false);
  const onEventRef = useRef(params.onEvent);
  onEventRef.current = params.onEvent;
  const intervalMs = params.intervalMs ?? 5000;

  useEffect(() => {
    if (!params.enabled) {
      setConnected(false);
      return;
    }

    const token = params.scope === 'staff' ? inMemoryStaffToken : null;
    if (params.scope === 'staff' && !token) {
      setConnected(false);
      return;
    }

    const emitAutoSync = (source: string) => {
      onEventRef.current({
        type: 'AUTO_SYNC',
        restaurantId: '',
        payload: { source },
        timestamp: new Date().toISOString(),
      });
    };

    const qs = new URLSearchParams({ scope: params.scope });
    if (token) qs.set('token', token);
    const source = new EventSource(`/api/realtime/stream?${qs.toString()}`, {
      withCredentials: true,
    });

    source.addEventListener('connected', () => setConnected(true));
    source.addEventListener('message', (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as RealtimeEventPayload;
        onEventRef.current(parsed);
      } catch {
        // ignore malformed event
      }
    });
    source.onerror = () => {
      setConnected(false);
    };

    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      emitAutoSync('interval');
    }, intervalMs);

    const handleVisibility = () => {
      if (!document.hidden) emitAutoSync('visibility');
    };
    const handleFocus = () => emitAutoSync('focus');

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
        channel.onmessage = () => emitAutoSync('broadcast');
      } catch {
        channel = null;
      }
    }

    return () => {
      source.close();
      setConnected(false);
      clearInterval(timer);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
      channel?.close();
    };
  }, [params.enabled, params.scope, intervalMs]);

  return { connected };
}
