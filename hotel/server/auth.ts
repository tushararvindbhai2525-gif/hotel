import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { StaffPermissions, StaffRole } from '../src/shared/types';

// Ephemeral fallback if SESSION_SECRET is unset (never hardcoded, rotated per process if env absent)
const RUNTIME_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

export function hashQrToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function generateOpaqueToken(bytes = 24): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function signPayload(payload: object): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', RUNTIME_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySignedPayload<T>(token: string): T | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expected = crypto.createHmac('sha256', RUNTIME_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as T & {
      exp?: number;
    };
    if (typeof parsed.exp === 'number' && Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

// --- Staff Bearer Token ---

export interface StaffTokenPayload {
  typ: 'staff';
  uid: string;
  restaurantId: string;
  role: StaffRole;
  exp: number;
}

export function createStaffSessionToken(params: {
  uid: string;
  restaurantId: string;
  role: StaffRole;
  ttlHours?: number;
}): string {
  const ttlMs = (params.ttlHours ?? 12) * 3600 * 1000;
  return signPayload({
    typ: 'staff',
    uid: params.uid,
    restaurantId: params.restaurantId,
    role: params.role,
    exp: Date.now() + ttlMs,
  } satisfies StaffTokenPayload);
}

export function verifyStaffSessionToken(token: string): StaffTokenPayload | null {
  const payload = verifySignedPayload<StaffTokenPayload>(token);
  if (!payload || payload.typ !== 'staff') return null;
  return payload;
}

// --- Guest Table Cookie & Ordering Location Token ---

export interface GuestCookiePayload {
  typ: 'guest';
  guestDeviceId: string;
  restaurantId: string;
  tableId: string;
  qrVersion: number;
  exp: number;
}

export function createGuestSessionCookieValue(params: {
  guestDeviceId: string;
  restaurantId: string;
  tableId: string;
  qrVersion: number;
}): string {
  return signPayload({
    typ: 'guest',
    guestDeviceId: params.guestDeviceId,
    restaurantId: params.restaurantId,
    tableId: params.tableId,
    qrVersion: params.qrVersion,
    exp: Date.now() + 8 * 3600 * 1000, // 8 hours dine-in window
  } satisfies GuestCookiePayload);
}

export function verifyGuestSessionCookieValue(val: string): GuestCookiePayload | null {
  const payload = verifySignedPayload<GuestCookiePayload>(val);
  if (!payload || payload.typ !== 'guest') return null;
  return payload;
}

export interface LocationOrderingTokenPayload {
  typ: 'loc';
  guestDeviceId: string;
  restaurantId: string;
  tableId: string;
  method: 'GEOFENCE_GPS' | 'STAFF_OVERRIDE_CODE';
  exp: number;
}

export function createLocationOrderingToken(params: {
  guestDeviceId: string;
  restaurantId: string;
  tableId: string;
  method: 'GEOFENCE_GPS' | 'STAFF_OVERRIDE_CODE';
  validityMinutes: number;
}): string {
  return signPayload({
    typ: 'loc',
    guestDeviceId: params.guestDeviceId,
    restaurantId: params.restaurantId,
    tableId: params.tableId,
    method: params.method,
    exp: Date.now() + Math.max(1, params.validityMinutes) * 60 * 1000,
  } satisfies LocationOrderingTokenPayload);
}

export function verifyLocationOrderingToken(token: string): LocationOrderingTokenPayload | null {
  const payload = verifySignedPayload<LocationOrderingTokenPayload>(token);
  if (!payload || payload.typ !== 'loc') return null;
  return payload;
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const chunk of cookieHeader.split(';')) {
    const idx = chunk.indexOf('=');
    if (idx <= 0) continue;
    const key = chunk.slice(0, idx).trim();
    const val = chunk.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

export function setGuestCookie(res: Response, req: Request, name: string, value: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${8 * 3600}`,
  ];
  if (isHttps) {
    attrs.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.append('Set-Cookie', attrs.join('; '));
}

export function defaultPermissionsForRole(role: StaffRole): StaffPermissions {
  switch (role) {
    case StaffRole.OWNER:
      return {
        canRecordCash: true,
        canApplyDiscount: true,
        canVoidBill: true,
        canViewReports: true,
        canManageMenu: true,
        canManageTables: true,
        canRefund: true,
      };
    case StaffRole.MANAGER:
      return {
        canRecordCash: true,
        canApplyDiscount: true,
        canVoidBill: true,
        canViewReports: true,
        canManageMenu: true,
        canManageTables: true,
        canRefund: false,
      };
    case StaffRole.WAITER:
      return {
        canRecordCash: true,
        canApplyDiscount: false,
        canVoidBill: false,
        canViewReports: false,
        canManageMenu: false,
        canManageTables: false,
        canRefund: false,
      };
    case StaffRole.CASHIER:
      return {
        canRecordCash: true,
        canApplyDiscount: false,
        canVoidBill: false,
        canViewReports: true,
        canManageMenu: false,
        canManageTables: false,
        canRefund: false,
      };
    case StaffRole.KITCHEN:
      return {
        canRecordCash: false,
        canApplyDiscount: false,
        canVoidBill: false,
        canViewReports: false,
        canManageMenu: false,
        canManageTables: false,
        canRefund: false,
      };
  }
}

// --- Sliding-Window Rate Limiter ---

interface RateBucket {
  timestamps: number[];
}

const rateBuckets = new Map<string, RateBucket>();

export function rateLimit(params: { keyPrefix: string; windowMs: number; maxRequests: number }) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${params.keyPrefix}:${ip}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key) ?? { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((t) => now - t < params.windowMs);
    if (bucket.timestamps.length >= params.maxRequests) {
      res.status(429).json({
        error: 'Too many requests. Please wait a moment before trying again.',
      });
      return;
    }
    bucket.timestamps.push(now);
    rateBuckets.set(key, bucket);
    next();
  };
}
