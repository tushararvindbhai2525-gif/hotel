import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import {
  calculateBillTotals,
  canDeleteTable,
  canTransitionOrder,
} from '../../src/shared/billing';
import {
  BillRecord,
  BillRequestStatus,
  BillStatus,
  CustomerSavedBill,
  FoodType,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  PublicStaffUser,
  ReportSummary,
  StaffOverrideCode,
  StaffRole,
  StaffUser,
  TableSessionStatus,
  StaffAssistanceStatus,
} from '../../src/shared/types';
import {
  createStaffSessionToken,
  defaultPermissionsForRole,
  generateOpaqueToken,
  hashPassword,
  hashQrToken,
  rateLimit,
  verifyPassword,
  verifyStaffSessionToken,
} from '../auth';
import { generateDirectUpiQr, isValidUpiVpa } from '../directUpi';
import { broadcastRealtimeEvent } from '../realtime';
import { type DatabaseState, dbRepo } from '../repository';

function archiveBillToCustomers(db: DatabaseState, bill: BillRecord): void {
  const session = db.tableSessions.find((s) => s.id === bill.tableSessionId);
  const customerIdSet = new Set<string>(session?.customerIds ?? []);
  for (const ord of db.orders) {
    if (ord.tableSessionId === bill.tableSessionId && ord.customerId) {
      customerIdSet.add(ord.customerId);
    }
  }
  if (customerIdSet.size === 0) return;

  const itemsSummary = bill.lineItems
    .map((li) => `${li.quantity}x ${li.name}`)
    .join(', ');

  const savedEntry: CustomerSavedBill = {
    billId: bill.id,
    billNumber: bill.billNumber,
    tableNumber: bill.tableNumberSnapshot,
    grandTotalPaise: bill.grandTotalPaise,
    paidPaise: bill.paidPaise,
    status: bill.status,
    issuedAt: bill.issuedAt,
    paidAt: bill.paidAt,
    itemsSummary,
  };

  const now = new Date().toISOString();
  for (const cid of customerIdSet) {
    const cust = db.customers.find((c) => c.id === cid && c.restaurantId === bill.restaurantId);
    if (!cust) continue;
    if (!Array.isArray(cust.savedBills)) cust.savedBills = [];
    const idx = cust.savedBills.findIndex((sb) => sb.billId === bill.id);
    if (idx >= 0) {
      cust.savedBills[idx] = savedEntry;
    } else {
      cust.savedBills.unshift(savedEntry);
    }
    cust.updatedAt = now;
  }
}

function deleteClosedTableAndCustomerOrders(
  db: DatabaseState,
  session: { id: string; restaurantId: string; tableId: string; customerIds: string[] },
): number {
  const sessionOrders = db.orders.filter(
    (o) => o.restaurantId === session.restaurantId && o.tableSessionId === session.id,
  );
  const targetCustomerIds = new Set<string>(session.customerIds);
  const targetPhones = new Set<string>();

  for (const ord of sessionOrders) {
    if (ord.customerId) targetCustomerIds.add(ord.customerId);
    if (ord.customerPhoneSnapshot) targetPhones.add(ord.customerPhoneSnapshot);
  }

  const sessionStatusById = new Map<string, TableSessionStatus>();
  for (const s of db.tableSessions) {
    if (s.restaurantId === session.restaurantId) {
      sessionStatusById.set(s.id, s.status);
    }
  }

  const isClosedOrSettledSession = (tableSessionId: string): boolean => {
    if (tableSessionId === session.id) return true;
    const status = sessionStatusById.get(tableSessionId);
    if (!status) return true;
    return (
      status === TableSessionStatus.CLOSED ||
      status === TableSessionStatus.VOIDED ||
      status === TableSessionStatus.PAID_AWAITING_CLOSE
    );
  };

  for (const ord of db.orders) {
    if (
      ord.restaurantId === session.restaurantId &&
      ord.tableId === session.tableId &&
      isClosedOrSettledSession(ord.tableSessionId)
    ) {
      if (ord.customerId) targetCustomerIds.add(ord.customerId);
      if (ord.customerPhoneSnapshot) targetPhones.add(ord.customerPhoneSnapshot);
    }
  }

  for (const cid of targetCustomerIds) {
    const cust = db.customers.find(
      (c) => c.id === cid && c.restaurantId === session.restaurantId,
    );
    if (cust?.normalizedPhone) {
      targetPhones.add(cust.normalizedPhone);
    }
  }

  for (const bill of db.bills) {
    if (
      bill.restaurantId === session.restaurantId &&
      (bill.tableSessionId === session.id ||
        (bill.tableId === session.tableId && isClosedOrSettledSession(bill.tableSessionId)))
    ) {
      archiveBillToCustomers(db, bill);
    }
  }

  const beforeCount = db.orders.length;
  db.orders = db.orders.filter((o) => {
    if (o.restaurantId !== session.restaurantId) return true;
    if (o.tableSessionId === session.id) return false;
    if (o.tableId === session.tableId && isClosedOrSettledSession(o.tableSessionId)) return false;

    const matchesCustomer =
      (Boolean(o.customerId) && targetCustomerIds.has(o.customerId!)) ||
      (Boolean(o.customerPhoneSnapshot) && targetPhones.has(o.customerPhoneSnapshot));
    if (matchesCustomer && isClosedOrSettledSession(o.tableSessionId)) {
      return false;
    }
    return true;
  });

  return beforeCount - db.orders.length;
}

function normalizePublicOrigin(raw?: string): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return trimmed.replace('://ais-dev-', '://ais-pre-');
}

function resolvePublicQrOrigin(req: Request, savedBaseUrl?: string): string {
  if (savedBaseUrl && /^https?:\/\//i.test(savedBaseUrl.trim())) {
    return savedBaseUrl.trim().replace(/\/+$/, '');
  }
  const envPublic = process.env.SHARED_APP_URL || process.env.PUBLIC_APP_URL || '';
  if (envPublic && /^https?:\/\//i.test(envPublic.trim())) {
    return normalizePublicOrigin(envPublic);
  }
  const reqHost = req.get('x-forwarded-host') || req.get('host');
  const reqProto = (req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
  const reqOrigin = reqHost ? `${reqProto}://${reqHost}` : '';
  const candidate = reqOrigin || process.env.APP_URL || 'http://localhost:3000';
  return normalizePublicOrigin(candidate);
}

interface AuthenticatedRequest extends Request {
  staff?: StaffUser;
}

function toPublicStaff(user: StaffUser): PublicStaffUser {
  const { passwordHash: _ignored, ...rest } = user;
  return rest;
}

function requireStaffAuth(allowedRoles?: StaffRole[]) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    const token =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : typeof req.query.token === 'string'
          ? req.query.token
          : '';

    if (!token) {
      res.status(401).json({ error: 'Staff authentication required.' });
      return;
    }

    const payload = verifyStaffSessionToken(token);
    if (!payload) {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
      return;
    }

    const staff = await dbRepo.read((db) =>
      db.staff.find(
        (s) => s.id === payload.uid && s.restaurantId === payload.restaurantId && s.active,
      ),
    );
    if (!staff) {
      res.status(401).json({ error: 'Staff account is inactive or no longer exists.' });
      return;
    }

    if (allowedRoles && !allowedRoles.includes(staff.role)) {
      res.status(403).json({ error: 'You do not have permission to perform this action.' });
      return;
    }

    req.staff = staff;
    next();
  };
}

