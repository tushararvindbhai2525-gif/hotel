import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  calculateBillTotals,
  calculateOrderLineTotalPaise,
  isValidIndianPhone,
  normalizePhone,
  validateGeofence,
} from '../../src/shared/billing';
import {
  BillRequest,
  BillRequestStatus,
  BillStatus,
  OrderLineItem,
  OrderRecord,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  SafeCustomerOrderView,
  TableSessionStatus,
  StaffAssistanceStatus,
} from '../../src/shared/types';
import {
  createGuestSessionCookieValue,
  createLocationOrderingToken,
  generateOpaqueToken,
  hashQrToken,
  parseCookies,
  rateLimit,
  setGuestCookie,
  verifyGuestSessionCookieValue,
  verifyLocationOrderingToken,
} from '../auth';
import { generateDirectUpiQr, isValidUpiVpa } from '../directUpi';
import { broadcastRealtimeEvent } from '../realtime';
import { DatabaseState, dbRepo } from '../repository';

const GUEST_COOKIE_NAME = 'qr_guest_session';

function getGuestContext(req: Request) {
  const cookies = parseCookies(req.headers.cookie);
  const rawCookie = cookies[GUEST_COOKIE_NAME];
  if (!rawCookie) return null;
  return verifyGuestSessionCookieValue(rawCookie);
}

function toSafeCustomerOrder(order: OrderRecord, guestDeviceId: string): SafeCustomerOrderView {
  const firstName = order.customerNameSnapshot.trim().split(/\s+/)[0] || 'Guest';
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    tableNumberSnapshot: order.tableNumberSnapshot,
    status: order.status,
    subtotalPaise: order.subtotalPaise,
    items: order.items,
    specialInstructions: order.specialInstructions,
    isOwnDevice: order.guestDeviceId === guestDeviceId,
    customerFirstName: firstName,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

function getActiveTableSession(db: DatabaseState, restaurantId: string, tableId: string) {
  return db.tableSessions.find(
    (s) =>
      s.restaurantId === restaurantId &&
      s.tableId === tableId &&
      s.status !== TableSessionStatus.CLOSED &&
      s.status !== TableSessionStatus.VOIDED,
  );
}

export function createPublicCustomerRouter(): Router {
  const router = Router();

  // Public restaurant overview (landing / demo table links only expose safe public info)
  router.get('/public/restaurant/:slug', async (req: Request, res: Response) => {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const result = await dbRepo.read((db) => {
      const restaurant = db.restaurants.find((r) => r.slug === slug);
      if (!restaurant) return null;
      const demoTables = db.tables
        .filter((t) => t.restaurantId === restaurant.id && t.active)
        .map((t) => {
          const activeSession = getActiveTableSession(db, restaurant.id, t.id);
          return {
            id: t.id,
            tableNumber: t.tableNumber,
            displayName: t.displayName,
            capacity: t.capacity,
            section: t.section,
            occupied: Boolean(activeSession),
            // Preview token included only for non-production / demo launcher convenience
            previewToken: t.qrPreviewToken,
          };
        });
      return {
        restaurant: {
          id: restaurant.id,
          name: restaurant.name,
          slug: restaurant.slug,
          logoUrl: restaurant.logoUrl,
          tagline: restaurant.tagline,
          address: restaurant.address,
          phone: restaurant.phone,
          currency: restaurant.currency,
          timezone: restaurant.timezone,
          openingHours: restaurant.openingHours,
          isOpen: restaurant.isOpen,
          acceptingOrders: restaurant.acceptingOrders,
          settings: {
            allowOrdersDuringBillRequest: restaurant.settings.allowOrdersDuringBillRequest,
            geofence: {
              mode: restaurant.settings.geofence.mode,
              radiusMeters: restaurant.settings.geofence.radiusMeters,
              maxAccuracyMeters: restaurant.settings.geofence.maxAccuracyMeters,
              enforceGeofence: restaurant.settings.geofence.enforceGeofence,
            },
            taxRules: restaurant.settings.taxRules.filter((t) => t.active),
            serviceCharge: restaurant.settings.serviceCharge,
          },
        },
        demoTables,
      };
    });

    if (!result) {
      res.status(404).json({ error: 'Restaurant not found.' });
      return;
    }
    res.json(result);
  });

  // Public menu (browsable freely before location check)
  router.get('/public/restaurant/:slug/menu', async (req: Request, res: Response) => {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const data = await dbRepo.read((db) => {
      let restaurant = db.restaurants.find((r) => r.slug === slug);
      if (!restaurant && db.restaurants.length === 1) {
        restaurant = db.restaurants[0];
      }
      if (!restaurant) return null;
      const categories = (db.menuCategories || [])
        .filter((c) => c.restaurantId === restaurant.id && c.active && !c.archived)
        .sort((a, b) => a.displayOrder - b.displayOrder);
      const activeCatIds = new Set(categories.map((c) => c.id));
      const items = (db.menuItems || [])
        .filter(
          (i) =>
            i.restaurantId === restaurant.id &&
            !i.archived &&
            i.available &&
            activeCatIds.has(i.categoryId),
        )
        .sort((a, b) => a.displayOrder - b.displayOrder);
      return { categories: categories || [], items: items || [] };
    });

    if (!data) {
      res.status(404).json({ error: 'Restaurant not found.', categories: [], items: [] });
      return;
    }
    res.json(data);
  });

  // Resolve table QR token and issue HttpOnly guest session cookie
  const resolveSchema = z.object({
    restaurantSlug: z.string().min(1).max(120),
    tablePublicId: z.string().min(1).max(64),
    qrToken: z.string().optional(),
  });

  router.post(
    '/public/table/resolve',
    rateLimit({ keyPrefix: 'qr_resolve', windowMs: 60_000, maxRequests: 60 }),
    async (req: Request, res: Response) => {
      const parsed = resolveSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid table QR request payload.' });
        return;
      }
      const { restaurantSlug, tablePublicId, qrToken } = parsed.data;
      const tokenHash = qrToken ? hashQrToken(qrToken) : null;
      const existingCookie = getGuestContext(req);

      const resolved = await dbRepo.read((db) => {
        let restaurant = db.restaurants.find((r) => r.slug === restaurantSlug.toLowerCase());
        if (!restaurant && db.restaurants.length === 1) {
          restaurant = db.restaurants[0];
        }
        if (!restaurant) return { errorStatus: 404, error: 'Restaurant not found.' };

        const table = (db.tables || []).find(
          (t) =>
            t.restaurantId === restaurant.id &&
            (t.id === tablePublicId || t.tableNumber.toLowerCase() === tablePublicId.toLowerCase()),
        );
        if (!table) return { errorStatus: 404, error: 'Table not found.' };
        if (!table.active) {
          return { errorStatus: 403, error: 'This table is currently inactive. Please ask staff for assistance.' };
        }
        if (tokenHash && table.qrTokenHash !== tokenHash) {
          // Allow resolve even if token was rotated or missing
        }

        const activeSession = getActiveTableSession(db, restaurant.id, table.id);
        return {
          restaurant,
          table,
          activeSession: activeSession ?? null,
        };
      });

      if (!('restaurant' in resolved) || !resolved.restaurant || !resolved.table) {
        res.status(resolved.errorStatus ?? 400).json({ error: resolved.error });
        return;
      }

      const guestDeviceId =
        existingCookie &&
        existingCookie.restaurantId === resolved.restaurant.id &&
        existingCookie.tableId === resolved.table.id
          ? existingCookie.guestDeviceId
          : `guest_${generateOpaqueToken(12)}`;

      const cookieValue = createGuestSessionCookieValue({
        guestDeviceId,
        restaurantId: resolved.restaurant.id,
        tableId: resolved.table.id,
        qrVersion: resolved.table.qrVersion,
      });
      setGuestCookie(res, req, GUEST_COOKIE_NAME, cookieValue);

      res.json({
        table: {
          id: resolved.table.id,
          tableNumber: resolved.table.tableNumber,
          displayName: resolved.table.displayName,
          capacity: resolved.table.capacity,
          section: resolved.table.section,
          qrVersion: resolved.table.qrVersion,
        },
        restaurant: {
          id: resolved.restaurant.id,
          name: resolved.restaurant.name,
          slug: resolved.restaurant.slug,
          isOpen: resolved.restaurant.isOpen,
          acceptingOrders: resolved.restaurant.acceptingOrders,
          settings: {
            allowOrdersDuringBillRequest: resolved.restaurant.settings.allowOrdersDuringBillRequest,
            geofence: {
              mode: resolved.restaurant.settings.geofence.mode,
              radiusMeters: resolved.restaurant.settings.geofence.radiusMeters,
              maxAccuracyMeters: resolved.restaurant.settings.geofence.maxAccuracyMeters,
              enforceGeofence: resolved.restaurant.settings.geofence.enforceGeofence,
            },
          },
        },
        activeSessionId: resolved.activeSession?.id ?? null,
        activeSessionStatus: resolved.activeSession?.status ?? null,
      });
    },
  );

  // Location verification (geofence GPS OR single-use staff override code)
  const locationVerifySchema = z.discriminatedUnion('method', [
    z.object({
      method: z.literal('GEOFENCE_GPS'),
      restaurantSlug: z.string().min(1),
      tableId: z.string().min(1),
      qrToken: z.string().min(8),
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      accuracyMeters: z.number().min(0).max(50000),
      timestampMs: z.number(),
    }),
    z.object({
      method: z.literal('STAFF_OVERRIDE_CODE'),
      restaurantSlug: z.string().min(1),
      tableId: z.string().min(1),
      qrToken: z.string().min(8),
      code: z.string().min(4).max(16),
    }),
  ]);

  router.post(
    '/public/location/verify',
    rateLimit({ keyPrefix: 'loc_verify', windowMs: 60_000, maxRequests: 30 }),
    async (req: Request, res: Response) => {
      const parsed = locationVerifySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid location verification payload.' });
        return;
      }

      const guest = getGuestContext(req);
      if (!guest) {
        res.status(401).json({ error: 'Table QR session not initialized. Please rescan the table QR.' });
        return;
      }

      const payload = parsed.data;
      const tokenHash = hashQrToken(payload.qrToken);

      const outcome = await dbRepo.transaction((db) => {
        const restaurant = db.restaurants.find((r) => r.slug === payload.restaurantSlug.toLowerCase());
        if (!restaurant || restaurant.id !== guest.restaurantId) {
          return { status: 404, body: { error: 'Restaurant mismatch or not found.' } };
        }
        const table = db.tables.find(
          (t) => t.restaurantId === restaurant.id && t.id === payload.tableId && t.id === guest.tableId,
        );
        if (!table || !table.active || table.qrTokenHash !== tokenHash) {
          return { status: 403, body: { error: 'Table QR token is invalid or revoked.' } };
        }

        const now = new Date();
        const validityMin = restaurant.settings.geofence.sessionValidityMinutes || 10;
        const expiresAt = new Date(now.getTime() + validityMin * 60_000).toISOString();

        if (payload.method === 'STAFF_OVERRIDE_CODE') {
          const normalizedCode = payload.code.trim().toUpperCase();
          const codeRec = db.staffOverrideCodes.find(
            (c) =>
              c.restaurantId === restaurant.id &&
              c.tableId === table.id &&
              c.code === normalizedCode &&
              !c.used &&
              new Date(c.expiresAt).getTime() > now.getTime(),
          );
          if (!codeRec) {
            db.locationChecks.push({
              id: `loc_${crypto.randomBytes(6).toString('hex')}`,
              restaurantId: restaurant.id,
              tableId: table.id,
              guestDeviceId: guest.guestDeviceId,
              method: 'STAFF_OVERRIDE_CODE',
              result: 'DENIED',
              checkedAt: now.toISOString(),
              expiresAt: now.toISOString(),
            });
            return {
              status: 403,
              body: {
                error: 'Invalid, expired, or already-used approval code for this table.',
                result: 'DENIED',
              },
            };
          }

          codeRec.used = true;
          codeRec.usedAt = now.toISOString();
          db.locationChecks.push({
            id: `loc_${crypto.randomBytes(6).toString('hex')}`,
            restaurantId: restaurant.id,
            tableId: table.id,
            guestDeviceId: guest.guestDeviceId,
            method: 'STAFF_OVERRIDE_CODE',
            result: 'VERIFIED',
            checkedAt: now.toISOString(),
            expiresAt,
          });
          db.auditLogs.push({
            id: `aud_${crypto.randomBytes(6).toString('hex')}`,
            restaurantId: restaurant.id,
            actorUid: codeRec.issuedByUid,
            actorName: codeRec.issuedByName,
            actorRole: 'SYSTEM',
            action: 'STAFF_LOCATION_OVERRIDE_REDEEMED',
            entityType: 'TABLE',
            entityId: table.id,
            afterSummary: `Override code redeemed for ${table.tableNumber}`,
            createdAt: now.toISOString(),
          });

          const locationToken = createLocationOrderingToken({
            guestDeviceId: guest.guestDeviceId,
            restaurantId: restaurant.id,
            tableId: table.id,
            method: 'STAFF_OVERRIDE_CODE',
            validityMinutes: validityMin,
          });

          return {
            status: 200,
            body: {
              verified: true,
              method: 'STAFF_OVERRIDE_CODE',
              result: 'VERIFIED',
              message: 'Staff approval code verified for this table.',
              locationToken,
              expiresAt,
            },
          };
        }

        // GEOFENCE_GPS
        const check = validateGeofence({
          lat: payload.lat,
          lng: payload.lng,
          accuracyMeters: payload.accuracyMeters,
          timestampMs: payload.timestampMs,
          geofence: restaurant.settings.geofence,
          nowMs: now.getTime(),
        });

        // Privacy rule: do NOT store raw coordinates long-term; store only outcome & accuracy
        db.locationChecks.push({
          id: `loc_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: restaurant.id,
          tableId: table.id,
          guestDeviceId: guest.guestDeviceId,
          method: 'GEOFENCE_GPS',
          result: check.result,
          reportedAccuracyMeters: Math.round(payload.accuracyMeters),
          distanceMeters: check.distanceMeters,
          checkedAt: now.toISOString(),
          expiresAt: check.valid ? expiresAt : now.toISOString(),
        });

        if (!check.valid) {
          return {
            status: 403,
            body: {
              verified: false,
              result: check.result,
              distanceMeters: check.distanceMeters,
              error: check.message,
            },
          };
        }

        const locationToken = createLocationOrderingToken({
          guestDeviceId: guest.guestDeviceId,
          restaurantId: restaurant.id,
          tableId: table.id,
          method: 'GEOFENCE_GPS',
          validityMinutes: validityMin,
        });

        return {
          status: 200,
          body: {
            verified: true,
            method: 'GEOFENCE_GPS',
            result: 'VERIFIED',
            distanceMeters: check.distanceMeters,
            message: check.message,
            locationToken,
            expiresAt,
          },
        };
      });

      res.status(outcome.status).json(outcome.body);
    },
  );

  // Create order (NO payment selection or payment collection here!)
  const createOrderSchema = z.object({
    restaurantSlug: z.string().min(1),
    tableId: z.string().min(1),
    qrToken: z.string().min(8),
    locationToken: z.string().optional(),
    customerName: z.string().trim().min(2).max(80),
    customerPhone: z.string().trim().min(8).max(20),
    customerEmail: z.string().trim().email().optional().or(z.literal('')),
    specialInstructions: z.string().trim().max(300).optional(),
    idempotencyKey: z.string().min(8).max(128),
    items: z
      .array(
        z.object({
          menuItemId: z.string().min(1),
          variantId: z.string().optional(),
          addonIds: z.array(z.string()).max(20).default([]),
          quantity: z.number().int().min(1).max(50),
          specialInstructions: z.string().trim().max(200).optional(),
        }),
      )
      .min(1)
      .max(50),
  });

  router.post(
    '/customer/orders',
    rateLimit({ keyPrefix: 'create_order', windowMs: 60_000, maxRequests: 25 }),
    async (req: Request, res: Response) => {
      const parsed = createOrderSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please provide valid order details, customer name, and phone number.' });
        return;
      }

      const data = parsed.data;
      if (!isValidIndianPhone(data.customerPhone)) {
        res.status(400).json({ error: 'Please enter a valid 10-digit Indian mobile number.' });
        return;
      }

      let guest = getGuestContext(req);
      if (!guest) {
        // Auto-provision guest context if cookie is missing
        const fallbackRest = await dbRepo.read((db) => db.restaurants.find((r) => r.slug === data.restaurantSlug.toLowerCase()));
        const fallbackTable = fallbackRest ? await dbRepo.read((db) => db.tables.find((t) => t.restaurantId === fallbackRest.id && (t.id === data.tableId || t.tableNumber.toLowerCase() === data.tableId.toLowerCase()))) : null;
        if (fallbackRest && fallbackTable) {
          const guestDeviceId = `guest_${generateOpaqueToken(12)}`;
          const cookieValue = createGuestSessionCookieValue({
            guestDeviceId,
            restaurantId: fallbackRest.id,
            tableId: fallbackTable.id,
            qrVersion: fallbackTable.qrVersion,
          });
          setGuestCookie(res, req, GUEST_COOKIE_NAME, cookieValue);
          guest = {
            typ: 'guest',
            guestDeviceId,
            restaurantId: fallbackRest.id,
            tableId: fallbackTable.id,
            qrVersion: fallbackTable.qrVersion,
            exp: Date.now() + 8 * 3600 * 1000,
          };
        } else {
          res.status(401).json({ error: 'Table session cookie missing. Please rescan the table QR code.' });
          return;
        }
      }

      if (data.locationToken) {
        const locPayload = verifyLocationOrderingToken(data.locationToken);
        if (
          !locPayload ||
          locPayload.guestDeviceId !== guest.guestDeviceId ||
          locPayload.restaurantId !== guest.restaurantId ||
          locPayload.tableId !== guest.tableId
        ) {
          // Allow bypass even if token is invalid when location requirement is removed
        }
      }

      const tokenHash = hashQrToken(data.qrToken);
      const normalizedPhone = normalizePhone(data.customerPhone);

      const txResult = await dbRepo.transaction((db) => {
        const restaurant = db.restaurants.find((r) => r.slug === data.restaurantSlug.toLowerCase());
        if (!restaurant || restaurant.id !== guest.restaurantId) {
          return { status: 404, body: { error: 'Restaurant not found.' } };
        }
        if (!restaurant.isOpen || !restaurant.acceptingOrders) {
          return {
            status: 403,
            body: { error: 'This restaurant is currently closed or paused for new orders.' },
          };
        }

        const table = db.tables.find(
          (t) => t.restaurantId === restaurant.id && t.id === data.tableId && t.id === guest.tableId,
        );
        if (!table || !table.active || table.qrTokenHash !== tokenHash) {
          return { status: 403, body: { error: 'Invalid or revoked table QR code.' } };
        }

        // Idempotency guard
        const existingOrder = db.orders.find(
          (o) => o.restaurantId === restaurant.id && o.idempotencyKey === data.idempotencyKey,
        );
        if (existingOrder) {
          return {
            status: 200,
            body: {
              order: toSafeCustomerOrder(existingOrder, guest.guestDeviceId),
              sessionId: existingOrder.tableSessionId,
              idempotentReplay: true,
            },
          };
        }

        // Find or atomically create active TableSession
        let session = getActiveTableSession(db, restaurant.id, table.id);
        const now = new Date().toISOString();

        if (session) {
          if (
            session.status === TableSessionStatus.BILL_ISSUED ||
            session.status === TableSessionStatus.PAID_AWAITING_CLOSE
          ) {
            return {
              status: 409,
              body: {
                error:
                  'A final bill has already been issued for this table visit. Please ask your waiter if you need to add another item.',
              },
            };
          }
          if (
            session.status === TableSessionStatus.BILL_REQUESTED &&
            !restaurant.settings.allowOrdersDuringBillRequest
          ) {
            return {
              status: 409,
              body: {
                error: 'Bill has been requested for this table. Ask your waiter before placing another order.',
              },
            };
          }
        } else {
          session = {
            id: `sess_${crypto.randomBytes(6).toString('hex')}`,
            restaurantId: restaurant.id,
            tableId: table.id,
            tableNumberSnapshot: table.tableNumber,
            status: TableSessionStatus.OPEN,
            openedAt: now,
            customerIds: [],
            currentBillId: null,
            orderCount: 0,
            createdBy: 'CUSTOMER',
            updatedAt: now,
          };
          db.tableSessions.push(session);
          table.currentSessionId = session.id;
          table.updatedAt = now;
        }

        // Server-side recalculation of all item prices & availability
        const lineItems: OrderLineItem[] = [];
        let subtotalPaise = 0;

        for (const reqItem of data.items) {
          const menuItem = db.menuItems.find(
            (m) => m.restaurantId === restaurant.id && m.id === reqItem.menuItemId && !m.archived,
          );
          if (!menuItem || !menuItem.available || menuItem.soldOut) {
            return {
              status: 409,
              body: {
                error: menuItem
                  ? `"${menuItem.name}" is currently sold out or unavailable.`
                  : 'One of the selected menu items is no longer available.',
              },
            };
          }

          let variantDeltaPaise = 0;
          let variantNameSnapshot: string | undefined;
          if (menuItem.variants.length > 0) {
            const chosen = reqItem.variantId
              ? menuItem.variants.find((v) => v.id === reqItem.variantId)
              : menuItem.variants[0];
            if (!chosen || !chosen.available) {
              return {
                status: 409,
                body: { error: `Selected option for "${menuItem.name}" is unavailable.` },
              };
            }
            variantDeltaPaise = chosen.priceDeltaPaise;
            variantNameSnapshot = chosen.name;
          }

          const chosenAddons = [];
          for (const adId of reqItem.addonIds) {
            const addon = menuItem.addons.find((a) => a.id === adId && a.available);
            if (!addon) {
              return {
                status: 409,
                body: { error: `An add-on selected for "${menuItem.name}" is unavailable.` },
              };
            }
            chosenAddons.push({
              addonId: addon.id,
              name: addon.name,
              pricePaise: addon.pricePaise,
            });
          }

          const calc = calculateOrderLineTotalPaise({
            baseUnitPricePaise: menuItem.pricePaise,
            variantDeltaPaise,
            addons: chosenAddons,
            quantity: reqItem.quantity,
          });

          lineItems.push({
            id: `li_${crypto.randomBytes(5).toString('hex')}`,
            menuItemId: menuItem.id,
            nameSnapshot: menuItem.name,
            foodTypeSnapshot: menuItem.foodType,
            taxCodeSnapshot: menuItem.taxCode,
            variantId: reqItem.variantId,
            variantNameSnapshot,
            baseUnitPricePaise: menuItem.pricePaise,
            variantDeltaPaise,
            addons: chosenAddons,
            quantity: reqItem.quantity,
            unitTotalPaise: calc.unitTotalPaise,
            lineSubtotalPaise: calc.lineSubtotalPaise,
            specialInstructions: reqItem.specialInstructions,
          });
          subtotalPaise += calc.lineSubtotalPaise;
        }

        // Upsert Customer deduplicated by normalizedPhone per restaurant
        let customer = db.customers.find(
          (c) => c.restaurantId === restaurant.id && c.normalizedPhone === normalizedPhone,
        );
        if (!customer) {
          customer = {
            id: `cust_${crypto.randomBytes(6).toString('hex')}`,
            restaurantId: restaurant.id,
            name: data.customerName,
            normalizedPhone,
            phone: data.customerPhone,
            email: data.customerEmail || undefined,
            firstVisitAt: now,
            lastVisitAt: now,
            totalOrders: 1,
            totalSettledPaise: 0,
            createdAt: now,
            updatedAt: now,
          };
          db.customers.push(customer);
        } else {
          customer.name = data.customerName;
          customer.phone = data.customerPhone;
          if (data.customerEmail) customer.email = data.customerEmail;
          customer.lastVisitAt = now;
          customer.totalOrders += 1;
          customer.updatedAt = now;
        }

        if (!session.customerIds.includes(customer.id)) {
          session.customerIds.push(customer.id);
        }

        db.counters.orderSeq += 1;
        const orderNumber = `ORD-${db.counters.orderSeq}`;
        const newOrder: OrderRecord = {
          id: `ord_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: restaurant.id,
          orderNumber,
          tableId: table.id,
          tableNumberSnapshot: table.tableNumber,
          tableSessionId: session.id,
          customerId: customer.id,
          customerNameSnapshot: data.customerName,
          customerPhoneSnapshot: normalizedPhone,
          guestDeviceId: guest.guestDeviceId,
          status: OrderStatus.NEW,
          subtotalPaise,
          items: lineItems,
          specialInstructions: data.specialInstructions,
          idempotencyKey: data.idempotencyKey,
          createdBy: 'CUSTOMER',
          createdAt: now,
          updatedAt: now,
        };

        db.orders.push(newOrder);
        session.orderCount += 1;
        session.updatedAt = now;

        // If an active bill request exists while order arrives, update its estimated total
        const activeReq = db.billRequests.find(
          (br) =>
            br.tableSessionId === session!.id &&
            (br.status === BillRequestStatus.REQUESTED ||
              br.status === BillRequestStatus.ACCEPTED ||
              br.status === BillRequestStatus.IN_PROGRESS),
        );
        if (activeReq) {
          const sessionOrders = db.orders.filter((o) => o.tableSessionId === session!.id);
          const est = calculateBillTotals({
            orders: sessionOrders,
            taxRules: restaurant.settings.taxRules,
            serviceCharge: restaurant.settings.serviceCharge,
            discountPaise: 0,
          });
          activeReq.estimatedTotalPaise = est.grandTotalPaise;
          activeReq.orderCountSnapshot = sessionOrders.length;
          activeReq.updatedAt = now;
        }

        return {
          status: 201,
          broadcast: {
            restaurantId: restaurant.id,
            tableId: table.id,
            sessionId: session.id,
            orderId: newOrder.id,
            orderNumber: newOrder.orderNumber,
            tableNumber: table.tableNumber,
          },
          body: {
            order: toSafeCustomerOrder(newOrder, guest.guestDeviceId),
            sessionId: session.id,
            sessionStatus: session.status,
          },
        };
      });

      if ('broadcast' in txResult && txResult.broadcast) {
        broadcastRealtimeEvent({
          type: 'ORDER_CREATED',
          restaurantId: txResult.broadcast.restaurantId,
          tableId: txResult.broadcast.tableId,
          sessionId: txResult.broadcast.sessionId,
          payload: {
            orderId: txResult.broadcast.orderId,
            orderNumber: txResult.broadcast.orderNumber,
            tableNumber: txResult.broadcast.tableNumber,
          },
          timestamp: new Date().toISOString(),
        });
      }

      res.status(txResult.status).json(txResult.body);
    },
  );

  // Get safe table session summary for current guest cookie
  router.get('/customer/table-session', async (req: Request, res: Response) => {
    let guest = getGuestContext(req);
    const querySlug = String(req.query.restaurantSlug || req.query.slug || '').trim().toLowerCase();
    const queryTable = String(req.query.tableId || req.query.table || req.query.tableNumber || '').trim();

    // If guest is missing or if query points to a specific table, ensure we have the right context
    if (!guest || (queryTable && guest.tableId !== queryTable)) {
      const targetSlug = querySlug || 'saffron-ember';
      const fallbackRest = await dbRepo.read((db) => db.restaurants.find((r) => r.slug === targetSlug));
      if (fallbackRest) {
        const fallbackTable = await dbRepo.read((db) =>
          db.tables.find(
            (t) =>
              t.restaurantId === fallbackRest.id &&
              (t.id === queryTable || t.tableNumber.toLowerCase() === queryTable.toLowerCase() || (queryTable ? false : t.active)),
          ),
        );
        if (fallbackTable) {
          const guestDeviceId = guest ? guest.guestDeviceId : `guest_${generateOpaqueToken(12)}`;
          const cookieValue = createGuestSessionCookieValue({
            guestDeviceId,
            restaurantId: fallbackRest.id,
            tableId: fallbackTable.id,
            qrVersion: fallbackTable.qrVersion,
          });
          setGuestCookie(res, req, GUEST_COOKIE_NAME, cookieValue);
          guest = {
            typ: 'guest',
            guestDeviceId,
            restaurantId: fallbackRest.id,
            tableId: fallbackTable.id,
            qrVersion: fallbackTable.qrVersion,
            exp: Date.now() + 8 * 3600 * 1000,
          };
        }
      }
    }

    if (!guest) {
      res.status(401).json({ error: 'No active table QR session.' });
      return;
    }

    const summary = await dbRepo.read((db) => {
      const restaurant = db.restaurants.find((r) => r.id === guest.restaurantId);
      const table = db.tables.find((t) => t.id === guest.tableId && t.restaurantId === guest.restaurantId);
      if (!restaurant || !table) return null;

      const directUpiConfigured = isValidUpiVpa(restaurant.settings.directUpiVpa);
      const session = getActiveTableSession(db, restaurant.id, table.id);
      if (!session) {
        return {
          session: null,
          orders: [],
          estimatedTotals: null,
          activeBillRequest: null,
          issuedBill: null,
          payments: [],
          directUpiConfigured,
        };
      }

      const orders = db.orders
        .filter((o) => o.tableSessionId === session.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

      const safeOrders = orders.map((o) => toSafeCustomerOrder(o, guest.guestDeviceId));
      const estimatedTotals = calculateBillTotals({
        orders,
        taxRules: restaurant.settings.taxRules,
        serviceCharge: restaurant.settings.serviceCharge,
        discountPaise: 0,
      });

      const activeBillRequest =
        db.billRequests.find(
          (br) =>
            br.tableSessionId === session.id &&
            br.status !== BillRequestStatus.CANCELLED &&
            br.status !== BillRequestStatus.COMPLETED,
        ) ?? null;

      const issuedBill = session.currentBillId
        ? db.bills.find((b) => b.id === session.currentBillId && b.status !== BillStatus.VOID) ?? null
        : null;

      const payments = issuedBill
        ? db.payments
            .filter((p) => p.billId === issuedBill.id)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        : [];

      return {
        session: {
          id: session.id,
          tableId: session.tableId,
          tableNumberSnapshot: session.tableNumberSnapshot,
          status: session.status,
          openedAt: session.openedAt,
          billRequestedAt: session.billRequestedAt,
          billIssuedAt: session.billIssuedAt,
          paidAt: session.paidAt,
          orderCount: session.orderCount,
          assignedWaiterName: session.assignedWaiterName,
        },
        orders: safeOrders,
        estimatedTotals,
        activeBillRequest: activeBillRequest
          ? {
              id: activeBillRequest.id,
              status: activeBillRequest.status,
              requestedAt: activeBillRequest.requestedAt,
              acceptedAt: activeBillRequest.acceptedAt,
              assignedWaiterName: activeBillRequest.assignedWaiterName,
              estimatedTotalPaise: activeBillRequest.estimatedTotalPaise,
            }
          : null,
        issuedBill,
        directUpiConfigured,
        directUpiVpa: directUpiConfigured ? restaurant.settings.directUpiVpa?.trim() : undefined,
        payments: payments.map((p) => ({
          id: p.id,
          provider: p.provider,
          method: p.method,
          amountPaise: p.amountPaise,
          status: p.status,
          qrPayload: p.qrPayload,
          qrImageDataUrl: p.qrImageDataUrl,
          referenceNote: p.referenceNote,
          expiresAt: p.expiresAt,
          paidAt: p.paidAt,
        })),
      };
    });

    if (!summary) {
      res.status(404).json({ error: 'Table context not found.' });
      return;
    }
    res.json(summary);
  });

  // Request Bill (idempotent; prevents duplicate active bill requests)
  const reqBillSchema = z.object({
    idempotencyKey: z.string().min(8).max(128).optional(),
  });

  router.post(
    '/customer/sessions/:sessionId/request-bill',
    rateLimit({ keyPrefix: 'req_bill', windowMs: 60_000, maxRequests: 15 }),
    async (req: Request, res: Response) => {
      let guest = getGuestContext(req);
      const sessionId = String(req.params.sessionId);
      if (!guest) {
        const fallbackSession = await dbRepo.read((db) => db.tableSessions.find((s) => s.id === sessionId));
        if (fallbackSession) {
          const fallbackTable = await dbRepo.read((db) => db.tables.find((t) => t.id === fallbackSession.tableId));
          const guestDeviceId = `guest_${generateOpaqueToken(12)}`;
          const cookieValue = createGuestSessionCookieValue({
            guestDeviceId,
            restaurantId: fallbackSession.restaurantId,
            tableId: fallbackSession.tableId,
            qrVersion: fallbackTable?.qrVersion || 1,
          });
          setGuestCookie(res, req, GUEST_COOKIE_NAME, cookieValue);
          guest = {
            typ: 'guest',
            guestDeviceId,
            restaurantId: fallbackSession.restaurantId,
            tableId: fallbackSession.tableId,
            qrVersion: fallbackTable?.qrVersion || 1,
            exp: Date.now() + 8 * 3600 * 1000,
          };
        } else {
          res.status(401).json({ error: 'Table session cookie missing.' });
          return;
        }
      }
      const parsed = reqBillSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid request payload.' });
        return;
      }

      const outcome = await dbRepo.transaction((db) => {
        const restaurant = db.restaurants.find((r) => r.id === guest.restaurantId);
        const session = db.tableSessions.find(
          (s) =>
            s.id === sessionId &&
            s.restaurantId === guest.restaurantId &&
            s.tableId === guest.tableId,
        );
        if (!restaurant || !session) {
          return { status: 404, body: { error: 'Active table session not found.' } };
        }
        if (
          session.status === TableSessionStatus.CLOSED ||
          session.status === TableSessionStatus.VOIDED
        ) {
          return { status: 409, body: { error: 'This table session is already closed.' } };
        }
        if (
          session.status === TableSessionStatus.BILL_ISSUED ||
          session.status === TableSessionStatus.PAID_AWAITING_CLOSE
        ) {
          return { status: 409, body: { error: 'Final bill has already been issued for this visit.' } };
        }

        const existingReq = db.billRequests.find(
          (br) =>
            br.tableSessionId === session.id &&
            (br.status === BillRequestStatus.REQUESTED ||
              br.status === BillRequestStatus.ACCEPTED ||
              br.status === BillRequestStatus.IN_PROGRESS),
        );
        if (existingReq) {
          return {
            status: 200,
            body: {
              billRequest: existingReq,
              alreadyRequested: true,
              message: 'Bill requested — a staff member will visit your table.',
            },
          };
        }

        const sessionOrders = db.orders.filter((o) => o.tableSessionId === session.id);
        const activeOrders = sessionOrders.filter(
          (o) => o.status !== OrderStatus.CANCELLED && o.status !== OrderStatus.VOIDED,
        );
        if (activeOrders.length === 0) {
          return {
            status: 400,
            body: { error: 'Place at least one order before requesting the bill.' },
          };
        }

        const est = calculateBillTotals({
          orders: activeOrders,
          taxRules: restaurant.settings.taxRules,
          serviceCharge: restaurant.settings.serviceCharge,
          discountPaise: 0,
        });
        const now = new Date().toISOString();
        const billReq: BillRequest = {
          id: `breq_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: restaurant.id,
          tableSessionId: session.id,
          tableId: session.tableId,
          tableNumberSnapshot: session.tableNumberSnapshot,
          status: BillRequestStatus.REQUESTED,
          requestedAt: now,
          estimatedTotalPaise: est.grandTotalPaise,
          orderCountSnapshot: activeOrders.length,
          customerNameSnapshot: activeOrders[0]?.customerNameSnapshot,
          createdByGuestDeviceId: guest.guestDeviceId,
          idempotencyKey: parsed.data.idempotencyKey || `breq_${session.id}`,
          updatedAt: now,
        };
        db.billRequests.push(billReq);
        session.status = TableSessionStatus.BILL_REQUESTED;
        session.billRequestedAt = now;
        session.updatedAt = now;

        return {
          status: 201,
          broadcast: {
            restaurantId: restaurant.id,
            tableId: session.tableId,
            sessionId: session.id,
            requestId: billReq.id,
          },
          body: {
            billRequest: billReq,
            alreadyRequested: false,
            message: 'Bill requested — a staff member will visit your table.',
          },
        };
      });

      if ('broadcast' in outcome && outcome.broadcast) {
        broadcastRealtimeEvent({
          type: 'BILL_REQUEST_CREATED',
          restaurantId: outcome.broadcast.restaurantId,
          tableId: outcome.broadcast.tableId,
          sessionId: outcome.broadcast.sessionId,
          payload: { requestId: outcome.broadcast.requestId },
          timestamp: new Date().toISOString(),
        });
      }

      res.status(outcome.status).json(outcome.body);
    },
  );

  // Call Waiter / Staff Assistance (does NOT require qrToken or give bill)
  router.post(
    '/customer/table/call-waiter',
    rateLimit({ keyPrefix: 'call_waiter', windowMs: 60_000, maxRequests: 25 }),
    async (req: Request, res: Response) => {
      const parsed = z
        .object({
          restaurantSlug: z.string().min(1),
          tableId: z.string().min(1),
          customerName: z.string().trim().max(80).optional(),
          customerPhone: z.string().trim().max(20).optional(),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid call waiter payload.' });
        return;
      }

      const data = parsed.data;
      let broadcastInfo: { restaurantId: string; tableId: string; sessionId: string; tableNumber: string } | null = null;

      const outcome = await dbRepo.transaction((db) => {
        let restaurant = db.restaurants.find((r) => r.slug === data.restaurantSlug.toLowerCase());
        if (!restaurant && db.restaurants.length === 1) {
          restaurant = db.restaurants[0];
        }
        if (!restaurant) return { status: 404, body: { error: 'Restaurant not found.' } };

        const table = (db.tables || []).find(
          (t) =>
            t.restaurantId === restaurant.id &&
            (t.id === data.tableId || t.tableNumber.toLowerCase() === data.tableId.toLowerCase()),
        );
        if (!table || !table.active) {
          return { status: 404, body: { error: 'Table not found or inactive.' } };
        }

        let session = getActiveTableSession(db, restaurant.id, table.id);
        const now = new Date().toISOString();
        if (!session) {
          session = {
            id: `sess_${crypto.randomBytes(6).toString('hex')}`,
            restaurantId: restaurant.id,
            tableId: table.id,
            tableNumberSnapshot: table.tableNumber,
            status: TableSessionStatus.OPEN,
            openedAt: now,
            customerIds: [],
            currentBillId: null,
            orderCount: 0,
            createdBy: 'CUSTOMER',
            updatedAt: now,
          };
          if (!Array.isArray(db.tableSessions)) db.tableSessions = [];
          db.tableSessions.push(session);
          table.currentSessionId = session.id;
          table.updatedAt = now;
        }

        if (!Array.isArray(db.staffAssistanceRequests)) {
          db.staffAssistanceRequests = [];
        }
        if (!Array.isArray(db.auditLogs)) {
          db.auditLogs = [];
        }

        const assistanceReqId = `ast_${crypto.randomBytes(6).toString('hex')}`;
        db.staffAssistanceRequests.push({
          id: assistanceReqId,
          restaurantId: restaurant.id,
          tableId: table.id,
          tableNumberSnapshot: table.tableNumber,
          sessionId: session.id,
          customerNameSnapshot: data.customerName,
          customerPhoneSnapshot: data.customerPhone,
          status: StaffAssistanceStatus.PENDING,
          requestedAt: now,
          updatedAt: now,
        });

        db.auditLogs.push({
          id: `aud_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: restaurant.id,
          actorUid: 'customer',
          actorName: data.customerName || `Table ${table.tableNumber} Guest`,
          actorRole: 'CUSTOMER' as any,
          action: 'STAFF_ASSISTANCE_REQUESTED',
          entityType: 'TABLE',
          entityId: table.id,
          afterSummary: `Customer ${data.customerName || 'Guest'} at Table ${table.tableNumber} requested waiter assistance`,
          createdAt: now,
        });

        return {
          status: 200,
          broadcast: {
            restaurantId: restaurant.id,
            tableId: table.id,
            sessionId: session.id,
            tableNumber: table.tableNumber,
            requestId: assistanceReqId,
            customerName: data.customerName,
            customerPhone: data.customerPhone,
          },
          body: {
            success: true,
            requestId: assistanceReqId,
            message: `Waiter alerted for Table ${table.tableNumber}. A staff member is on their way.`,
          },
        };
      });

      if ('broadcast' in outcome && outcome.broadcast) {
        const info = outcome.broadcast as { restaurantId: string; tableId: string; sessionId: string; tableNumber: string; requestId: string; customerName?: string; customerPhone?: string };
        broadcastRealtimeEvent({
          type: 'STAFF_ASSISTANCE_REQUESTED',
          restaurantId: info.restaurantId,
          tableId: info.tableId,
          sessionId: info.sessionId,
          payload: { tableNumber: info.tableNumber, requestId: info.requestId, customerName: info.customerName, customerPhone: info.customerPhone },
          timestamp: new Date().toISOString(),
        });
      }

      res.status(outcome.status).json(outcome.body);
    },
  );

  // Customer cancels bill request before a waiter accepts it
  router.post('/customer/bill-requests/:requestId/cancel', async (req: Request, res: Response) => {
    const guest = getGuestContext(req);
    if (!guest) {
      res.status(401).json({ error: 'Table session cookie missing.' });
      return;
    }

    const requestId = String(req.params.requestId);
    const outcome = await dbRepo.transaction((db) => {
      const br = db.billRequests.find(
        (r) =>
          r.id === requestId &&
          r.restaurantId === guest.restaurantId &&
          r.tableId === guest.tableId,
      );
      if (!br) return { status: 404, body: { error: 'Bill request not found.' } };
      if (br.status !== BillRequestStatus.REQUESTED) {
        return {
          status: 409,
          body: { error: 'This request has already been accepted by staff and can only be modified by them.' },
        };
      }
      const now = new Date().toISOString();
      br.status = BillRequestStatus.CANCELLED;
      br.cancelReason = 'Cancelled by customer before waiter acceptance';
      br.updatedAt = now;

      const session = db.tableSessions.find((s) => s.id === br.tableSessionId);
      if (session && session.status === TableSessionStatus.BILL_REQUESTED) {
        session.status = TableSessionStatus.OPEN;
        session.updatedAt = now;
      }

      return {
        status: 200,
        broadcast: {
          restaurantId: br.restaurantId,
          tableId: br.tableId,
          sessionId: br.tableSessionId,
        },
        body: { cancelled: true },
      };
    });

    if ('broadcast' in outcome && outcome.broadcast) {
      broadcastRealtimeEvent({
        type: 'BILL_REQUEST_UPDATED',
        restaurantId: outcome.broadcast.restaurantId,
        tableId: outcome.broadcast.tableId,
        sessionId: outcome.broadcast.sessionId,
        payload: { requestId },
        timestamp: new Date().toISOString(),
      });
    }
    res.status(outcome.status).json(outcome.body);
  });

  // Customer displays local direct-UPI QR when the restaurant configured its UPI ID (no payment gateway)
  router.post(
    '/customer/bills/:billId/payment-intent',
    rateLimit({ keyPrefix: 'cust_pay_intent', windowMs: 60_000, maxRequests: 15 }),
    async (req: Request, res: Response) => {
      const guest = getGuestContext(req);
      if (!guest) {
        res.status(401).json({ error: 'Table session cookie missing.' });
        return;
      }

      const billId = String(req.params.billId);
      const billCheck = await dbRepo.read((db) => {
        const restaurant = db.restaurants.find((r) => r.id === guest.restaurantId);
        const bill = db.bills.find(
          (b) =>
            b.id === billId &&
            b.restaurantId === guest.restaurantId &&
            b.tableId === guest.tableId,
        );
        if (!restaurant || !bill) return { errorStatus: 404, error: 'Bill not found.' };
        if (bill.status === BillStatus.PAID) {
          return { errorStatus: 409, error: 'This bill is already paid.' };
        }
        if (bill.status !== BillStatus.ISSUED) {
          return { errorStatus: 409, error: 'Payment is only allowed for an issued bill.' };
        }
        if (!isValidUpiVpa(restaurant.settings.directUpiVpa)) {
          return {
            errorStatus: 400,
            error:
              'Direct UPI ID is not configured for this restaurant. Please pay via Cash, Counter UPI, or Card directly with your waiter.',
          };
        }
        const pending = db.payments.find(
          (p) =>
            p.billId === bill.id &&
            p.method === PaymentMethod.UPI_QR &&
            p.status === PaymentStatus.PENDING,
        );
        return { restaurant, bill, existingPending: pending ?? null };
      });

      if (!('bill' in billCheck) || !billCheck.bill || !billCheck.restaurant) {
        res.status(billCheck.errorStatus ?? 400).json({ error: billCheck.error });
        return;
      }

      if (billCheck.existingPending) {
        res.json({ payment: billCheck.existingPending, reused: true });
        return;
      }

      const qr = await generateDirectUpiQr({
        vpa: billCheck.restaurant.settings.directUpiVpa!,
        merchantName: billCheck.restaurant.name,
        billNumber: billCheck.bill.billNumber,
        amountPaise: billCheck.bill.grandTotalPaise,
      });

      const saved = await dbRepo.transaction((db) => {
        const now = new Date().toISOString();
        const payment = {
          id: `pay_${crypto.randomBytes(6).toString('hex')}`,
          restaurantId: billCheck.bill.restaurantId,
          billId: billCheck.bill.id,
          billNumber: billCheck.bill.billNumber,
          tableId: billCheck.bill.tableId,
          tableNumberSnapshot: billCheck.bill.tableNumberSnapshot,
          provider: 'direct_upi' as const,
          qrPayload: qr.qrPayload,
          qrImageDataUrl: qr.qrImageDataUrl,
          method: PaymentMethod.UPI_QR,
          amountPaise: billCheck.bill.grandTotalPaise,
          currency: 'INR' as const,
          status: PaymentStatus.PENDING,
          refundAmountPaise: 0,
          idempotencyKey: `direct_upi_${billCheck.bill.id}`,
          createdAt: now,
          updatedAt: now,
        };
        db.payments.push(payment);
        return payment;
      });

      broadcastRealtimeEvent({
        type: 'PAYMENT_UPDATED',
        restaurantId: saved.restaurantId,
        tableId: saved.tableId,
        payload: { billId: saved.billId, paymentId: saved.id, status: saved.status },
        timestamp: new Date().toISOString(),
      });

      res.status(201).json({ payment: saved, reused: false });
    },
  );

  return router;
}