export function createStaffAdminRouter(): Router {
  const router = Router();

  // --- Bootstrap & Auth ---

  router.get('/auth/bootstrap-status', async (_req: Request, res: Response) => {
    const status = await dbRepo.read((db) => {
      const ownerExists = db.staff.some((s) => s.role === StaffRole.OWNER && s.active);
      const restaurant = db.restaurants[0];
      const requiresOwnerSignup = restaurant ? !restaurant.ownerSignupCompleted : !ownerExists;
      return {
        ownerExists,
        requiresOwnerSignup,
        envConfigured: Boolean(
          process.env.ADMIN_BOOTSTRAP_EMAIL && process.env.ADMIN_BOOTSTRAP_PASSWORD,
        ),
        restaurant: restaurant
          ? {
              name: restaurant.name,
              email: restaurant.email,
              phone: restaurant.phone,
              tagline: restaurant.tagline,
              address: restaurant.address,
              gstin: restaurant.gstin || '',
              directUpiVpa: restaurant.settings.directUpiVpa || '',
            }
          : null,
      };
    });
    res.json(status);
  });

  router.post('/auth/demo-login', async (_req: Request, res: Response) => {
    const result = await dbRepo.transaction((db) => {
      const restaurant = db.restaurants[0];
      if (!restaurant) return { status: 500, body: { error: 'Restaurant missing' } };
      let owner = db.staff.find((s) => s.role === StaffRole.OWNER && s.active);
      if (!owner) {
        const now = new Date().toISOString();
        owner = {
          id: `staff_demo_owner`,
          restaurantId: restaurant.id,
          displayName: 'Demo Owner',
          email: 'owner@saffronember.in',
          role: StaffRole.OWNER,
          permissions: defaultPermissionsForRole(StaffRole.OWNER),
          active: true,
          passwordHash: hashPassword('Password!123'),
          createdAt: now,
          updatedAt: now,
        };
        db.staff.push(owner);
      }
      const token = createStaffSessionToken({
        uid: owner.id,
        restaurantId: restaurant.id,
        role: owner.role,
      });
      return {
        status: 200,
        body: {
          token,
          staff: toPublicStaff(owner),
          restaurant,
          restaurantName: restaurant.name,
          restaurantSlug: restaurant.slug,
        },
      };
    });
    res.status(result.status).json(result.body);
  });

  const ownerSignupSchema = z.object({
    restaurantName: z.string().trim().min(2, 'Restaurant name is required.').max(100),
    ownerName: z.string().trim().min(2, 'Owner name is required.').max(80),
    email: z.string().trim().email('Enter a valid email address.'),
    phone: z.string().trim().min(7, 'Enter a valid phone number.').max(20),
    password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
    confirmPassword: z.string().min(8, 'Confirm password is required.').max(128),
    tagline: z.string().trim().max(140).optional(),
    address: z.string().trim().max(240).optional(),
    gstin: z.string().trim().max(20).optional(),
    directUpiVpa: z.string().trim().max(100).optional(),
  });

  router.post(
    '/auth/owner-signup',
    rateLimit({ keyPrefix: 'owner_signup', windowMs: 60_000, maxRequests: 15 }),
    async (req: Request, res: Response) => {
      const parsed = ownerSignupSchema.safeParse(req.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0]?.message || 'Please complete all required fields.';
        res.status(400).json({ error: firstIssue });
        return;
      }

      if (parsed.data.password !== parsed.data.confirmPassword) {
        res.status(400).json({ error: 'Password and confirm password do not match.' });
        return;
      }

      const cleanVpa = (parsed.data.directUpiVpa || '').trim();
      if (cleanVpa && !isValidUpiVpa(cleanVpa)) {
        res.status(400).json({ error: 'Enter a valid Direct UPI ID (e.g. restaurant@okicici).' });
        return;
      }

      const result = await dbRepo.transaction((db) => {
        const restaurant = db.restaurants[0];
        if (!restaurant) {
          return { status: 500, body: { error: 'Restaurant record missing.' } };
        }
        if (restaurant.ownerSignupCompleted) {
          return {
            status: 403,
            body: { error: 'Owner account is already registered. Please sign in.' },
          };
        }

        const emailLower = parsed.data.email.toLowerCase();
        const existingPrimaryOwner = db.staff.find(
          (s) => s.restaurantId === restaurant.id && s.role === StaffRole.OWNER,
        );
        const emailTakenByOther = db.staff.some(
          (s) => s.email === emailLower && s.id !== existingPrimaryOwner?.id,
        );
        if (emailTakenByOther) {
          return { status: 409, body: { error: 'This email is already used by another staff account.' } };
        }

        const now = new Date().toISOString();
        restaurant.name = parsed.data.restaurantName;
        restaurant.email = emailLower;
        restaurant.phone = parsed.data.phone;
        if (parsed.data.tagline) restaurant.tagline = parsed.data.tagline;
        if (parsed.data.address) restaurant.address = parsed.data.address;
        if (parsed.data.gstin !== undefined) {
          restaurant.gstin = parsed.data.gstin || undefined;
        }
        if (cleanVpa) {
          restaurant.settings.directUpiVpa = cleanVpa;
        }
        restaurant.ownerSignupCompleted = true;
        restaurant.updatedAt = now;

        let owner: StaffUser;
        if (existingPrimaryOwner) {
          existingPrimaryOwner.displayName = parsed.data.ownerName;
          existingPrimaryOwner.email = emailLower;
          existingPrimaryOwner.phone = parsed.data.phone;
          existingPrimaryOwner.active = true;
          existingPrimaryOwner.passwordHash = hashPassword(parsed.data.password);
          existingPrimaryOwner.updatedAt = now;
          owner = existingPrimaryOwner;
        } else {
          owner = {
            id: `staff_${crypto.randomBytes(6).toString('hex')}`,
            restaurantId: restaurant.id,
            displayName: parsed.data.ownerName,
            email: emailLower,
            phone: parsed.data.phone,
            role: StaffRole.OWNER,
            permissions: defaultPermissionsForRole(StaffRole.OWNER),
            active: true,
            passwordHash: hashPassword(parsed.data.password),
            createdAt: now,
            updatedAt: now,
          };
          db.staff.push(owner);
        }

        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: restaurant.id,
          actorUid: owner.id,
          actorName: owner.displayName,
          actorRole: StaffRole.OWNER,
          action: 'OWNER_SIGNUP_COMPLETED',
          entityType: 'RESTAURANT',
          entityId: restaurant.id,
          afterSummary: `${restaurant.name} registered by owner ${owner.displayName} (${owner.email})`,
          createdAt: now,
        });

        const token = createStaffSessionToken({
          uid: owner.id,
          restaurantId: restaurant.id,
          role: owner.role,
        });

        return {
          status: 201,
          body: {
            token,
            staff: toPublicStaff(owner),
            restaurant,
            restaurantName: restaurant.name,
            restaurantSlug: restaurant.slug,
          },
        };
      });

      res.status(result.status).json(result.body);
    },
  );

  const bootstrapOwnerSchema = z.object({
    displayName: z.string().trim().min(2).max(80),
    email: z.string().trim().email(),
    password: z.string().min(8).max(128),
    createSampleStaffTeam: z.boolean().optional(),
  });

  router.post(
    '/auth/bootstrap-owner',
    rateLimit({ keyPrefix: 'bootstrap_owner', windowMs: 60_000, maxRequests: 10 }),
    async (req: Request, res: Response) => {
      const parsed = bootstrapOwnerSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Provide a valid name, email, and password (min 8 chars).' });
        return;
      }

      const result = await dbRepo.transaction((db) => {
        const ownerExists = db.staff.some((s) => s.role === StaffRole.OWNER);
        if (ownerExists) {
          return {
            status: 403,
            body: { error: 'Owner account has already been claimed. Please sign in.' },
          };
        }
        const restaurant = db.restaurants[0];
        if (!restaurant) {
          return { status: 500, body: { error: 'Restaurant record missing.' } };
        }
        const now = new Date().toISOString();
        const owner: StaffUser = {
          id: `staff_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: restaurant.id,
          displayName: parsed.data.displayName,
          email: parsed.data.email.toLowerCase(),
          role: StaffRole.OWNER,
          permissions: defaultPermissionsForRole(StaffRole.OWNER),
          active: true,
          passwordHash: hashPassword(parsed.data.password),
          createdAt: now,
          updatedAt: now,
        };
        db.staff.push(owner);
        restaurant.ownerSignupCompleted = true;
        restaurant.updatedAt = now;
        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: restaurant.id,
          actorUid: owner.id,
          actorName: owner.displayName,
          actorRole: StaffRole.OWNER,
          action: 'OWNER_ACCOUNT_CLAIMED',
          entityType: 'STAFF',
          entityId: owner.id,
          afterSummary: `Owner account claimed by ${owner.email}`,
          createdAt: now,
        });

        const token = createStaffSessionToken({
          uid: owner.id,
          restaurantId: restaurant.id,
          role: owner.role,
        });

        return {
          status: 201,
          body: {
            token,
            staff: toPublicStaff(owner),
            restaurant,
            restaurantName: restaurant.name,
            restaurantSlug: restaurant.slug,
          },
        };
      });

      res.status(result.status).json(result.body);
    },
  );

  const loginSchema = z.object({
    email: z.string().trim().email(),
    password: z.string().min(1).max(128),
  });

  router.post(
    '/auth/login',
    rateLimit({ keyPrefix: 'staff_login', windowMs: 60_000, maxRequests: 20 }),
    async (req: Request, res: Response) => {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid email and password are required.' });
        return;
      }

      const email = parsed.data.email.toLowerCase();
      const found = await dbRepo.read((db) => {
        const user = db.staff.find((s) => s.email === email && s.active);
        if (!user) return null;
        if (!verifyPassword(parsed.data.password, user.passwordHash)) return null;
        const restaurant = db.restaurants.find((r) => r.id === user.restaurantId);
        return { user, restaurant };
      });

      if (!found) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const token = createStaffSessionToken({
        uid: found.user.id,
        restaurantId: found.user.restaurantId,
        role: found.user.role,
      });

      res.json({
        token,
        staff: toPublicStaff(found.user),
        restaurantName: found.restaurant?.name ?? 'Restaurant',
        restaurantSlug: found.restaurant?.slug ?? '',
      });
    },
  );

  router.get('/auth/me', requireStaffAuth(), async (req: AuthenticatedRequest, res: Response) => {
    const staff = req.staff!;
    const restaurant = await dbRepo.read((db) =>
      db.restaurants.find((r) => r.id === staff.restaurantId),
    );
    res.json({
      staff: toPublicStaff(staff),
      restaurant,
    });
  });

  // --- Staff Operational Endpoints (Waiter / Kitchen / Cashier / Manager / Owner) ---

  router.get('/staff/orders', requireStaffAuth(), async (req: AuthenticatedRequest, res: Response) => {
    const staff = req.staff!;
    const orders = await dbRepo.read((db) => {
      const list = db.orders
        .filter((o) => o.restaurantId === staff.restaurantId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      // Privacy boundary: Kitchen role must NOT receive customer phone numbers
      if (staff.role === StaffRole.KITCHEN) {
        return list.map(({ customerPhoneSnapshot: _phone, ...rest }) => ({
          ...rest,
          customerPhoneSnapshot: '',
        }));
      }
      return list;
    });
    res.json({ orders });
  });

  // Delete all orders & active sessions (Owner / Manager capability)
  router.post(
    '/staff/orders/clear-all',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const outcome = await dbRepo.transaction((db) => {
        const deletedCount = db.orders.filter((o) => o.restaurantId === staff.restaurantId).length;
        for (const b of db.bills) {
          if (b.restaurantId === staff.restaurantId) {
            archiveBillToCustomers(db, b);
          }
        }
        db.orders = db.orders.filter((o) => o.restaurantId !== staff.restaurantId);
        db.tableSessions = db.tableSessions.filter((s) => s.restaurantId !== staff.restaurantId);
        db.billRequests = (db.billRequests || []).filter((br) => br.restaurantId !== staff.restaurantId);
        db.staffAssistanceRequests = (db.staffAssistanceRequests || []).filter((ar) => ar.restaurantId !== staff.restaurantId);
        db.bills = db.bills.filter((b) => b.restaurantId !== staff.restaurantId);
        db.payments = db.payments.filter((p) => {
          const restBill = db.bills.find((b) => b.id === p.billId);
          return Boolean(restBill && restBill.restaurantId !== staff.restaurantId);
        });
        for (const t of db.tables) {
          if (t.restaurantId === staff.restaurantId) {
            t.currentSessionId = null;
          }
        }
        return { deletedCount };
      });

      broadcastRealtimeEvent({
        type: 'AUTO_SYNC',
        restaurantId: staff.restaurantId,
        payload: { deletedCount: outcome.deletedCount },
        timestamp: new Date().toISOString(),
      });

      res.json({
        success: true,
        message: `Successfully deleted all ${outcome.deletedCount} orders and reset table floor.`,
      });
    },
  );

  const updateOrderStatusSchema = z.object({
    status: z.nativeEnum(OrderStatus),
    reason: z.string().trim().max(300).optional(),
  });

  router.patch(
    '/staff/orders/:orderId/status',
    requireStaffAuth(),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const parsed = updateOrderStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid order status payload.' });
        return;
      }

      const orderId = String(req.params.orderId);
      const outcome = await dbRepo.transaction((db) => {
        const order = db.orders.find(
          (o) => o.id === orderId && o.restaurantId === staff.restaurantId,
        );
        if (!order) return { status: 404, body: { error: 'Order not found.' } };

        const check = canTransitionOrder(order.status, parsed.data.status, staff.role);
        if (!check.allowed) {
          return { status: 403, body: { error: check.reason } };
        }

        if (
          (parsed.data.status === OrderStatus.CANCELLED ||
            parsed.data.status === OrderStatus.VOIDED) &&
          (!parsed.data.reason || parsed.data.reason.length < 3)
        ) {
          return {
            status: 400,
            body: { error: 'A clear reason is required to cancel or void an order.' },
          };
        }

        const prevStatus = order.status;
        const now = new Date().toISOString();
        order.status = parsed.data.status;
        if (parsed.data.reason) order.cancelReason = parsed.data.reason;
        order.updatedAt = now;

        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: staff.restaurantId,
          actorUid: staff.id,
          actorName: staff.displayName,
          actorRole: staff.role,
          action: 'ORDER_STATUS_CHANGED',
          entityType: 'ORDER',
          entityId: order.id,
          beforeSummary: `${order.orderNumber}: ${prevStatus}`,
          afterSummary: `${order.orderNumber}: ${order.status}`,
          reason: parsed.data.reason,
          createdAt: now,
        });

        return {
          status: 200,
          body: { order },
        };
      });

      if (outcome.status === 200 && 'order' in outcome.body && outcome.body.order) {
        const order = outcome.body.order;
        broadcastRealtimeEvent({
          type: 'ORDER_UPDATED',
          restaurantId: staff.restaurantId,
          tableId: order.tableId,
          sessionId: order.tableSessionId,
          payload: { orderId, status: order.status },
          timestamp: new Date().toISOString(),
        });
      }

      res.status(outcome.status).json(outcome.body);
    },
  );

  // Tables & Active Sessions for Staff
  router.get(
    '/staff/tables-overview',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER, StaffRole.WAITER, StaffRole.CASHIER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const data = await dbRepo.read((db) => {
        const tables = db.tables.filter((t) => t.restaurantId === staff.restaurantId);
        const sessions = db.tableSessions.filter(
          (s) =>
            s.restaurantId === staff.restaurantId &&
            s.status !== TableSessionStatus.CLOSED &&
            s.status !== TableSessionStatus.VOIDED,
        );
        const billRequests = db.billRequests
          .filter(
            (br) =>
              br.restaurantId === staff.restaurantId &&
              br.status !== BillRequestStatus.CANCELLED &&
              br.status !== BillRequestStatus.COMPLETED,
          )
          .sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));

        const staffAssistanceRequests = (db.staffAssistanceRequests || [])
          .filter(
            (ar) =>
              ar.restaurantId === staff.restaurantId &&
              ar.status !== StaffAssistanceStatus.RESOLVED,
          )
          .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));

        const bills = db.bills
          .filter(
            (b) =>
              b.restaurantId === staff.restaurantId &&
              b.status !== BillStatus.VOID &&
              b.status !== BillStatus.CANCELLED,
          )
          .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));

        const payments = db.payments.filter((p) => p.restaurantId === staff.restaurantId);
        const orders = db.orders.filter((o) => o.restaurantId === staff.restaurantId);
        const restaurant = db.restaurants.find((r) => r.id === staff.restaurantId);
        const publicQrOrigin = resolvePublicQrOrigin(req, restaurant?.settings.publicQrBaseUrl);

        return { tables, sessions, billRequests, staffAssistanceRequests, bills, payments, orders, restaurant, publicQrOrigin };
      });
      res.json(data);
    },
  );

  // Acknowledge staff assistance / waiter call
  router.post(
    '/staff/waiter-calls/:id/acknowledge',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER, StaffRole.WAITER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const callId = String(req.params.id);
      const outcome = await dbRepo.transaction((db) => {
        const ar = (db.staffAssistanceRequests || []).find(
          (reqRec) => reqRec.id === callId && reqRec.restaurantId === staff.restaurantId,
        );
        if (!ar) return { status: 404, body: { error: 'Waiter call request not found.' } };
        const now = new Date().toISOString();
        ar.status = StaffAssistanceStatus.ACKNOWLEDGED;
        ar.acknowledgedAt = now;
        ar.assignedWaiterUid = staff.id;
        ar.assignedWaiterName = staff.displayName;
        ar.updatedAt = now;
        return { status: 200, body: { success: true, assistanceRequest: ar } };
      });
      res.status(outcome.status).json(outcome.body);
    },
  );

  // Resolve staff assistance / waiter call
  router.post(
    '/staff/waiter-calls/:id/resolve',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER, StaffRole.WAITER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const callId = String(req.params.id);
      const outcome = await dbRepo.transaction((db) => {
        const ar = (db.staffAssistanceRequests || []).find(
          (reqRec) => reqRec.id === callId && reqRec.restaurantId === staff.restaurantId,
        );
        if (!ar) return { status: 404, body: { error: 'Waiter call request not found.' } };
        const now = new Date().toISOString();
        ar.status = StaffAssistanceStatus.RESOLVED;
        ar.resolvedAt = now;
        ar.updatedAt = now;
        return { status: 200, body: { success: true, assistanceRequest: ar } };
      });
      res.status(outcome.status).json(outcome.body);
    },
  );

  // Generate 1-time staff approval code for GPS fallback
  router.post(
    '/staff/tables/:tableId/location-override',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER, StaffRole.WAITER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const tableId = String(req.params.tableId);
      const outcome = await dbRepo.transaction((db) => {
        const table = db.tables.find(
          (t) => t.id === tableId && t.restaurantId === staff.restaurantId && t.active,
        );
        if (!table) return { status: 404, body: { error: 'Active table not found.' } };

        const now = new Date();
        const expiresAt = new Date(now.getTime() + 5 * 60_000).toISOString();
        const code = crypto.randomBytes(3).toString('hex').toUpperCase();
        const record: StaffOverrideCode = {
          id: `ovc_${crypto.randomBytes(5).toString('hex')}`,
          restaurantId: staff.restaurantId,
          tableId: table.id,
          tableNumberSnapshot: table.tableNumber,
          code,
          issuedByUid: staff.id,
          issuedByName: staff.displayName,
          used: false,
          expiresAt,
          createdAt: now.toISOString(),
        };
        db.staffOverrideCodes.push(record);
        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: staff.restaurantId,
          actorUid: staff.id,
          actorName: staff.displayName,
          actorRole: staff.role,
          action: 'STAFF_LOCATION_OVERRIDE_ISSUED',
          entityType: 'TABLE',
          entityId: table.id,
          afterSummary: `Issued 5-min single-use GPS fallback code for ${table.tableNumber}`,
          createdAt: now.toISOString(),
        });
        return { status: 201, body: { overrideCode: record } };
      });
      res.status(outcome.status).json(outcome.body);
    },
  );

  // Accept / Assign Bill Request
  router.post(
    '/staff/bill-requests/:requestId/accept',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER, StaffRole.WAITER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const requestId = String(req.params.requestId);
      const targetUid =
        typeof req.body?.waiterUid === 'string' &&
        (staff.role === StaffRole.OWNER || staff.role === StaffRole.MANAGER)
          ? req.body.waiterUid
          : staff.id;

      const outcome = await dbRepo.transaction((db) => {
        const br = db.billRequests.find(
          (r) => r.id === requestId && r.restaurantId === staff.restaurantId,
        );
        if (!br) return { status: 404, body: { error: 'Bill request not found.' } };
        if (
          br.status === BillRequestStatus.CANCELLED ||
          br.status === BillRequestStatus.COMPLETED ||
          br.status === BillRequestStatus.BILL_ISSUED
        ) {
          return { status: 409, body: { error: `Bill request is already ${br.status}.` } };
        }

        const assignee = db.staff.find(
          (s) => s.id === targetUid && s.restaurantId === staff.restaurantId && s.active,
        );
        if (!assignee) return { status: 404, body: { error: 'Assigned waiter not found.' } };

        const now = new Date().toISOString();
        br.status = BillRequestStatus.ACCEPTED;
        br.acceptedAt = br.acceptedAt || now;
        br.assignedWaiterUid = assignee.id;
        br.assignedWaiterName = assignee.displayName;
        br.updatedAt = now;

        const session = db.tableSessions.find((s) => s.id === br.tableSessionId);
        if (session && session.status !== TableSessionStatus.BILL_ISSUED) {
          session.status = TableSessionStatus.BILL_ASSIGNED;
          session.assignedWaiterUid = assignee.id;
          session.assignedWaiterName = assignee.displayName;
          session.updatedAt = now;
        }

        return { status: 200, body: { billRequest: br, session } };
      });

      if (outcome.status === 200 && 'billRequest' in outcome.body && outcome.body.billRequest) {
        const br = outcome.body.billRequest;
        broadcastRealtimeEvent({
          type: 'BILL_REQUEST_UPDATED',
          restaurantId: staff.restaurantId,
          tableId: br.tableId,
          sessionId: br.tableSessionId,
          payload: { requestId, status: br.status },
          timestamp: new Date().toISOString(),
        });
      }

      res.status(outcome.status).json(outcome.body);
    },
  );

  // Generate Final Combined Bill Snapshot (atomic concurrency guard against duplicate bills)
  const generateBillSchema = z.object({
    discountPaise: z.number().int().min(0).max(10_000_000).default(0),
    discountReason: z.string().trim().max(200).optional(),
    idempotencyKey: z.string().min(6).max(128).optional(),
  });

  router.post(
    '/staff/sessions/:sessionId/generate-bill',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER, StaffRole.WAITER, StaffRole.CASHIER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const parsed = generateBillSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid bill generation parameters.' });
        return;
      }

      if (parsed.data.discountPaise > 0 && !staff.permissions.canApplyDiscount) {
        res.status(403).json({ error: 'Your role does not have permission to apply discounts.' });
        return;
      }

      const sessionId = String(req.params.sessionId);
      const outcome = await dbRepo.transaction((db) => {
        const restaurant = db.restaurants.find((r) => r.id === staff.restaurantId);
        const session = db.tableSessions.find(
          (s) => s.id === sessionId && s.restaurantId === staff.restaurantId,
        );
        if (!restaurant || !session) {
          return { status: 404, body: { error: 'Table session not found.' } };
        }
        if (
          session.status === TableSessionStatus.CLOSED ||
          session.status === TableSessionStatus.VOIDED
        ) {
          return { status: 409, body: { error: 'Cannot generate bill for a closed or voided session.' } };
        }

        // Concurrency guard: if an active non-void bill already exists for this session, return/reject cleanly
        if (session.currentBillId) {
          const existingBill = db.bills.find(
            (b) =>
              b.id === session.currentBillId &&
              b.status !== BillStatus.VOID &&
              b.status !== BillStatus.CANCELLED,
          );
          if (existingBill) {
            return {
              status: 409,
              body: {
                error: `Bill ${existingBill.billNumber} is already issued for this session. Void it first if modifications are needed.`,
                bill: existingBill,
              },
            };
          }
        }

        const sessionOrders = db.orders.filter(
          (o) =>
            o.tableSessionId === session.id &&
            o.status !== OrderStatus.CANCELLED &&
            o.status !== OrderStatus.VOIDED,
        );
        if (sessionOrders.length === 0) {
          return { status: 400, body: { error: 'No billable orders exist in this session.' } };
        }

        const calc = calculateBillTotals({
          orders: sessionOrders,
          taxRules: restaurant.settings.taxRules,
          serviceCharge: restaurant.settings.serviceCharge,
          discountPaise: parsed.data.discountPaise,
        });

        const now = new Date().toISOString();
        db.counters.billSeq += 1;
        const billNumber = `${restaurant.settings.invoicePrefix || 'INV'}-${db.counters.billSeq}`;

        const bill: BillRecord = {
          id: `bill_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: restaurant.id,
          billNumber,
          tableSessionId: session.id,
          tableId: session.tableId,
          tableNumberSnapshot: session.tableNumberSnapshot,
          customerNameSnapshot: sessionOrders[0]?.customerNameSnapshot,
          status: BillStatus.ISSUED,
          lineItems: calc.lineItems,
          subtotalPaise: calc.subtotalPaise,
          discountPaise: calc.discountPaise,
          discountReason: parsed.data.discountReason,
          serviceChargePaise: calc.serviceChargePaise,
          serviceChargeLabel: restaurant.settings.serviceCharge.enabled
            ? restaurant.settings.serviceCharge.label
            : undefined,
          taxLines: calc.taxLines,
          totalTaxPaise: calc.totalTaxPaise,
          grandTotalPaise: calc.grandTotalPaise,
          paidPaise: 0,
          refundedPaise: 0,
          currency: 'INR',
          restaurantSnapshot: {
            name: restaurant.name,
            address: restaurant.address,
            phone: restaurant.phone,
            gstin: restaurant.gstin,
            invoiceFooter: restaurant.settings.invoiceFooter,
          },
          issuedAt: now,
          issuedByUid: staff.id,
          issuedByName: staff.displayName,
          idempotencyKey: parsed.data.idempotencyKey || `bill_${session.id}_${db.counters.billSeq}`,
          updatedAt: now,
        };

        db.bills.push(bill);
        archiveBillToCustomers(db, bill);
        session.currentBillId = bill.id;
        session.status = TableSessionStatus.BILL_ISSUED;
        session.billIssuedAt = now;
        session.updatedAt = now;

        for (const br of db.billRequests) {
          if (
            br.tableSessionId === session.id &&
            (br.status === BillRequestStatus.REQUESTED ||
              br.status === BillRequestStatus.ACCEPTED ||
              br.status === BillRequestStatus.IN_PROGRESS)
          ) {
            br.status = BillRequestStatus.BILL_ISSUED;
            br.assignedWaiterUid = br.assignedWaiterUid || staff.id;
            br.assignedWaiterName = br.assignedWaiterName || staff.displayName;
            br.updatedAt = now;
          }
        }

        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: restaurant.id,
          actorUid: staff.id,
          actorName: staff.displayName,
          actorRole: staff.role,
          action: 'BILL_ISSUED',
          entityType: 'BILL',
          entityId: bill.id,
          afterSummary: `${bill.billNumber} issued for ${bill.tableNumberSnapshot} · Total ${bill.grandTotalPaise} paise`,
          reason: parsed.data.discountReason,
          createdAt: now,
        });

        return { status: 201, body: { bill, session } };
      });

      if (outcome.status === 201 && 'bill' in outcome.body && outcome.body.bill) {
        const bill = outcome.body.bill;
        broadcastRealtimeEvent({
          type: 'BILL_ISSUED',
          restaurantId: staff.restaurantId,
          tableId: bill.tableId,
          sessionId: bill.tableSessionId,
          payload: { billId: bill.id, billNumber: bill.billNumber },
          timestamp: new Date().toISOString(),
        });
      }

      res.status(outcome.status).json(outcome.body);
    },
  );

  // Create local direct-UPI QR using the restaurant's own UPI ID (no payment gateway)
  router.post(
    '/staff/bills/:billId/create-payment-qr',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER, StaffRole.WAITER, StaffRole.CASHIER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const billId = String(req.params.billId);

      const check = await dbRepo.read((db) => {
        const restaurant = db.restaurants.find((r) => r.id === staff.restaurantId);
        const bill = db.bills.find((b) => b.id === billId && b.restaurantId === staff.restaurantId);
        if (!restaurant || !bill) return { errorStatus: 404, error: 'Bill not found.' };
        if (bill.status !== BillStatus.ISSUED) {
          return { errorStatus: 409, error: `Cannot show payment QR when bill is ${bill.status}.` };
        }
        if (!isValidUpiVpa(restaurant.settings.directUpiVpa)) {
          return {
            errorStatus: 400,
            error:
              'Direct UPI ID is not configured in Settings. Collect Cash, Counter UPI, or Card POS and record settlement below.',
          };
        }
        return { restaurant, bill };
      });

      if (!('bill' in check) || !check.bill || !check.restaurant) {
        res.status(check.errorStatus ?? 400).json({ error: check.error });
        return;
      }

      const qr = await generateDirectUpiQr({
        vpa: check.restaurant.settings.directUpiVpa!,
        merchantName: check.restaurant.name,
        billNumber: check.bill.billNumber,
        amountPaise: check.bill.grandTotalPaise,
      });

      const saved = await dbRepo.transaction((db) => {
        const now = new Date().toISOString();
        const payment = {
          id: `pay_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: staff.restaurantId,
          billId: check.bill.id,
          billNumber: check.bill.billNumber,
          tableId: check.bill.tableId,
          tableNumberSnapshot: check.bill.tableNumberSnapshot,
          provider: 'direct_upi' as const,
          qrPayload: qr.qrPayload,
          qrImageDataUrl: qr.qrImageDataUrl,
          method: PaymentMethod.UPI_QR,
          amountPaise: check.bill.grandTotalPaise,
          currency: 'INR' as const,
          status: PaymentStatus.PENDING,
          refundAmountPaise: 0,
          idempotencyKey: `staff_direct_upi_${check.bill.id}_${Date.now()}`,
          createdAt: now,
          updatedAt: now,
        };
        db.payments.push(payment);
        return payment;
      });

      broadcastRealtimeEvent({
        type: 'PAYMENT_UPDATED',
        restaurantId: staff.restaurantId,
        tableId: saved.tableId,
        payload: { billId: saved.billId, paymentId: saved.id, status: saved.status },
        timestamp: new Date().toISOString(),
      });

      res.status(201).json({ payment: saved });
    },
  );

  // Record Cash Received (strict permission check + full settlement requirement)
  const recordCashSchema = z.object({
    amountPaise: z.number().int().positive(),
    notes: z.string().trim().max(200).optional(),
  });

  router.post(
    '/staff/bills/:billId/record-cash',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER, StaffRole.WAITER, StaffRole.CASHIER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      if (!staff.permissions.canRecordCash) {
        res.status(403).json({ error: 'You do not have permission to confirm cash receipts.' });
        return;
      }

      const parsed = recordCashSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Enter a valid cash amount in paise.' });
        return;
      }

      const billId = String(req.params.billId);
      const outcome = await dbRepo.transaction((db) => {
        const bill = db.bills.find((b) => b.id === billId && b.restaurantId === staff.restaurantId);
        if (!bill) return { status: 404, body: { error: 'Bill not found.' } };
        if (bill.status !== BillStatus.ISSUED) {
          return { status: 409, body: { error: `Bill is ${bill.status} and cannot accept cash.` } };
        }
        if (parsed.data.amountPaise < bill.grandTotalPaise) {
          return {
            status: 400,
            body: {
              error: `Full settlement in one method is required. Received amount (${parsed.data.amountPaise} paise) is less than bill total (${bill.grandTotalPaise} paise).`,
            },
          };
        }

        const now = new Date().toISOString();
        const payment = {
          id: `pay_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: staff.restaurantId,
          billId: bill.id,
          billNumber: bill.billNumber,
          tableId: bill.tableId,
          tableNumberSnapshot: bill.tableNumberSnapshot,
          provider: 'cash' as const,
          method: PaymentMethod.CASH,
          amountPaise: bill.grandTotalPaise,
          currency: 'INR' as const,
          status: PaymentStatus.CASH_RECORDED,
          verifiedBy: 'STAFF_CASH_CONFIRMATION' as const,
          cashReceivedByUid: staff.id,
          cashReceivedByName: staff.displayName,
          referenceNote: parsed.data.notes,
          refundAmountPaise: 0,
          idempotencyKey: `cash_${bill.id}`,
          createdAt: now,
          paidAt: now,
          updatedAt: now,
        };
        db.payments.push(payment);

        bill.status = BillStatus.PAID;
        bill.paidPaise = bill.grandTotalPaise;
        bill.paidAt = now;
        bill.updatedAt = now;
        archiveBillToCustomers(db, bill);

        const session = db.tableSessions.find((s) => s.id === bill.tableSessionId);
        if (session) {
          session.status = TableSessionStatus.PAID_AWAITING_CLOSE;
          session.paidAt = now;
          session.updatedAt = now;

          const sessionCustomerIds = new Set(session.customerIds);
          if (sessionCustomerIds.size > 0) {
            const firstCid = session.customerIds[0];
            const cust = db.customers.find((c) => c.id === firstCid);
            if (cust) {
              cust.totalSettledPaise += bill.grandTotalPaise;
              cust.updatedAt = now;
            }
          }
        }

        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: staff.restaurantId,
          actorUid: staff.id,
          actorName: staff.displayName,
          actorRole: staff.role,
          action: 'CASH_PAYMENT_RECORDED',
          entityType: 'BILL',
          entityId: bill.id,
          afterSummary: `Cash ${bill.grandTotalPaise} paise confirmed for ${bill.billNumber}`,
          reason: parsed.data.notes,
          createdAt: now,
        });

        return { status: 200, body: { bill, payment, session } };
      });

      if (outcome.status === 200 && 'bill' in outcome.body && outcome.body.bill) {
        const bill = outcome.body.bill;
        broadcastRealtimeEvent({
          type: 'PAYMENT_UPDATED',
          restaurantId: staff.restaurantId,
          tableId: bill.tableId,
          sessionId: bill.tableSessionId,
          payload: { billId: bill.id, status: BillStatus.PAID },
          timestamp: new Date().toISOString(),
        });
      }

      res.status(outcome.status).json(outcome.body);
    },
  );

  // Record Direct Payment (Counter/App UPI or Card POS verified by staff — no payment gateway)
  const recordDirectPaymentSchema = z.object({
    method: z.enum([PaymentMethod.UPI_QR, PaymentMethod.OTHER_ONLINE]),
    amountPaise: z.number().int().positive(),
    referenceNote: z.string().trim().max(120).optional(),
  });

  router.post(
    '/staff/bills/:billId/record-payment',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER, StaffRole.WAITER, StaffRole.CASHIER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      if (!staff.permissions.canRecordCash) {
        res.status(403).json({ error: 'You do not have permission to confirm table settlements.' });
        return;
      }

      const parsed = recordDirectPaymentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Provide a valid payment method and amount.' });
        return;
      }

      const billId = String(req.params.billId);
      const outcome = await dbRepo.transaction((db) => {
        const bill = db.bills.find((b) => b.id === billId && b.restaurantId === staff.restaurantId);
        if (!bill) return { status: 404, body: { error: 'Bill not found.' } };
        if (bill.status !== BillStatus.ISSUED) {
          return { status: 409, body: { error: `Bill is ${bill.status} and already settled or closed.` } };
        }
        if (parsed.data.amountPaise < bill.grandTotalPaise) {
          return {
            status: 400,
            body: {
              error: `Full settlement in one method is required. Amount (${parsed.data.amountPaise} paise) is less than bill total (${bill.grandTotalPaise} paise).`,
            },
          };
        }

        const now = new Date().toISOString();
        const isUpi = parsed.data.method === PaymentMethod.UPI_QR;
        // If there is an existing pending direct_upi QR record for this bill, mark it succeeded
        const existingPendingUpi = isUpi
          ? db.payments.find(
              (p) =>
                p.billId === bill.id &&
                p.method === PaymentMethod.UPI_QR &&
                p.status === PaymentStatus.PENDING,
            )
          : undefined;

        const payment =
          existingPendingUpi ??
          {
            id: `pay_${crypto.randomBytes(6).toString('hex')}`,
            restaurantId: staff.restaurantId,
            billId: bill.id,
            billNumber: bill.billNumber,
            tableId: bill.tableId,
            tableNumberSnapshot: bill.tableNumberSnapshot,
            provider: isUpi ? ('direct_upi' as const) : ('card_pos' as const),
            method: parsed.data.method,
            amountPaise: bill.grandTotalPaise,
            currency: 'INR' as const,
            status: PaymentStatus.SUCCEEDED,
            refundAmountPaise: 0,
            idempotencyKey: `direct_${bill.id}`,
            createdAt: now,
            updatedAt: now,
          };

        payment.status = PaymentStatus.SUCCEEDED;
        payment.verifiedBy = 'STAFF_DIRECT_CONFIRMATION';
        payment.cashReceivedByUid = staff.id;
        payment.cashReceivedByName = staff.displayName;
        payment.referenceNote = parsed.data.referenceNote || payment.referenceNote;
        payment.paidAt = now;
        payment.updatedAt = now;

        if (!existingPendingUpi) {
          db.payments.push(payment);
        }

        bill.status = BillStatus.PAID;
        bill.paidPaise = bill.grandTotalPaise;
        bill.paidAt = now;
        bill.updatedAt = now;
        archiveBillToCustomers(db, bill);

        const session = db.tableSessions.find((s) => s.id === bill.tableSessionId);
        if (session) {
          session.status = TableSessionStatus.PAID_AWAITING_CLOSE;
          session.paidAt = now;
          session.updatedAt = now;

          if (session.customerIds.length > 0) {
            const cust = db.customers.find((c) => c.id === session.customerIds[0]);
            if (cust) {
              cust.totalSettledPaise += bill.grandTotalPaise;
              cust.updatedAt = now;
            }
          }
        }

        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: staff.restaurantId,
          actorUid: staff.id,
          actorName: staff.displayName,
          actorRole: staff.role,
          action: isUpi ? 'DIRECT_UPI_PAYMENT_RECORDED' : 'CARD_POS_PAYMENT_RECORDED',
          entityType: 'BILL',
          entityId: bill.id,
          afterSummary: `${isUpi ? 'Direct UPI' : 'Card POS'} ${bill.grandTotalPaise} paise confirmed for ${bill.billNumber}`,
          reason: parsed.data.referenceNote,
          createdAt: now,
        });

        return { status: 200, body: { bill, payment, session } };
      });

      if (outcome.status === 200 && 'bill' in outcome.body && outcome.body.bill) {
        const bill = outcome.body.bill;
        broadcastRealtimeEvent({
          type: 'PAYMENT_UPDATED',
          restaurantId: staff.restaurantId,
          tableId: bill.tableId,
          sessionId: bill.tableSessionId,
          payload: { billId: bill.id, status: BillStatus.PAID },
          timestamp: new Date().toISOString(),
        });
      }

      res.status(outcome.status).json(outcome.body);
    },
  );

  // Void Bill & Reopen Session (mandatory reason + permission + audit log)
  const voidBillSchema = z.object({
    reason: z.string().trim().min(4).max(300),
    reopenSession: z.boolean().default(true),
  });

  router.post(
    '/staff/bills/:billId/void',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER, StaffRole.WAITER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      if (!staff.permissions.canVoidBill && staff.role !== StaffRole.OWNER && staff.role !== StaffRole.MANAGER) {
        res.status(403).json({ error: 'You do not have permission to void an issued bill.' });
        return;
      }

      const parsed = voidBillSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'A clear reason (at least 4 characters) is required to void a bill.' });
        return;
      }

      const billId = String(req.params.billId);
      const outcome = await dbRepo.transaction((db) => {
        const bill = db.bills.find((b) => b.id === billId && b.restaurantId === staff.restaurantId);
        if (!bill) return { status: 404, body: { error: 'Bill not found.' } };
        if (bill.status === BillStatus.PAID) {
          return {
            status: 409,
            body: { error: 'Cannot void an already paid bill. Process a refund instead.' },
          };
        }
        if (bill.status === BillStatus.VOID) {
          return { status: 409, body: { error: 'Bill is already voided.' } };
        }

        const now = new Date().toISOString();
        bill.status = BillStatus.VOID;
        bill.voidedAt = now;
        bill.voidReason = parsed.data.reason;
        bill.voidedByUid = staff.id;
        bill.updatedAt = now;
        archiveBillToCustomers(db, bill);

        const session = db.tableSessions.find((s) => s.id === bill.tableSessionId);
        if (session && parsed.data.reopenSession) {
          session.status = TableSessionStatus.OPEN;
          session.currentBillId = null;
          session.updatedAt = now;
        }

        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: staff.restaurantId,
          actorUid: staff.id,
          actorName: staff.displayName,
          actorRole: staff.role,
          action: 'BILL_VOIDED',
          entityType: 'BILL',
          entityId: bill.id,
          beforeSummary: `${bill.billNumber}: ISSUED`,
          afterSummary: `${bill.billNumber}: VOID (session ${parsed.data.reopenSession ? 'reopened' : 'unchanged'})`,
          reason: parsed.data.reason,
          createdAt: now,
        });

        return { status: 200, body: { bill, session } };
      });

      if (outcome.status === 200 && 'bill' in outcome.body && outcome.body.bill) {
        const bill = outcome.body.bill;
        broadcastRealtimeEvent({
          type: 'BILL_VOIDED',
          restaurantId: staff.restaurantId,
          tableId: bill.tableId,
          sessionId: bill.tableSessionId,
          payload: { billId },
          timestamp: new Date().toISOString(),
        });
      }

      res.status(outcome.status).json(outcome.body);
    },
  );

  // Delete single bill from Bills & Invoices while preserving all customer data (bills, name, phone, etc.)
  router.delete(
    '/admin/bills/:billId',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const billId = String(req.params.billId);
      const outcome = await dbRepo.transaction((db) => {
        const bill = db.bills.find((b) => b.id === billId && b.restaurantId === staff.restaurantId);
        if (!bill) return { status: 404, body: { error: 'Bill not found.' } };

        archiveBillToCustomers(db, bill);

        const now = new Date().toISOString();
        const session = db.tableSessions.find((s) => s.id === bill.tableSessionId);
        if (session && session.currentBillId === bill.id) {
          session.currentBillId = null;
          if (session.status === TableSessionStatus.PAID_AWAITING_CLOSE) {
            session.status = TableSessionStatus.CLOSED;
            session.closedAt = now;
            const table = db.tables.find((t) => t.id === session.tableId);
            if (table && table.currentSessionId === session.id) {
              table.currentSessionId = null;
            }
            deleteClosedTableAndCustomerOrders(db, session);
          } else if (session.status === TableSessionStatus.BILL_ISSUED) {
            session.status = TableSessionStatus.OPEN;
          }
          session.updatedAt = now;
        }

        db.bills = db.bills.filter((b) => b.id !== bill.id);
        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: staff.restaurantId,
          actorUid: staff.id,
          actorName: staff.displayName,
          actorRole: staff.role,
          action: 'BILL_DELETED_CUSTOMER_SAVED',
          entityType: 'BILL',
          entityId: bill.id,
          afterSummary: `Deleted bill ${bill.billNumber} from Bills & Invoices (customer records preserved)`,
          createdAt: now,
        });

        return { status: 200, body: { deleted: true, billNumber: bill.billNumber } };
      });

      if (outcome.status === 200) {
        broadcastRealtimeEvent({
          type: 'AUTO_SYNC',
          restaurantId: staff.restaurantId,
          payload: { billId, deleted: true },
          timestamp: new Date().toISOString(),
        });
      }
      res.status(outcome.status).json(outcome.body);
    },
  );

  // Delete all bills from Bills & Invoices while preserving all customer data (bills, name, phone, etc.)
  router.post(
    '/admin/bills/clear-all',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const outcome = await dbRepo.transaction((db) => {
        const restBills = db.bills.filter((b) => b.restaurantId === staff.restaurantId);
        const deletedCount = restBills.length;
        const now = new Date().toISOString();

        for (const bill of restBills) {
          archiveBillToCustomers(db, bill);
          const session = db.tableSessions.find((s) => s.id === bill.tableSessionId);
          if (session && session.currentBillId === bill.id) {
            session.currentBillId = null;
            if (session.status === TableSessionStatus.PAID_AWAITING_CLOSE) {
              session.status = TableSessionStatus.CLOSED;
              session.closedAt = now;
              const table = db.tables.find((t) => t.id === session.tableId);
              if (table && table.currentSessionId === session.id) {
                table.currentSessionId = null;
              }
              deleteClosedTableAndCustomerOrders(db, session);
            } else if (session.status === TableSessionStatus.BILL_ISSUED) {
              session.status = TableSessionStatus.OPEN;
            }
            session.updatedAt = now;
          }
        }

        db.bills = db.bills.filter((b) => b.restaurantId !== staff.restaurantId);
        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: staff.restaurantId,
          actorUid: staff.id,
          actorName: staff.displayName,
          actorRole: staff.role,
          action: 'BILLS_CLEARED_CUSTOMERS_SAVED',
          entityType: 'BILL',
          entityId: staff.restaurantId,
          afterSummary: `Deleted ${deletedCount} bills from Bills & Invoices while preserving customer records`,
          createdAt: now,
        });

        return {
          status: 200,
          body: {
            success: true,
            deletedCount,
            message: `Deleted ${deletedCount} bills from Bills & Invoices. All customer records remain saved.`,
          },
        };
      });

      broadcastRealtimeEvent({
        type: 'AUTO_SYNC',
        restaurantId: staff.restaurantId,
        payload: { billsCleared: true },
        timestamp: new Date().toISOString(),
      });
      res.status(outcome.status).json(outcome.body);
    },
  );

  // Close Table Session (only after bill is PAID unless Owner uses explicit override)
  router.post(
    '/staff/sessions/:sessionId/close',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER, StaffRole.WAITER, StaffRole.CASHIER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const sessionId = String(req.params.sessionId);
      const forceOverride = Boolean(req.body?.forceOverride);
      const overrideReason =
        typeof req.body?.reason === 'string' ? req.body.reason.trim() : undefined;

      const outcome = await dbRepo.transaction((db) => {
        const session = db.tableSessions.find(
          (s) => s.id === sessionId && s.restaurantId === staff.restaurantId,
        );
        if (!session) return { status: 404, body: { error: 'Table session not found.' } };
        if (session.status === TableSessionStatus.CLOSED) {
          return { status: 409, body: { error: 'Session is already closed.' } };
        }

        if (session.status !== TableSessionStatus.PAID_AWAITING_CLOSE) {
          if (!forceOverride || staff.role !== StaffRole.OWNER || !overrideReason) {
            return {
              status: 409,
              body: {
                error:
                  'Cannot close table before bill is fully settled. Settle payment first (or Owner can provide a documented override reason).',
              },
            };
          }
        }

        const now = new Date().toISOString();
        session.status = TableSessionStatus.CLOSED;
        session.closedAt = now;
        session.updatedAt = now;

        const table = db.tables.find((t) => t.id === session.tableId);
        if (table && table.currentSessionId === session.id) {
          table.currentSessionId = null;
          table.updatedAt = now;
        }

        for (const br of db.billRequests) {
          if (br.tableSessionId === session.id && br.status !== BillRequestStatus.CANCELLED) {
            br.status = BillRequestStatus.COMPLETED;
            br.completedAt = now;
            br.updatedAt = now;
          }
        }

        for (const ord of db.orders) {
          if (ord.tableSessionId === session.id && ord.status === OrderStatus.SERVED) {
            ord.status = OrderStatus.COMPLETED;
            ord.updatedAt = now;
          }
        }

        for (const bill of db.bills) {
          if (bill.tableSessionId === session.id) {
            archiveBillToCustomers(db, bill);
          }
        }

        const deletedOrdersCount = deleteClosedTableAndCustomerOrders(db, session);

        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: staff.restaurantId,
          actorUid: staff.id,
          actorName: staff.displayName,
          actorRole: staff.role,
          action: forceOverride ? 'TABLE_SESSION_FORCE_CLOSED' : 'TABLE_SESSION_CLOSED',
          entityType: 'TABLE_SESSION',
          entityId: session.id,
          afterSummary: `Closed ${session.tableNumberSnapshot} and deleted ${deletedOrdersCount} table/customer orders`,
          reason: overrideReason,
          createdAt: now,
        });

        return { status: 200, body: { session, deletedOrdersCount } };
      });

      if (outcome.status === 200 && 'session' in outcome.body && outcome.body.session) {
        const session = outcome.body.session;
        broadcastRealtimeEvent({
          type: 'SESSION_UPDATED',
          restaurantId: staff.restaurantId,
          tableId: session.tableId,
          sessionId: session.id,
          payload: { status: TableSessionStatus.CLOSED },
          timestamp: new Date().toISOString(),
        });
        broadcastRealtimeEvent({
          type: 'AUTO_SYNC',
          restaurantId: staff.restaurantId,
          tableId: session.tableId,
          sessionId: session.id,
          payload: { sessionClosed: true },
          timestamp: new Date().toISOString(),
        });
      }

      res.status(outcome.status).json(outcome.body);
    },
  );

  // Refund Payment (Owner or permitted Manager only)
  const refundSchema = z.object({
    amountPaise: z.number().int().positive(),
    reason: z.string().trim().min(4).max(300),
  });

  router.post(
    '/staff/payments/:paymentId/refund',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      if (!staff.permissions.canRefund && staff.role !== StaffRole.OWNER) {
        res.status(403).json({ error: 'Only Owner or refund-authorized Manager can process refunds.' });
        return;
      }
      const parsed = refundSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Provide a valid refund amount and reason.' });
        return;
      }

      const paymentId = String(req.params.paymentId);
      const outcome = await dbRepo.transaction((db) => {
        const payment = db.payments.find(
          (p) => p.id === paymentId && p.restaurantId === staff.restaurantId,
        );
        if (!payment) return { status: 404, body: { error: 'Payment not found.' } };
        if (
          payment.status !== PaymentStatus.SUCCEEDED &&
          payment.status !== PaymentStatus.CASH_RECORDED
        ) {
          return { status: 409, body: { error: 'Only completed payments can be refunded.' } };
        }
        if (parsed.data.amountPaise > payment.amountPaise - payment.refundAmountPaise) {
          return { status: 400, body: { error: 'Refund exceeds remaining paid amount.' } };
        }

        const now = new Date().toISOString();
        payment.refundAmountPaise += parsed.data.amountPaise;
        payment.refundReference = `RFND-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
        payment.status = PaymentStatus.REFUNDED;
        payment.updatedAt = now;

        const bill = db.bills.find((b) => b.id === payment.billId);
        if (bill) {
          bill.refundedPaise += parsed.data.amountPaise;
          bill.status = BillStatus.REFUNDED;
          bill.updatedAt = now;
        }

        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: staff.restaurantId,
          actorUid: staff.id,
          actorName: staff.displayName,
          actorRole: staff.role,
          action: 'PAYMENT_REFUNDED',
          entityType: 'PAYMENT',
          entityId: payment.id,
          afterSummary: `Refunded ${parsed.data.amountPaise} paise (${payment.refundReference})`,
          reason: parsed.data.reason,
          createdAt: now,
        });

        return { status: 200, body: { payment, bill } };
      });

      res.status(outcome.status).json(outcome.body);
    },
  );

  // --- Owner / Admin Management Endpoints ---

  router.get(
    '/admin/dashboard',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER, StaffRole.CASHIER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const fromParam = typeof req.query.from === 'string' ? req.query.from : undefined;
      const toParam = typeof req.query.to === 'string' ? req.query.to : undefined;

      const data = await dbRepo.read((db) => {
        const restaurant = db.restaurants.find((r) => r.id === staff.restaurantId);
        const now = new Date();
        const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
        const fromIso = fromParam ? new Date(fromParam).toISOString() : startOfDay;
        const toIso = toParam ? new Date(toParam).toISOString() : new Date(now.getTime() + 86400000).toISOString();

        const inRange = (iso: string) => iso >= fromIso && iso <= toIso;

        const orders = db.orders.filter((o) => o.restaurantId === staff.restaurantId && inRange(o.createdAt));
        const openSessions = db.tableSessions.filter(
          (s) =>
            s.restaurantId === staff.restaurantId &&
            s.status !== TableSessionStatus.CLOSED &&
            s.status !== TableSessionStatus.VOIDED,
        );
        const waitingRequests = db.billRequests.filter(
          (br) =>
            br.restaurantId === staff.restaurantId &&
            (br.status === BillRequestStatus.REQUESTED ||
              br.status === BillRequestStatus.ACCEPTED ||
              br.status === BillRequestStatus.IN_PROGRESS),
        );

        const billsInRange = db.bills.filter(
          (b) =>
            b.restaurantId === staff.restaurantId &&
            b.status !== BillStatus.VOID &&
            b.status !== BillStatus.CANCELLED &&
            inRange(b.issuedAt),
        );
        const billsPendingPayment = db.bills.filter(
          (b) => b.restaurantId === staff.restaurantId && b.status === BillStatus.ISSUED,
        );

        const paymentsInRange = db.payments.filter(
          (p) => p.restaurantId === staff.restaurantId && inRange(p.createdAt),
        );

        // Staff-verified direct settlements (Cash + Direct UPI / Card POS) minus refunds
        const digitalCollectedPaise = paymentsInRange
          .filter((p) => p.method !== PaymentMethod.CASH && p.status === PaymentStatus.SUCCEEDED)
          .reduce((acc, p) => acc + p.amountPaise, 0);

        const cashCollectedPaise = paymentsInRange
          .filter((p) => p.method === PaymentMethod.CASH && p.status === PaymentStatus.CASH_RECORDED)
          .reduce((acc, p) => acc + p.amountPaise, 0);

        const refundsPaise = paymentsInRange.reduce((acc, p) => acc + (p.refundAmountPaise || 0), 0);
        const collectedIncomePaise = digitalCollectedPaise + cashCollectedPaise - refundsPaise;

        const grossBillValuePaise = billsInRange.reduce((acc, b) => acc + b.grandTotalPaise, 0);
        const pendingCashPaise = billsPendingPayment.reduce((acc, b) => acc + b.grandTotalPaise, 0);

        const itemStats = new Map<string, { name: string; quantity: number; revenuePaise: number }>();
        for (const o of orders) {
          if (o.status === OrderStatus.CANCELLED || o.status === OrderStatus.VOIDED) continue;
          for (const li of o.items) {
            if (li.voided) continue;
            const cur = itemStats.get(li.menuItemId) ?? {
              name: li.nameSnapshot,
              quantity: 0,
              revenuePaise: 0,
            };
            cur.quantity += li.quantity;
            cur.revenuePaise += li.lineSubtotalPaise;
            itemStats.set(li.menuItemId, cur);
          }
        }
        const bestSellers = Array.from(itemStats.values())
          .sort((a, b) => b.quantity - a.quantity)
          .slice(0, 6);

        const tables = db.tables
          .filter((t) => t.restaurantId === staff.restaurantId)
          .map((t) => {
            const activeSess = openSessions.find((s) => s.tableId === t.id);
            return {
              id: t.id,
              tableNumber: t.tableNumber,
              displayName: t.displayName,
              capacity: t.capacity,
              section: t.section,
              active: t.active,
              occupied: Boolean(activeSess),
              sessionStatus: activeSess?.status ?? null,
            };
          });

        return {
          metrics: {
            ordersCount: orders.length,
            cancelledOrVoidedOrdersCount: orders.filter(
              (o) => o.status === OrderStatus.CANCELLED || o.status === OrderStatus.VOIDED,
            ).length,
            openSessionsCount: openSessions.length,
            billRequestsWaitingCount: waitingRequests.length,
            billsPendingPaymentCount: billsPendingPayment.length,
            grossBillValuePaise,
            collectedIncomePaise,
            digitalCollectedPaise,
            cashCollectedPaise,
            pendingCashPaise,
            refundsPaise,
          },
          bestSellers,
          tables,
          restaurant,
        };
      });

      res.json(data);
    },
  );

  // Menu Categories CRUD
  router.get(
    '/admin/menu/categories',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const categories = await dbRepo.read((db) =>
        db.menuCategories
          .filter((c) => c.restaurantId === staff.restaurantId && !c.archived)
          .sort((a, b) => a.displayOrder - b.displayOrder),
      );
      res.json({ categories });
    },
  );

  const categorySchema = z.object({
    name: z.string().trim().min(2).max(60),
    description: z.string().trim().max(240).default(''),
    displayOrder: z.number().int().min(0).max(999).default(1),
    active: z.boolean().default(true),
  });

  router.post(
    '/admin/menu/categories',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const parsed = categorySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid category payload.' });
        return;
      }
      const cat = await dbRepo.transaction((db) => {
        const now = new Date().toISOString();
        const created = {
          id: `cat_${crypto.randomBytes(5).toString('hex')}`,
          restaurantId: staff.restaurantId,
          ...parsed.data,
          archived: false,
          createdAt: now,
          updatedAt: now,
        };
        db.menuCategories.push(created);
        return created;
      });
      broadcastRealtimeEvent({
        type: 'MENU_UPDATED',
        restaurantId: staff.restaurantId,
        payload: { categoryId: cat.id },
        timestamp: new Date().toISOString(),
      });
      res.status(201).json({ category: cat });
    },
  );

  router.patch(
    '/admin/menu/categories/:categoryId',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const categoryId = String(req.params.categoryId);
      const outcome = await dbRepo.transaction((db) => {
        const cat = db.menuCategories.find(
          (c) => c.id === categoryId && c.restaurantId === staff.restaurantId,
        );
        if (!cat) return { status: 404, body: { error: 'Category not found.' } };
        if (typeof req.body?.name === 'string') cat.name = req.body.name.trim();
        if (typeof req.body?.description === 'string') cat.description = req.body.description.trim();
        if (typeof req.body?.displayOrder === 'number') cat.displayOrder = req.body.displayOrder;
        if (typeof req.body?.active === 'boolean') cat.active = req.body.active;
        if (req.body?.archived === true) {
          const hasActiveItems = db.menuItems.some(
            (i) => i.categoryId === cat.id && !i.archived,
          );
          if (hasActiveItems) {
            return {
              status: 409,
              body: { error: 'Cannot archive category while active menu items belong to it. Reassign items first.' },
            };
          }
          cat.archived = true;
        }
        cat.updatedAt = new Date().toISOString();
        return { status: 200, body: { category: cat } };
      });
      if (outcome.status === 200) {
        broadcastRealtimeEvent({
          type: 'MENU_UPDATED',
          restaurantId: staff.restaurantId,
          payload: { categoryId },
          timestamp: new Date().toISOString(),
        });
      }
      res.status(outcome.status).json(outcome.body);
    },
  );

  router.delete(
    '/admin/menu/categories/:categoryId',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const categoryId = String(req.params.categoryId);
      const outcome = await dbRepo.transaction((db) => {
        const cat = db.menuCategories.find(
          (c) => c.id === categoryId && c.restaurantId === staff.restaurantId && !c.archived,
        );
        if (!cat) return { status: 404, body: { error: 'Category not found.' } };

        const activeItemsCount = db.menuItems.filter(
          (i) => i.categoryId === cat.id && i.restaurantId === staff.restaurantId && !i.archived,
        ).length;
        if (activeItemsCount > 0) {
          return {
            status: 409,
            body: {
              error: `Cannot delete category while ${activeItemsCount} active dish${activeItemsCount === 1 ? '' : 'es'} belong to it. Move or delete those dishes first.`,
            },
          };
        }

        const now = new Date().toISOString();
        cat.archived = true;
        cat.active = false;
        cat.updatedAt = now;

        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: staff.restaurantId,
          actorUid: staff.id,
          actorName: staff.displayName,
          actorRole: staff.role,
          action: 'MENU_CATEGORY_DELETED',
          entityType: 'MENU_CATEGORY',
          entityId: cat.id,
          afterSummary: `Deleted category ${cat.name}`,
          createdAt: now,
        });

        return { status: 200, body: { deleted: true, categoryId: cat.id } };
      });
      if (outcome.status === 200) {
        broadcastRealtimeEvent({
          type: 'MENU_UPDATED',
          restaurantId: staff.restaurantId,
          payload: { categoryId, deleted: true },
          timestamp: new Date().toISOString(),
        });
      }
      res.status(outcome.status).json(outcome.body);
    },
  );

  // Menu Items CRUD
  router.get(
    '/admin/menu/items',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const items = await dbRepo.read((db) =>
        db.menuItems
          .filter((i) => i.restaurantId === staff.restaurantId && !i.archived)
          .sort((a, b) => a.displayOrder - b.displayOrder),
      );
      res.json({ items });
    },
  );

  const menuItemSchema = z.object({
    categoryId: z.string().min(1),
    name: z.string().trim().min(2).max(100),
    description: z.string().trim().max(400).default(''),
    imageUrl: z.string().trim().max(500).optional(),
    sku: z.string().trim().max(32).optional(),
    pricePaise: z.number().int().min(100).max(5_000_000),
    taxCode: z.string().trim().min(1).max(32).default('STANDARD'),
    foodType: z.nativeEnum(FoodType).default(FoodType.VEG),
    allergens: z.array(z.string().trim().max(40)).max(12).default([]),
    preparationTimeMinutes: z.number().int().min(1).max(180).default(15),
    variants: z
      .array(
        z.object({
          id: z.string().min(1),
          name: z.string().trim().min(1).max(60),
          priceDeltaPaise: z.number().int().min(-100_000).max(5_000_000),
          available: z.boolean().default(true),
        }),
      )
      .max(12)
      .default([]),
    addons: z
      .array(
        z.object({
          id: z.string().min(1),
          name: z.string().trim().min(1).max(60),
          pricePaise: z.number().int().min(0).max(1_000_000),
          available: z.boolean().default(true),
        }),
      )
      .max(20)
      .default([]),
    available: z.boolean().default(true),
    soldOut: z.boolean().default(false),
    displayOrder: z.number().int().min(0).max(999).default(1),
  });

  router.post(
    '/admin/menu/items',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const parsed = menuItemSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid menu item details.' });
        return;
      }

      const item = await dbRepo.transaction((db) => {
        const now = new Date().toISOString();
        const created = {
          id: `item_${crypto.randomBytes(5).toString('hex')}`,
          restaurantId: staff.restaurantId,
          ...parsed.data,
          archived: false,
          createdAt: now,
          updatedAt: now,
        };
        db.menuItems.push(created);
        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: staff.restaurantId,
          actorUid: staff.id,
          actorName: staff.displayName,
          actorRole: staff.role,
          action: 'MENU_ITEM_CREATED',
          entityType: 'MENU_ITEM',
          entityId: created.id,
          afterSummary: `${created.name} (${created.pricePaise} paise)`,
          createdAt: now,
        });
        return created;
      });
      broadcastRealtimeEvent({
        type: 'MENU_UPDATED',
        restaurantId: staff.restaurantId,
        payload: { itemId: item.id },
        timestamp: new Date().toISOString(),
      });
      res.status(201).json({ item });
    },
  );

  router.patch(
    '/admin/menu/items/:itemId',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const itemId = String(req.params.itemId);

      const outcome = await dbRepo.transaction((db) => {
        const item = db.menuItems.find(
          (i) => i.id === itemId && i.restaurantId === staff.restaurantId,
        );
        if (!item) return { status: 404, body: { error: 'Menu item not found.' } };

        const prevPrice = item.pricePaise;
        const body = req.body ?? {};
        if (typeof body.categoryId === 'string') item.categoryId = body.categoryId;
        if (typeof body.name === 'string') item.name = body.name.trim();
        if (typeof body.description === 'string') item.description = body.description.trim();
        if (typeof body.imageUrl === 'string') item.imageUrl = body.imageUrl.trim();
        if (typeof body.pricePaise === 'number' && body.pricePaise > 0) item.pricePaise = Math.round(body.pricePaise);
        if (typeof body.taxCode === 'string') item.taxCode = body.taxCode.trim();
        if (body.foodType && Object.values(FoodType).includes(body.foodType)) item.foodType = body.foodType;
        if (Array.isArray(body.allergens)) item.allergens = body.allergens;
        if (typeof body.preparationTimeMinutes === 'number') item.preparationTimeMinutes = body.preparationTimeMinutes;
        if (Array.isArray(body.variants)) item.variants = body.variants;
        if (Array.isArray(body.addons)) item.addons = body.addons;
        if (typeof body.available === 'boolean') item.available = body.available;
        if (typeof body.soldOut === 'boolean') item.soldOut = body.soldOut;
        if (typeof body.archived === 'boolean') item.archived = body.archived;
        if (typeof body.displayOrder === 'number') item.displayOrder = body.displayOrder;

        const now = new Date().toISOString();
        item.updatedAt = now;

        if (prevPrice !== item.pricePaise) {
          db.auditLogs.push({
            id: `aud_${crypto.randomBytes(6).toString('hex')}`,
            restaurantId: staff.restaurantId,
            actorUid: staff.id,
            actorName: staff.displayName,
            actorRole: staff.role,
            action: 'MENU_PRICE_CHANGED',
            entityType: 'MENU_ITEM',
            entityId: item.id,
            beforeSummary: `${item.name}: ${prevPrice} paise`,
            afterSummary: `${item.name}: ${item.pricePaise} paise`,
            createdAt: now,
          });
        }
        return { status: 200, body: { item } };
      });

      if (outcome.status === 200) {
        broadcastRealtimeEvent({
          type: 'MENU_UPDATED',
          restaurantId: staff.restaurantId,
          payload: { itemId },
          timestamp: new Date().toISOString(),
        });
      }
      res.status(outcome.status).json(outcome.body);
    },
  );

  router.delete(
    '/admin/menu/items/:itemId',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const itemId = String(req.params.itemId);
      const outcome = await dbRepo.transaction((db) => {
        const item = db.menuItems.find(
          (i) => i.id === itemId && i.restaurantId === staff.restaurantId && !i.archived,
        );
        if (!item) return { status: 404, body: { error: 'Menu item not found.' } };

        const now = new Date().toISOString();
        item.archived = true;
        item.available = false;
        item.updatedAt = now;

        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: staff.restaurantId,
          actorUid: staff.id,
          actorName: staff.displayName,
          actorRole: staff.role,
          action: 'MENU_ITEM_DELETED',
          entityType: 'MENU_ITEM',
          entityId: item.id,
          afterSummary: `Deleted dish ${item.name}`,
          createdAt: now,
        });

        return { status: 200, body: { deleted: true, itemId: item.id } };
      });

      if (outcome.status === 200) {
        broadcastRealtimeEvent({
          type: 'MENU_UPDATED',
          restaurantId: staff.restaurantId,
          payload: { itemId, deleted: true },
          timestamp: new Date().toISOString(),
        });
      }
      res.status(outcome.status).json(outcome.body);
    },
  );

  // Image Upload (validated base64 image -> safe path under public/uploads)
  const uploadSchema = z.object({
    filename: z.string().min(1).max(120),
    dataUrl: z.string().min(30).max(3_000_000), // ~2MB limit
  });

  router.post(
    '/admin/upload-image',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const parsed = uploadSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Image must be under 2 MB.' });
        return;
      }

      const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(
        parsed.data.dataUrl,
      );
      if (!match) {
        res.status(400).json({ error: 'Only JPEG, PNG, and WebP images are supported.' });
        return;
      }

      const mime = match[1];
      const buf = Buffer.from(match[2], 'base64');
      if (buf.byteLength > 2 * 1024 * 1024) {
        res.status(400).json({ error: 'Image exceeds 2 MB size limit.' });
        return;
      }

      const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
      const uploadDir = path.resolve(process.cwd(), 'public', 'uploads');
      await fs.mkdir(uploadDir, { recursive: true });
      const safeName = `dish_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
      const targetPath = path.resolve(uploadDir, safeName);
      if (!targetPath.startsWith(uploadDir + path.sep)) {
        res.status(400).json({ error: 'Invalid upload path.' });
        return;
      }
      await fs.writeFile(targetPath, buf);
      res.status(201).json({ url: `/uploads/${safeName}` });
    },
  );

  // Tables & QR Management
  const tableSchema = z.object({
    tableNumber: z.string().trim().min(1, 'Table code is required.').max(24),
    displayName: z.string().trim().max(60).optional().default(''),
    capacity: z.coerce.number().int().min(1, 'Seats must be at least 1.').max(50, 'Seats cannot exceed 50.').default(4),
    section: z.string().trim().max(40).optional().default('Main Hall'),
  });

  router.post(
    '/admin/tables',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const parsed = tableSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid table details.',
        });
        return;
      }

      const cleanTableNumber = parsed.data.tableNumber;
      const cleanDisplayName = parsed.data.displayName || `Table ${cleanTableNumber}`;
      const cleanSection = parsed.data.section || 'Main Hall';

      const outcome = await dbRepo.transaction((db) => {
        const dup = db.tables.some(
          (t) =>
            t.restaurantId === staff.restaurantId &&
            t.tableNumber.toLowerCase() === cleanTableNumber.toLowerCase(),
        );
        if (dup) {
          return { status: 409, body: { error: 'A table with this table number already exists.' } };
        }
        const now = new Date().toISOString();
        const rawToken = generateOpaqueToken(18);
        const created = {
          id: `tbl_${crypto.randomBytes(5).toString('hex')}`,
          restaurantId: staff.restaurantId,
          tableNumber: cleanTableNumber,
          displayName: cleanDisplayName,
          capacity: parsed.data.capacity,
          section: cleanSection,
          active: true,
          currentSessionId: null,
          qrTokenHash: hashQrToken(rawToken),
          qrPreviewToken: rawToken,
          qrVersion: 1,
          createdAt: now,
          updatedAt: now,
        };
        db.tables.push(created);
        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: staff.restaurantId,
          actorUid: staff.id,
          actorName: staff.displayName,
          actorRole: staff.role,
          action: 'TABLE_CREATED',
          entityType: 'TABLE',
          entityId: created.id,
          afterSummary: `Added table ${created.tableNumber} (${created.displayName})`,
          createdAt: now,
        });
        return { status: 201, body: { table: created } };
      });
      if (outcome.status === 201 && 'table' in outcome.body && outcome.body.table) {
        broadcastRealtimeEvent({
          type: 'TABLE_UPDATED',
          restaurantId: staff.restaurantId,
          tableId: outcome.body.table.id,
          payload: { tableId: outcome.body.table.id },
          timestamp: new Date().toISOString(),
        });
      }
      res.status(outcome.status).json(outcome.body);
    },
  );

  // Update public QR base URL used for scannable table QR codes (must precede :tableId route)
  const qrBaseUrlSchema = z.object({
    publicQrBaseUrl: z
      .string()
      .trim()
      .max(300)
      .refine((v) => v === '' || /^https?:\/\/[^/\s]+/i.test(v), {
        message: 'Enter a valid URL starting with http:// or https://, or leave blank for auto.',
      }),
  });

  router.patch(
    '/admin/tables/qr-base-url',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const parsed = qrBaseUrlSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid QR base URL.' });
        return;
      }
      const cleaned = parsed.data.publicQrBaseUrl.replace(/\/+$/, '');
      const outcome = await dbRepo.transaction((db) => {
        const restaurant = db.restaurants.find((r) => r.id === staff.restaurantId);
        if (!restaurant) return { status: 404, body: { error: 'Restaurant not found.' } };
        const now = new Date().toISOString();
        restaurant.settings.publicQrBaseUrl = cleaned || undefined;
        restaurant.updatedAt = now;
        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: staff.restaurantId,
          actorUid: staff.id,
          actorName: staff.displayName,
          actorRole: staff.role,
          action: 'QR_BASE_URL_UPDATED',
          entityType: 'RESTAURANT',
          entityId: restaurant.id,
          afterSummary: cleaned ? `Public QR URL set to ${cleaned}` : 'Public QR URL reset to automatic',
          createdAt: now,
        });
        return {
          status: 200,
          body: {
            restaurant,
            publicQrOrigin: resolvePublicQrOrigin(req, restaurant.settings.publicQrBaseUrl),
          },
        };
      });
      res.status(outcome.status).json(outcome.body);
    },
  );

  router.patch(
    '/admin/tables/:tableId',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const tableId = String(req.params.tableId);
      const outcome = await dbRepo.transaction((db) => {
        const table = db.tables.find(
          (t) => t.id === tableId && t.restaurantId === staff.restaurantId,
        );
        if (!table) return { status: 404, body: { error: 'Table not found.' } };
        if (typeof req.body?.displayName === 'string' && req.body.displayName.trim().length >= 1) {
          table.displayName = req.body.displayName.trim();
        }
        if (typeof req.body?.section === 'string' && req.body.section.trim().length >= 1) {
          table.section = req.body.section.trim();
        }
        const capNum = Number(req.body?.capacity);
        if (req.body?.capacity !== undefined && Number.isInteger(capNum) && capNum >= 1 && capNum <= 50) {
          table.capacity = capNum;
        }
        if (typeof req.body?.active === 'boolean') table.active = req.body.active;
        table.updatedAt = new Date().toISOString();
        return { status: 200, body: { table } };
      });
      if (outcome.status === 200) {
        broadcastRealtimeEvent({
          type: 'TABLE_UPDATED',
          restaurantId: staff.restaurantId,
          tableId,
          payload: { tableId },
          timestamp: new Date().toISOString(),
        });
      }
      res.status(outcome.status).json(outcome.body);
    },
  );

  router.post(
    '/admin/tables/:tableId/regenerate-qr',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const tableId = String(req.params.tableId);
      const outcome = await dbRepo.transaction((db) => {
        const table = db.tables.find(
          (t) => t.id === tableId && t.restaurantId === staff.restaurantId,
        );
        if (!table) return { status: 404, body: { error: 'Table not found.' } };
        const rawToken = generateOpaqueToken(18);
        const now = new Date().toISOString();
        table.qrTokenHash = hashQrToken(rawToken);
        table.qrPreviewToken = rawToken;
        table.qrVersion += 1;
        table.updatedAt = now;
        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: staff.restaurantId,
          actorUid: staff.id,
          actorName: staff.displayName,
          actorRole: staff.role,
          action: 'TABLE_QR_REGENERATED',
          entityType: 'TABLE',
          entityId: table.id,
          afterSummary: `${table.tableNumber} QR rotated to v${table.qrVersion}`,
          createdAt: now,
        });
        return { status: 200, body: { table } };
      });
      res.status(outcome.status).json(outcome.body);
    },
  );

  router.delete(
    '/admin/tables/:tableId',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const tableId = String(req.params.tableId);

      const outcome = await dbRepo.transaction((db) => {
        const table = db.tables.find(
          (t) => t.id === tableId && t.restaurantId === staff.restaurantId,
        );
        if (!table) return { status: 404, body: { error: 'Table not found.' } };

        const check = canDeleteTable({ tableId: table.id, sessions: db.tableSessions });
        if (!check.allowed) {
          return { status: 409, body: { error: check.reason } };
        }

        const now = new Date().toISOString();
        db.tables = db.tables.filter((t) => t.id !== table.id);
        db.staffOverrideCodes = db.staffOverrideCodes.filter((c) => c.tableId !== table.id);
        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: staff.restaurantId,
          actorUid: staff.id,
          actorName: staff.displayName,
          actorRole: staff.role,
          action: 'TABLE_DELETED',
          entityType: 'TABLE',
          entityId: table.id,
          beforeSummary: `${table.tableNumber} · ${table.displayName} (QR v${table.qrVersion})`,
          afterSummary: `Deleted table ${table.tableNumber} and revoked its QR code`,
          createdAt: now,
        });

        return {
          status: 200,
          body: {
            deleted: true,
            tableId: table.id,
            tableNumber: table.tableNumber,
          },
        };
      });

      if (outcome.status === 200) {
        broadcastRealtimeEvent({
          type: 'TABLE_UPDATED',
          restaurantId: staff.restaurantId,
          tableId,
          payload: { tableId, deleted: true },
          timestamp: new Date().toISOString(),
        });
      }

      res.status(outcome.status).json(outcome.body);
    },
  );

  router.post(
    '/admin/tables/clear-all',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const outcome = await dbRepo.transaction((db) => {
        const hasActiveSession = db.tableSessions.some(
          (s) =>
            s.restaurantId === staff.restaurantId &&
            s.status !== TableSessionStatus.CLOSED &&
            s.status !== TableSessionStatus.VOIDED,
        );
        if (hasActiveSession) {
          return {
            status: 409,
            body: {
              error:
                'Close or clear active table sessions before deleting all tables and QR codes.',
            },
          };
        }

        const deletedCount = db.tables.filter((t) => t.restaurantId === staff.restaurantId).length;
        db.tables = db.tables.filter((t) => t.restaurantId !== staff.restaurantId);
        db.staffOverrideCodes = db.staffOverrideCodes.filter(
          (c) => c.restaurantId !== staff.restaurantId,
        );

        const now = new Date().toISOString();
        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: staff.restaurantId,
          actorUid: staff.id,
          actorName: staff.displayName,
          actorRole: staff.role,
          action: 'TABLES_ALL_DELETED',
          entityType: 'TABLE',
          entityId: staff.restaurantId,
          afterSummary: `Deleted all ${deletedCount} tables and revoked all QR codes`,
          createdAt: now,
        });

        return {
          status: 200,
          body: {
            success: true,
            deletedCount,
            message: `Deleted all ${deletedCount} tables and revoked all QR codes.`,
          },
        };
      });

      if (outcome.status === 200) {
        broadcastRealtimeEvent({
          type: 'TABLE_UPDATED',
          restaurantId: staff.restaurantId,
          payload: { clearedAll: true },
          timestamp: new Date().toISOString(),
        });
      }

      res.status(outcome.status).json(outcome.body);
    },
  );


  // Customers Directory
  router.get(
    '/admin/customers',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER, StaffRole.CASHIER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const data = await dbRepo.read((db) => {
        let customers = db.customers.filter((c) => c.restaurantId === staff.restaurantId);
        if (q) {
          customers = customers.filter(
            (c) =>
              c.name.toLowerCase().includes(q) ||
              c.phone.toLowerCase().includes(q) ||
              c.normalizedPhone.includes(q),
          );
        }
        customers.sort((a, b) => b.lastVisitAt.localeCompare(a.lastVisitAt));
        return { customers };
      });
      res.json(data);
    },
  );

  // Staff Management
  router.get(
    '/admin/staff',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const staff = req.staff!;
      const members = await dbRepo.read((db) =>
        db.staff.filter((s) => s.restaurantId === staff.restaurantId).map(toPublicStaff),
      );
      res.json({ staff: members });
    },
  );

  const createStaffSchema = z.object({
    displayName: z.string().trim().min(2).max(80),
    email: z.string().trim().email(),
    phone: z.string().trim().max(20).optional(),
    role: z.nativeEnum(StaffRole),
    password: z.string().min(6).max(128),
  });

  router.post(
    '/admin/staff',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.staff!;
      const parsed = createStaffSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid name, email, role, and password (6+ chars) required.' });
        return;
      }
      if (parsed.data.role === StaffRole.OWNER && actor.role !== StaffRole.OWNER) {
        res.status(403).json({ error: 'Only an Owner can create another Owner account.' });
        return;
      }

      const outcome = await dbRepo.transaction((db) => {
        const email = parsed.data.email.toLowerCase();
        if (db.staff.some((s) => s.email === email)) {
          return { status: 409, body: { error: 'A staff account with this email already exists.' } };
        }
        const now = new Date().toISOString();
        const created: StaffUser = {
          id: `staff_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: actor.restaurantId,
          displayName: parsed.data.displayName,
          email,
          phone: parsed.data.phone,
          role: parsed.data.role,
          permissions: defaultPermissionsForRole(parsed.data.role),
          active: true,
          passwordHash: hashPassword(parsed.data.password),
          createdAt: now,
          updatedAt: now,
        };
        db.staff.push(created);
        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: actor.restaurantId,
          actorUid: actor.id,
          actorName: actor.displayName,
          actorRole: actor.role,
          action: 'STAFF_MEMBER_CREATED',
          entityType: 'STAFF',
          entityId: created.id,
          afterSummary: `${created.displayName} (${created.role})`,
          createdAt: now,
        });
        return { status: 201, body: { staff: toPublicStaff(created) } };
      });
      res.status(outcome.status).json(outcome.body);
    },
  );

  const updateStaffSchema = z.object({
    displayName: z.string().trim().min(2, 'Name must be at least 2 characters.').max(80).optional(),
    email: z.string().trim().email('Enter a valid email address.').optional(),
    phone: z.string().trim().max(20).optional(),
    role: z.nativeEnum(StaffRole).optional(),
    password: z.string().min(6, 'Password must be at least 6 characters.').max(128).optional(),
    active: z.boolean().optional(),
    permissions: z
      .object({
        canRecordCash: z.boolean().optional(),
        canApplyDiscount: z.boolean().optional(),
        canVoidBill: z.boolean().optional(),
        canRefund: z.boolean().optional(),
        canManageMenu: z.boolean().optional(),
        canManageTables: z.boolean().optional(),
        canManageStaff: z.boolean().optional(),
        canViewReports: z.boolean().optional(),
      })
      .optional(),
  });

  router.patch(
    '/admin/staff/:staffId',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.staff!;
      const staffId = String(req.params.staffId);
      const parsed = updateStaffSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Invalid staff update payload.',
        });
        return;
      }

      const outcome = await dbRepo.transaction((db) => {
        const member = db.staff.find(
          (s) => s.id === staffId && s.restaurantId === actor.restaurantId,
        );
        if (!member) return { status: 404, body: { error: 'Staff member not found.' } };

        if (member.role === StaffRole.OWNER && actor.role !== StaffRole.OWNER) {
          return { status: 403, body: { error: 'Only an Owner can edit an Owner account.' } };
        }
        if (parsed.data.role === StaffRole.OWNER && actor.role !== StaffRole.OWNER) {
          return { status: 403, body: { error: 'Only an Owner can assign the Owner role.' } };
        }
        if (member.id === actor.id && parsed.data.active === false) {
          return { status: 400, body: { error: 'You cannot deactivate your own account.' } };
        }
        if (member.id === actor.id && parsed.data.role && parsed.data.role !== member.role) {
          return { status: 400, body: { error: 'You cannot change your own role while signed in.' } };
        }

        if (parsed.data.email) {
          const nextEmail = parsed.data.email.toLowerCase();
          if (db.staff.some((s) => s.email === nextEmail && s.id !== member.id)) {
            return { status: 409, body: { error: 'This email is already assigned to another staff account.' } };
          }
          member.email = nextEmail;
        }
        if (parsed.data.displayName !== undefined) {
          member.displayName = parsed.data.displayName;
        }
        if (parsed.data.phone !== undefined) {
          member.phone = parsed.data.phone || undefined;
        }
        if (parsed.data.role && parsed.data.role !== member.role) {
          member.role = parsed.data.role;
          member.permissions = defaultPermissionsForRole(member.role);
        }
        if (parsed.data.permissions) {
          member.permissions = { ...member.permissions, ...parsed.data.permissions };
        }
        if (parsed.data.password) {
          member.passwordHash = hashPassword(parsed.data.password);
        }
        if (typeof parsed.data.active === 'boolean') {
          member.active = parsed.data.active;
        }

        member.updatedAt = new Date().toISOString();

        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: actor.restaurantId,
          actorUid: actor.id,
          actorName: actor.displayName,
          actorRole: actor.role,
          action: 'STAFF_MEMBER_UPDATED',
          entityType: 'STAFF',
          entityId: member.id,
          afterSummary: `${member.displayName} · ${member.role} · active=${member.active}`,
          createdAt: member.updatedAt,
        });
        return { status: 200, body: { staff: toPublicStaff(member) } };
      });
      res.status(outcome.status).json(outcome.body);
    },
  );

  router.delete(
    '/admin/staff/:staffId',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.staff!;
      const staffId = String(req.params.staffId);
      const outcome = await dbRepo.transaction((db) => {
        const member = db.staff.find(
          (s) => s.id === staffId && s.restaurantId === actor.restaurantId,
        );
        if (!member) return { status: 404, body: { error: 'Staff member not found.' } };
        if (member.id === actor.id) {
          return { status: 400, body: { error: 'You cannot delete your own active account.' } };
        }
        if (member.role === StaffRole.OWNER) {
          if (actor.role !== StaffRole.OWNER) {
            return { status: 403, body: { error: 'Only an Owner can delete an Owner account.' } };
          }
          const activeOwnersCount = db.staff.filter(
            (s) => s.restaurantId === actor.restaurantId && s.role === StaffRole.OWNER && s.active,
          ).length;
          if (activeOwnersCount <= 1) {
            return { status: 409, body: { error: 'Cannot delete the only active Owner account.' } };
          }
        }

        db.staff = db.staff.filter((s) => s.id !== member.id);
        const now = new Date().toISOString();
        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: actor.restaurantId,
          actorUid: actor.id,
          actorName: actor.displayName,
          actorRole: actor.role,
          action: 'STAFF_MEMBER_DELETED',
          entityType: 'STAFF',
          entityId: member.id,
          beforeSummary: `${member.displayName} (${member.role})`,
          afterSummary: `Deleted staff account ${member.email}`,
          createdAt: now,
        });
        return { status: 200, body: { deleted: true, staffId: member.id } };
      });
      res.status(outcome.status).json(outcome.body);
    },
  );

  // Settings (Owner only)
  router.patch(
    '/admin/settings',
    requireStaffAuth([StaffRole.OWNER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.staff!;
      const outcome = await dbRepo.transaction((db) => {
        const restaurant = db.restaurants.find((r) => r.id === actor.restaurantId);
        if (!restaurant) return { status: 404, body: { error: 'Restaurant not found.' } };

        const b = req.body ?? {};
        if (typeof b.name === 'string') restaurant.name = b.name.trim();
        if (typeof b.tagline === 'string') restaurant.tagline = b.tagline.trim();
        if (typeof b.address === 'string') restaurant.address = b.address.trim();
        if (typeof b.phone === 'string') restaurant.phone = b.phone.trim();
        if (typeof b.email === 'string') restaurant.email = b.email.trim();
        if (typeof b.gstin === 'string') restaurant.gstin = b.gstin.trim();
        if (typeof b.isOpen === 'boolean') restaurant.isOpen = b.isOpen;
        if (typeof b.acceptingOrders === 'boolean') restaurant.acceptingOrders = b.acceptingOrders;
        if (b.settings && typeof b.settings === 'object') {
          const nextVpa =
            typeof b.settings.directUpiVpa === 'string'
              ? b.settings.directUpiVpa.trim()
              : restaurant.settings.directUpiVpa;
          if (nextVpa && !isValidUpiVpa(nextVpa)) {
            return {
              status: 400,
              body: { error: 'Enter a valid Direct UPI ID (e.g. restaurant@okicici) or leave it blank.' },
            };
          }
          const nextQrUrl =
            typeof b.settings.publicQrBaseUrl === 'string'
              ? b.settings.publicQrBaseUrl.trim().replace(/\/+$/, '')
              : restaurant.settings.publicQrBaseUrl;
          if (nextQrUrl && !/^https?:\/\/[^/\s]+/i.test(nextQrUrl)) {
            return {
              status: 400,
              body: { error: 'Public QR Base URL must start with http:// or https://.' },
            };
          }
          restaurant.settings = {
            ...restaurant.settings,
            ...b.settings,
            directUpiVpa: nextVpa || '',
            publicQrBaseUrl: nextQrUrl || undefined,
            serviceCharge: b.settings.serviceCharge
              ? { ...restaurant.settings.serviceCharge, ...b.settings.serviceCharge }
              : restaurant.settings.serviceCharge,
            geofence: b.settings.geofence
              ? { ...restaurant.settings.geofence, ...b.settings.geofence }
              : restaurant.settings.geofence,
          };
        }
        const now = new Date().toISOString();
        restaurant.updatedAt = now;
        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: actor.restaurantId,
          actorUid: actor.id,
          actorName: actor.displayName,
          actorRole: actor.role,
          action: 'RESTAURANT_SETTINGS_UPDATED',
          entityType: 'RESTAURANT',
          entityId: restaurant.id,
          afterSummary: 'Updated restaurant profile, taxes, or geofence configuration',
          createdAt: now,
        });
        return { status: 200, body: { restaurant } };
      });
      res.status(outcome.status).json(outcome.body);
    },
  );

  // Reports & CSV Export
  router.get(
    '/admin/reports',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER, StaffRole.CASHIER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.staff!;
      if (!actor.permissions.canViewReports && actor.role !== StaffRole.OWNER) {
        res.status(403).json({ error: 'Not authorized to view financial reports.' });
        return;
      }

      const now = new Date();
      const defaultFrom = new Date(now.getTime() - 30 * 86400_000).toISOString();
      const fromIso = typeof req.query.from === 'string' && req.query.from ? new Date(req.query.from).toISOString() : defaultFrom;
      const toIso = typeof req.query.to === 'string' && req.query.to ? new Date(req.query.to).toISOString() : new Date(now.getTime() + 86400_000).toISOString();

      const report: ReportSummary = await dbRepo.read((db) => {
        const inRange = (iso: string) => iso >= fromIso && iso <= toIso;

        const orders = db.orders.filter((o) => o.restaurantId === actor.restaurantId && inRange(o.createdAt));
        const bills = db.bills.filter(
          (b) =>
            b.restaurantId === actor.restaurantId &&
            b.status !== BillStatus.VOID &&
            b.status !== BillStatus.CANCELLED &&
            inRange(b.issuedAt),
        );
        const payments = db.payments.filter(
          (p) => p.restaurantId === actor.restaurantId && inRange(p.createdAt),
        );

        const ordersCancelledOrVoided = orders.filter(
          (o) => o.status === OrderStatus.CANCELLED || o.status === OrderStatus.VOIDED,
        ).length;

        const grossBillValuePaise = bills.reduce((a, b) => a + b.grandTotalPaise, 0);
        const digitalCollectedPaise = payments
          .filter((p) => p.method !== PaymentMethod.CASH && p.status === PaymentStatus.SUCCEEDED)
          .reduce((a, p) => a + p.amountPaise, 0);
        const cashCollectedPaise = payments
          .filter((p) => p.method === PaymentMethod.CASH && p.status === PaymentStatus.CASH_RECORDED)
          .reduce((a, p) => a + p.amountPaise, 0);
        const refundsPaise = payments.reduce((a, p) => a + (p.refundAmountPaise || 0), 0);
        const totalCollectedIncomePaise = digitalCollectedPaise + cashCollectedPaise;
        const netCollectionsPaise = totalCollectedIncomePaise - refundsPaise;
        const pendingBillAmountPaise = bills
          .filter((b) => b.status === BillStatus.ISSUED)
          .reduce((a, b) => a + b.grandTotalPaise, 0);

        const taxMap = new Map<string, number>();
        for (const b of bills) {
          for (const t of b.taxLines) {
            taxMap.set(t.name, (taxMap.get(t.name) ?? 0) + t.taxAmountPaise);
          }
        }
        const taxBreakdown = Array.from(taxMap.entries()).map(([name, amountPaise]) => ({
          name,
          amountPaise,
        }));

        const itemMap = new Map<string, { name: string; quantity: number; revenuePaise: number }>();
        const dailyMap = new Map<string, { date: string; grossPaise: number; collectedPaise: number; ordersCount: number }>();

        for (const o of orders) {
          const day = o.createdAt.slice(0, 10);
          const d = dailyMap.get(day) ?? { date: day, grossPaise: 0, collectedPaise: 0, ordersCount: 0 };
          d.ordersCount += 1;
          dailyMap.set(day, d);
          if (o.status === OrderStatus.CANCELLED || o.status === OrderStatus.VOIDED) continue;
          for (const li of o.items) {
            const it = itemMap.get(li.nameSnapshot) ?? { name: li.nameSnapshot, quantity: 0, revenuePaise: 0 };
            it.quantity += li.quantity;
            it.revenuePaise += li.lineSubtotalPaise;
            itemMap.set(li.nameSnapshot, it);
          }
        }

        for (const b of bills) {
          const day = b.issuedAt.slice(0, 10);
          const d = dailyMap.get(day) ?? { date: day, grossPaise: 0, collectedPaise: 0, ordersCount: 0 };
          d.grossPaise += b.grandTotalPaise;
          dailyMap.set(day, d);
        }

        for (const p of payments) {
          if (
            p.status === PaymentStatus.SUCCEEDED ||
            p.status === PaymentStatus.CASH_RECORDED
          ) {
            const day = (p.paidAt || p.createdAt).slice(0, 10);
            const d = dailyMap.get(day) ?? { date: day, grossPaise: 0, collectedPaise: 0, ordersCount: 0 };
            d.collectedPaise += p.amountPaise - (p.refundAmountPaise || 0);
            dailyMap.set(day, d);
          }
        }

        const paidBills = bills.filter((b) => b.status === BillStatus.PAID);

        return {
          from: fromIso,
          to: toIso,
          ordersPlaced: orders.length,
          ordersCancelledOrVoided,
          billsIssuedCount: bills.length,
          billsPaidCount: paidBills.length,
          grossBillValuePaise,
          digitalCollectedPaise,
          cashCollectedPaise,
          totalCollectedIncomePaise,
          pendingBillAmountPaise,
          discountsPaise: bills.reduce((a, b) => a + b.discountPaise, 0),
          serviceChargesPaise: bills.reduce((a, b) => a + b.serviceChargePaise, 0),
          taxTotalPaise: bills.reduce((a, b) => a + b.totalTaxPaise, 0),
          taxBreakdown,
          refundsPaise,
          netCollectionsPaise,
          averageBillValuePaise: bills.length > 0 ? Math.round(grossBillValuePaise / bills.length) : 0,
          topItems: Array.from(itemMap.values()).sort((a, b) => b.revenuePaise - a.revenuePaise).slice(0, 10),
          dailySeries: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
        };
      });

      if (req.query.format === 'csv') {
        const lines = [
          'Date,Orders Placed,Gross Bill Value (INR),Collected Income (INR)',
          ...report.dailySeries.map(
            (d) =>
              `${d.date},${d.ordersCount},${(d.grossPaise / 100).toFixed(2)},${(d.collectedPaise / 100).toFixed(2)}`,
          ),
        ];
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="restaurant-sales-report.csv"');
        res.send(lines.join('\n'));
        return;
      }

      res.json({ report });
    },
  );

  // Audit Logs (Owner / Manager)
  router.get(
    '/admin/audit-logs',
    requireStaffAuth([StaffRole.OWNER, StaffRole.MANAGER]),
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.staff!;
      const logs = await dbRepo.read((db) =>
        db.auditLogs
          .filter((l) => l.restaurantId === actor.restaurantId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, 200),
      );
      res.json({ logs });
    },
  );

  return router;
}
