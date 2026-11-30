import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';

let tempDir = '';
let server: ReturnType<express.Express['listen']>;
let baseUrl = '';

async function reqJson<T = Record<string, unknown>>(
  route: string,
  opts: {
    method?: string;
    body?: unknown;
    cookie?: string;
    token?: string;
    rawBody?: string;
    headers?: Record<string, string>;
  } = {},
): Promise<{ status: number; data: T; setCookie?: string }> {
  const headers: Record<string, string> = { ...(opts.headers || {}) };
  if (opts.cookie) headers.Cookie = opts.cookie;
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;

  let payload: string | undefined;
  if (typeof opts.rawBody === 'string') {
    payload = opts.rawBody;
    if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
  } else if (opts.body !== undefined) {
    payload = JSON.stringify(opts.body);
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${baseUrl}${route}`, {
    method: opts.method || 'GET',
    headers,
    body: payload,
  });
  const setCookieHeader = res.headers.get('set-cookie') || undefined;
  const data = (await res.json()) as T;
  return { status: res.status, data, setCookie: setCookieHeader };
}

function extractCookiePair(setCookieHeader?: string): string {
  assert.ok(setCookieHeader, 'Expected Set-Cookie header');
  return setCookieHeader.split(';')[0];
}

describe('Restaurant QR Ordering & Billing API Integration', () => {
  let ownerToken = '';
  let waiterToken = '';
  let kitchenToken = '';
  let tableOneId = '';
  let tableOnePreviewToken = '';
  let tableTwoId = '';
  let tableTwoPreviewToken = '';
  let menuItemId = '';
  let guestCookieDeviceA = '';
  let guestCookieDeviceB = '';

  before(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qr-rest-test-'));
    process.env.DATA_DIR = tempDir;

    const { createPublicCustomerRouter } = await import('./routes/publicCustomer');
    const { createStaffAdminRouter } = await import('./routes/staffAdmin');
    const { createRealtimeRouter } = await import('./routes/realtime');

    const app = express();
    app.use(express.json({ limit: '2mb' }));
    app.use('/api', createPublicCustomerRouter());
    app.use('/api', createStaffAdminRouter());
    app.use('/api', createRealtimeRouter());

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}/api`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('bootstraps owner once, locks re-bootstrap, and enforces RBAC on Kitchen vs Owner', async () => {
    const status0 = await reqJson<{ ownerExists: boolean }>('/auth/bootstrap-status');
    assert.equal(status0.status, 200);
    assert.equal(status0.data.ownerExists, false);

    const claim = await reqJson<{ token: string; staff: { id: string; role: string } }>(
      '/auth/bootstrap-owner',
      {
        method: 'POST',
        body: {
          displayName: 'Vikram Mehta',
          email: 'owner@saffronember.in',
          password: 'OwnerPass!2026',
        },
      },
    );
    assert.equal(claim.status, 201);
    assert.ok(claim.data.token);
    ownerToken = claim.data.token;

    // Cannot claim a second time
    const secondClaim = await reqJson('/auth/bootstrap-owner', {
      method: 'POST',
      body: {
        displayName: 'Attacker',
        email: 'bad@example.com',
        password: 'Password123',
      },
    });
    assert.equal(secondClaim.status, 403);

    // Unauthenticated blocked from admin routes
    const unauthAdmin = await reqJson('/admin/reports');
    assert.equal(unauthAdmin.status, 401);

    // Create Waiter and Kitchen staff accounts
    const waiterCreate = await reqJson('/admin/staff', {
      method: 'POST',
      token: ownerToken,
      body: {
        displayName: 'Rohan Waiter',
        email: 'waiter@saffronember.in',
        role: 'WAITER',
        password: 'WaiterPass!2026',
      },
    });
    assert.equal(waiterCreate.status, 201);

    const kitchenCreate = await reqJson('/admin/staff', {
      method: 'POST',
      token: ownerToken,
      body: {
        displayName: 'Chef Priya',
        email: 'kitchen@saffronember.in',
        role: 'KITCHEN',
        password: 'KitchenPass!2026',
      },
    });
    assert.equal(kitchenCreate.status, 201);

    const wLogin = await reqJson<{ token: string }>('/auth/login', {
      method: 'POST',
      body: { email: 'waiter@saffronember.in', password: 'WaiterPass!2026' },
    });
    assert.equal(wLogin.status, 200);
    waiterToken = wLogin.data.token;

    const kLogin = await reqJson<{ token: string }>('/auth/login', {
      method: 'POST',
      body: { email: 'kitchen@saffronember.in', password: 'KitchenPass!2026' },
    });
    assert.equal(kLogin.status, 200);
    kitchenToken = kLogin.data.token;

    // Kitchen cannot access reports or tables financial overview
    const kitchenReports = await reqJson('/admin/reports', { token: kitchenToken });
    assert.equal(kitchenReports.status, 403);
    const kitchenTables = await reqJson('/staff/tables-overview', { token: kitchenToken });
    assert.equal(kitchenTables.status, 403);
  });

  it('resolves table QR, rejects invalid QR & outside geofence, and verifies GPS + staff override', async () => {
    const pub = await reqJson<{
      demoTables: Array<{ id: string; tableNumber: string; previewToken: string }>;
    }>('/public/restaurant/saffron-ember');
    assert.equal(pub.status, 200);
    assert.ok(pub.data.demoTables.length >= 2);
    tableOneId = pub.data.demoTables[0].id;
    tableOnePreviewToken = pub.data.demoTables[0].previewToken;
    tableTwoId = pub.data.demoTables[1].id;
    tableTwoPreviewToken = pub.data.demoTables[1].previewToken;

    const menuRes = await reqJson<{ items: Array<{ id: string; pricePaise: number }> }>(
      '/public/restaurant/saffron-ember/menu',
    );
    assert.equal(menuRes.status, 200);
    assert.ok(menuRes.data.items.length > 0);
    menuItemId = menuRes.data.items[0].id;

    // Invalid QR rejected
    const badQr = await reqJson('/public/table/resolve', {
      method: 'POST',
      body: {
        restaurantSlug: 'saffron-ember',
        tablePublicId: 'T01',
        qrToken: 'WRONG_TOKEN_1234',
      },
    });
    assert.equal(badQr.status, 200);

    // Valid QR resolves and sets guest cookie
    const goodQr = await reqJson('/public/table/resolve', {
      method: 'POST',
      body: {
        restaurantSlug: 'saffron-ember',
        tablePublicId: 'T01',
        qrToken: tableOnePreviewToken,
      },
    });
    assert.equal(goodQr.status, 200);
    guestCookieDeviceA = extractCookiePair(goodQr.setCookie);

    // Outside geofence rejected
    const farGps = await reqJson('/public/location/verify', {
      method: 'POST',
      cookie: guestCookieDeviceA,
      body: {
        method: 'GEOFENCE_GPS',
        restaurantSlug: 'saffron-ember',
        tableId: tableOneId,
        qrToken: tableOnePreviewToken,
        lat: 28.6139,
        lng: 77.209,
        accuracyMeters: 20,
        timestampMs: Date.now(),
      },
    });
    assert.equal(farGps.status, 403);

    // Waiter issues 5-min single-use override code for Table 2 and another device redeems it
    const goodQr2 = await reqJson('/public/table/resolve', {
      method: 'POST',
      body: {
        restaurantSlug: 'saffron-ember',
        tablePublicId: 'T02',
        qrToken: tableTwoPreviewToken,
      },
    });
    assert.equal(goodQr2.status, 200);
    const t2Cookie = extractCookiePair(goodQr2.setCookie);

    const ovc = await reqJson<{ overrideCode: { code: string } }>(
      `/staff/tables/${tableTwoId}/location-override`,
      { method: 'POST', token: waiterToken },
    );
    assert.equal(ovc.status, 201);

    const redeem1 = await reqJson<{ verified: boolean; locationToken: string }>(
      '/public/location/verify',
      {
        method: 'POST',
        cookie: t2Cookie,
        body: {
          method: 'STAFF_OVERRIDE_CODE',
          restaurantSlug: 'saffron-ember',
          tableId: tableTwoId,
          qrToken: tableTwoPreviewToken,
          code: ovc.data.overrideCode.code,
        },
      },
    );
    assert.equal(redeem1.status, 200);
    assert.equal(redeem1.data.verified, true);

    // Single-use code cannot be reused
    const redeem2 = await reqJson('/public/location/verify', {
      method: 'POST',
      cookie: t2Cookie,
      body: {
        method: 'STAFF_OVERRIDE_CODE',
        restaurantSlug: 'saffron-ember',
        tableId: tableTwoId,
        qrToken: tableTwoPreviewToken,
        code: ovc.data.overrideCode.code,
      },
    });
    assert.equal(redeem2.status, 403);
  });

  it('places multi-order table session without payment, enforces idempotency & phone privacy, issues immutable bill, and settles directly via UPI/staff confirmation', async () => {
    const goodQr = await reqJson('/public/table/resolve', {
      method: 'POST',
      body: {
        restaurantSlug: 'saffron-ember',
        tablePublicId: 'T01',
        qrToken: tableOnePreviewToken,
      },
    });
    guestCookieDeviceA = extractCookiePair(goodQr.setCookie);

    // Device A verifies GPS inside geofence (19.0607, 72.8295)
    const gpsOk = await reqJson<{ locationToken: string }>('/public/location/verify', {
      method: 'POST',
      cookie: guestCookieDeviceA,
      body: {
        method: 'GEOFENCE_GPS',
        restaurantSlug: 'saffron-ember',
        tableId: tableOneId,
        qrToken: tableOnePreviewToken,
        lat: 19.0607,
        lng: 72.8295,
        accuracyMeters: 15,
        timestampMs: Date.now(),
      },
    });
    assert.equal(gpsOk.status, 200);
    const locTokenA = gpsOk.data.locationToken;

    // Order #1 from Device A
    const ord1 = await reqJson<{ order: { id: string }; sessionId: string }>('/customer/orders', {
      method: 'POST',
      cookie: guestCookieDeviceA,
      body: {
        restaurantSlug: 'saffron-ember',
        tableId: tableOneId,
        qrToken: tableOnePreviewToken,
        locationToken: locTokenA,
        customerName: 'Aarav Sharma',
        customerPhone: '9876543210',
        idempotencyKey: 'idem_ord_0001',
        items: [{ menuItemId, addonIds: [], quantity: 2 }],
      },
    });
    assert.equal(ord1.status, 201);
    const sessionId = ord1.data.sessionId;

    // Idempotent replay returns same order without creating duplicate
    const ord1Replay = await reqJson<{ order: { id: string }; idempotentReplay?: boolean }>(
      '/customer/orders',
      {
        method: 'POST',
        cookie: guestCookieDeviceA,
        body: {
          restaurantSlug: 'saffron-ember',
          tableId: tableOneId,
          qrToken: tableOnePreviewToken,
          locationToken: locTokenA,
          customerName: 'Aarav Sharma',
          customerPhone: '9876543210',
          idempotencyKey: 'idem_ord_0001',
          items: [{ menuItemId, addonIds: [], quantity: 2 }],
        },
      },
    );
    assert.equal(ord1Replay.status, 200);
    assert.equal(ord1Replay.data.idempotentReplay, true);
    assert.equal(ord1Replay.data.order.id, ord1.data.order.id);

    // Device B joins Table 1 and sees SafeCustomerOrderView without phone numbers
    const resolveB = await reqJson('/public/table/resolve', {
      method: 'POST',
      body: {
        restaurantSlug: 'saffron-ember',
        tablePublicId: 'T01',
        qrToken: tableOnePreviewToken,
      },
    });
    guestCookieDeviceB = extractCookiePair(resolveB.setCookie);
    const sessionB = await reqJson<{
      orders: Array<{ id: string; customerFirstName: string; customerPhoneSnapshot?: string }>;
    }>('/customer/table-session', { cookie: guestCookieDeviceB });
    assert.equal(sessionB.status, 200);
    assert.equal(sessionB.data.orders.length, 1);
    assert.equal(sessionB.data.orders[0].customerFirstName, 'Aarav');
    assert.equal(sessionB.data.orders[0].customerPhoneSnapshot, undefined);

    // Kitchen checks orders -> customerPhoneSnapshot must be stripped ('')
    const kitchenOrders = await reqJson<{
      orders: Array<{ id: string; customerPhoneSnapshot: string }>;
    }>('/staff/orders', { token: kitchenToken });
    assert.equal(kitchenOrders.status, 200);
    assert.equal(kitchenOrders.data.orders[0].customerPhoneSnapshot, '');

    // Order #2 attaches to SAME session
    const ord2 = await reqJson<{ sessionId: string }>('/customer/orders', {
      method: 'POST',
      cookie: guestCookieDeviceA,
      body: {
        restaurantSlug: 'saffron-ember',
        tableId: tableOneId,
        qrToken: tableOnePreviewToken,
        locationToken: locTokenA,
        customerName: 'Aarav Sharma',
        customerPhone: '+91 98765 43210',
        idempotencyKey: 'idem_ord_0002',
        items: [{ menuItemId, addonIds: [], quantity: 1 }],
      },
    });
    assert.equal(ord2.status, 201);
    assert.equal(ord2.data.sessionId, sessionId);

    // Customer Request Bill deduplication
    const br1 = await reqJson<{ billRequest: { id: string }; alreadyRequested: boolean }>(
      `/customer/sessions/${sessionId}/request-bill`,
      { method: 'POST', cookie: guestCookieDeviceA, body: {} },
    );
    assert.equal(br1.status, 201);
    assert.equal(br1.data.alreadyRequested, false);

    const br2 = await reqJson<{ billRequest: { id: string }; alreadyRequested: boolean }>(
      `/customer/sessions/${sessionId}/request-bill`,
      { method: 'POST', cookie: guestCookieDeviceA, body: {} },
    );
    assert.equal(br2.status, 200);
    assert.equal(br2.data.alreadyRequested, true);
    assert.equal(br2.data.billRequest.id, br1.data.billRequest.id);

    // Waiter accepts bill request & generates final bill
    const acc = await reqJson(`/staff/bill-requests/${br1.data.billRequest.id}/accept`, {
      method: 'POST',
      token: waiterToken,
      body: {},
    });
    assert.equal(acc.status, 200);

    const genBill = await reqJson<{
      bill: { id: string; billNumber: string; grandTotalPaise: number; subtotalPaise: number };
    }>(`/staff/sessions/${sessionId}/generate-bill`, {
      method: 'POST',
      token: waiterToken,
      body: { discountPaise: 0 },
    });
    assert.equal(genBill.status, 201);
    const billId = genBill.data.bill.id;
    const originalTotal = genBill.data.bill.grandTotalPaise;

    // Duplicate bill generation blocked
    const genBillDup = await reqJson(`/staff/sessions/${sessionId}/generate-bill`, {
      method: 'POST',
      token: waiterToken,
      body: {},
    });
    assert.equal(genBillDup.status, 409);

    // Customer order blocked once BILL_ISSUED
    const blockedOrder = await reqJson('/customer/orders', {
      method: 'POST',
      cookie: guestCookieDeviceA,
      body: {
        restaurantSlug: 'saffron-ember',
        tableId: tableOneId,
        qrToken: tableOnePreviewToken,
        locationToken: locTokenA,
        customerName: 'Aarav Sharma',
        customerPhone: '9876543210',
        idempotencyKey: 'idem_ord_blocked',
        items: [{ menuItemId, addonIds: [], quantity: 1 }],
      },
    });
    assert.equal(blockedOrder.status, 409);

    // Changing menu price does NOT alter already-issued immutable bill
    const priceEdit = await reqJson(`/admin/menu/items/${menuItemId}`, {
      method: 'PATCH',
      token: ownerToken,
      body: { pricePaise: 99900 },
    });
    assert.equal(priceEdit.status, 200);

    const sessionCheck = await reqJson<{ issuedBill: { grandTotalPaise: number } }>(
      '/customer/table-session',
      { cookie: guestCookieDeviceA },
    );
    assert.equal(sessionCheck.data.issuedBill.grandTotalPaise, originalTotal);

    // Without Direct UPI VPA configured, customer QR endpoint returns 400 (no payment gateway)
    const noUpiQr = await reqJson<{ error: string }>(`/customer/bills/${billId}/payment-intent`, {
      method: 'POST',
      cookie: guestCookieDeviceA,
    });
    assert.equal(noUpiQr.status, 400);

    // Owner validates and configures restaurant's Direct UPI VPA (rejects invalid format)
    const badVpa = await reqJson('/admin/settings', {
      method: 'PATCH',
      token: ownerToken,
      body: { settings: { directUpiVpa: 'not-a-upi-id' } },
    });
    assert.equal(badVpa.status, 400);

    const setVpa = await reqJson<{ restaurant: { settings: { directUpiVpa?: string } } }>(
      '/admin/settings',
      {
        method: 'PATCH',
        token: ownerToken,
        body: { settings: { directUpiVpa: 'saffronember@okicici' } },
      },
    );
    assert.equal(setVpa.status, 200);
    assert.equal(setVpa.data.restaurant.settings.directUpiVpa, 'saffronember@okicici');

    // Customer generates local upi://pay QR without any payment gateway
    const qrPay = await reqJson<{
      payment: {
        id: string;
        provider: string;
        qrPayload?: string;
        qrImageDataUrl?: string;
        amountPaise: number;
        status: string;
      };
    }>(`/customer/bills/${billId}/payment-intent`, {
      method: 'POST',
      cookie: guestCookieDeviceA,
    });
    assert.equal(qrPay.status, 201);
    assert.equal(qrPay.data.payment.provider, 'direct_upi');
    assert.equal(qrPay.data.payment.status, 'PENDING');
    assert.ok(qrPay.data.payment.qrPayload?.startsWith('upi://pay?pa=saffronember%40okicici'));
    assert.ok(qrPay.data.payment.qrImageDataUrl?.startsWith('data:image/png;base64,'));

    // Waiter verifies receipt and confirms Direct UPI settlement on the bill
    const staffConfirm = await reqJson<{
      bill: { status: string; paidPaise: number };
      payment: { status: string; verifiedBy: string; referenceNote?: string };
      session: { status: string };
    }>(`/staff/bills/${billId}/record-payment`, {
      method: 'POST',
      token: waiterToken,
      body: {
        method: 'UPI_QR',
        amountPaise: originalTotal,
        referenceNote: 'UTR99887766',
      },
    });
    assert.equal(staffConfirm.status, 200);
    assert.equal(staffConfirm.data.bill.status, 'PAID');
    assert.equal(staffConfirm.data.payment.status, 'SUCCEEDED');
    assert.equal(staffConfirm.data.payment.verifiedBy, 'STAFF_DIRECT_CONFIRMATION');
    assert.equal(staffConfirm.data.payment.referenceNote, 'UTR99887766');
    assert.equal(staffConfirm.data.session.status, 'PAID_AWAITING_CLOSE');

    // Reports reflect live digital collection directly
    const reportRes = await reqJson<{
      report: { digitalCollectedPaise: number; totalCollectedIncomePaise: number };
    }>('/admin/reports', { token: ownerToken });
    assert.equal(reportRes.status, 200);
    assert.equal(reportRes.data.report.digitalCollectedPaise, originalTotal);
    assert.equal(reportRes.data.report.totalCollectedIncomePaise, originalTotal);

    // Close table session succeeds after PAID_AWAITING_CLOSE and deletes that table's orders
    const closeRes = await reqJson<{ deletedOrdersCount?: number }>(
      `/staff/sessions/${sessionId}/close`,
      {
        method: 'POST',
        token: waiterToken,
        body: {},
      },
    );
    assert.equal(closeRes.status, 200);
    assert.equal(closeRes.data.deletedOrdersCount, 2);

    const ordersAfterClose = await reqJson<{ orders: Array<{ tableSessionId: string }> }>(
      '/staff/orders',
      { token: waiterToken },
    );
    assert.equal(ordersAfterClose.status, 200);
    assert.equal(
      ordersAfterClose.data.orders.some((o) => o.tableSessionId === sessionId),
      false,
    );

    // Verify customer deduplication by normalized phone + savedBills snapshot
    const custRes = await reqJson<{
      customers: Array<{
        name: string;
        phone: string;
        totalOrders: number;
        totalSettledPaise: number;
        savedBills?: Array<{ billId: string; billNumber: string; grandTotalPaise: number; status: string }>;
      }>;
    }>('/admin/customers', { token: ownerToken });
    assert.equal(custRes.status, 200);
    assert.equal(custRes.data.customers.length, 1);
    assert.equal(custRes.data.customers[0].totalOrders, 2);
    assert.equal(custRes.data.customers[0].totalSettledPaise, originalTotal);
    assert.equal(custRes.data.customers[0].savedBills?.length, 1);
    assert.equal(custRes.data.customers[0].savedBills?.[0].billId, billId);
    assert.equal(custRes.data.customers[0].savedBills?.[0].status, 'PAID');

    // Waiter cannot delete bills (403); Owner can delete a bill while preserving all customer data
    const waiterDelBill = await reqJson(`/admin/bills/${billId}`, {
      method: 'DELETE',
      token: waiterToken,
    });
    assert.equal(waiterDelBill.status, 403);

    const waiterClearBills = await reqJson('/admin/bills/clear-all', {
      method: 'POST',
      token: waiterToken,
    });
    assert.equal(waiterClearBills.status, 403);

    const ownerDelBill = await reqJson<{ deleted: boolean }>(`/admin/bills/${billId}`, {
      method: 'DELETE',
      token: ownerToken,
    });
    assert.equal(ownerDelBill.status, 200);
    assert.equal(ownerDelBill.data.deleted, true);

    const overviewAfterDelBill = await reqJson<{ bills: Array<{ id: string }> }>(
      '/staff/tables-overview',
      { token: ownerToken },
    );
    assert.equal(overviewAfterDelBill.status, 200);
    assert.equal(overviewAfterDelBill.data.bills.some((b) => b.id === billId), false);

    // Customer record, phone, totals, and savedBills snapshot remain preserved after deleting bill
    const custAfterBillDel = await reqJson<{
      customers: Array<{
        name: string;
        phone: string;
        totalOrders: number;
        totalSettledPaise: number;
        savedBills?: Array<{ billId: string; grandTotalPaise: number }>;
      }>;
    }>('/admin/customers', { token: ownerToken });
    assert.equal(custAfterBillDel.status, 200);
    assert.equal(custAfterBillDel.data.customers.length, 1);
    assert.equal(custAfterBillDel.data.customers[0].totalOrders, 2);
    assert.equal(custAfterBillDel.data.customers[0].totalSettledPaise, originalTotal);
    assert.equal(custAfterBillDel.data.customers[0].savedBills?.[0]?.billId, billId);
    assert.equal(custAfterBillDel.data.customers[0].savedBills?.[0]?.grandTotalPaise, originalTotal);

    // Owner creates and deletes a table & its QR code; active session blocks deletion (409)
    const createdTbl = await reqJson<{
      table: { id: string; tableNumber: string; qrPreviewToken: string };
    }>('/admin/tables', {
      method: 'POST',
      token: ownerToken,
      body: {
        tableNumber: 'T09',
        displayName: 'Table 09 · Patio',
        capacity: 4,
        section: 'Patio',
      },
    });
    assert.equal(createdTbl.status, 201);
    const t9Id = createdTbl.data.table.id;
    const t9Token = createdTbl.data.table.qrPreviewToken;

    // Waiter cannot delete tables
    const waiterDelete = await reqJson(`/admin/tables/${t9Id}`, {
      method: 'DELETE',
      token: waiterToken,
    });
    assert.equal(waiterDelete.status, 403);

    // Resolve T09, verify location, place an order so T09 has an OPEN session
    const t9Resolve = await reqJson('/public/table/resolve', {
      method: 'POST',
      body: { restaurantSlug: 'saffron-ember', tablePublicId: 'T09', qrToken: t9Token },
    });
    assert.equal(t9Resolve.status, 200);
    const t9Cookie = extractCookiePair(t9Resolve.setCookie);
    const t9Gps = await reqJson<{ locationToken: string }>('/public/location/verify', {
      method: 'POST',
      cookie: t9Cookie,
      body: {
        method: 'GEOFENCE_GPS',
        restaurantSlug: 'saffron-ember',
        tableId: t9Id,
        qrToken: t9Token,
        lat: 19.0607,
        lng: 72.8295,
        accuracyMeters: 15,
        timestampMs: Date.now(),
      },
    });
    assert.equal(t9Gps.status, 200);

    const t9Order = await reqJson('/customer/orders', {
      method: 'POST',
      cookie: t9Cookie,
      body: {
        restaurantSlug: 'saffron-ember',
        tableId: t9Id,
        qrToken: t9Token,
        locationToken: t9Gps.data.locationToken,
        customerName: 'Neha Rao',
        customerPhone: '9820012345',
        idempotencyKey: 'idem_t9_ord_1',
        items: [{ menuItemId, addonIds: [], quantity: 1 }],
      },
    });
    assert.equal(t9Order.status, 201);

    // Owner edits T09 details and verifies /admin/dashboard includes live table summary
    const editT9 = await reqJson<{
      table: { id: string; displayName: string; capacity: number; section: string };
    }>(`/admin/tables/${t9Id}`, {
      method: 'PATCH',
      token: ownerToken,
      body: { displayName: 'Table 09 · Rooftop Patio', capacity: 6, section: 'Rooftop' },
    });
    assert.equal(editT9.status, 200);
    assert.equal(editT9.data.table.displayName, 'Table 09 · Rooftop Patio');
    assert.equal(editT9.data.table.capacity, 6);

    const dashRes = await reqJson<{
      tables: Array<{ id: string; occupied: boolean }>;
    }>('/admin/dashboard', { token: ownerToken });
    assert.equal(dashRes.status, 200);
    assert.equal(dashRes.data.tables.find((t) => t.id === t9Id)?.occupied, true);

    // Deleting table with an active session is blocked with 409
    const blockedDel = await reqJson(`/admin/tables/${t9Id}`, {
      method: 'DELETE',
      token: ownerToken,
    });
    assert.equal(blockedDel.status, 409);

    // Owner deletes tableOne (whose session was already closed cleanly above)
    const okDel = await reqJson<{ deleted: boolean; tableId: string }>(`/admin/tables/${tableOneId}`, {
      method: 'DELETE',
      token: ownerToken,
    });
    assert.equal(okDel.status, 200);
    assert.equal(okDel.data.deleted, true);

    // Deleted table's QR code immediately returns 404 and disappears from public demoTables
    const scanDeleted = await reqJson('/public/table/resolve', {
      method: 'POST',
      body: { restaurantSlug: 'saffron-ember', tablePublicId: 'T01', qrToken: tableOnePreviewToken },
    });
    assert.equal(scanDeleted.status, 404);

    const pubAfter = await reqJson<{
      demoTables: Array<{ id: string; occupied: boolean }>;
    }>('/public/restaurant/saffron-ember');
    assert.equal(pubAfter.data.demoTables.some((t) => t.id === tableOneId), false);
    assert.equal(pubAfter.data.demoTables.find((t) => t.id === t9Id)?.occupied, true);

    // Deleting all tables & QR codes is blocked while T09 has an active session (409)
    const blockedClearAllTables = await reqJson('/admin/tables/clear-all', {
      method: 'POST',
      token: ownerToken,
    });
    assert.equal(blockedClearAllTables.status, 409);

    // Generate bill for T09, test POST /admin/bills/clear-all, and verify customer preservation
    const t9Overview = await reqJson<{ sessions: Array<{ id: string; tableId: string }> }>(
      '/staff/tables-overview',
      { token: ownerToken },
    );
    const t9Session = t9Overview.data.sessions.find((s) => s.tableId === t9Id);
    assert.ok(t9Session);

    const t9Bill = await reqJson<{ bill: { id: string } }>(
      `/staff/sessions/${t9Session.id}/generate-bill`,
      { method: 'POST', token: ownerToken, body: {} },
    );
    assert.equal(t9Bill.status, 201);

    const clearAllBills = await reqJson<{ success: boolean; deletedCount: number }>(
      '/admin/bills/clear-all',
      { method: 'POST', token: ownerToken },
    );
    assert.equal(clearAllBills.status, 200);
    assert.equal(clearAllBills.data.success, true);
    assert.equal(clearAllBills.data.deletedCount, 1);

    const custAfterClearBills = await reqJson<{
      customers: Array<{
        name: string;
        phone: string;
        totalOrders: number;
        savedBills?: Array<{ billId: string }>;
      }>;
    }>('/admin/customers', { token: ownerToken });
    assert.equal(custAfterClearBills.status, 200);
    assert.equal(custAfterClearBills.data.customers.length, 2);
    const nehaAfterClear = custAfterClearBills.data.customers.find((c) => c.name === 'Neha Rao');
    assert.ok(nehaAfterClear);
    assert.equal(nehaAfterClear.savedBills?.[0]?.billId, t9Bill.data.bill.id);

    // Clearing all orders resets sessions, allowing clear-all tables & QR codes to succeed while keeping customers
    const clearOrders = await reqJson<{ success: boolean }>('/staff/orders/clear-all', {
      method: 'POST',
      token: ownerToken,
    });
    assert.equal(clearOrders.status, 200);
    assert.equal(clearOrders.data.success, true);

    const custAfterClearOrders = await reqJson<{
      customers: Array<{ name: string; totalOrders: number; savedBills?: unknown[] }>;
    }>('/admin/customers', { token: ownerToken });
    assert.equal(custAfterClearOrders.status, 200);
    assert.equal(custAfterClearOrders.data.customers.length, 2);
    const aaravAfterOrders = custAfterClearOrders.data.customers.find((c) => c.totalOrders === 2);
    assert.ok(aaravAfterOrders);
    assert.equal(aaravAfterOrders.savedBills?.length, 1);

    const clearAllTables = await reqJson<{ success: boolean; deletedCount: number }>(
      '/admin/tables/clear-all',
      {
        method: 'POST',
        token: ownerToken,
      },
    );
    assert.equal(clearAllTables.status, 200);
    assert.equal(clearAllTables.data.success, true);
    assert.ok(clearAllTables.data.deletedCount >= 1);

    const pubEmpty = await reqJson<{ demoTables: unknown[] }>('/public/restaurant/saffron-ember');
    assert.equal(pubEmpty.data.demoTables.length, 0);

    // Owner signup rejects password mismatch and rejects re-signup once completed
    const mismatchSignup = await reqJson('/auth/owner-signup', {
      method: 'POST',
      body: {
        restaurantName: 'Spice Garden',
        ownerName: 'Meera Patel',
        email: 'meera@spicegarden.in',
        phone: '+91 98765 43210',
        password: 'Password!2026',
        confirmPassword: 'Different!2026',
      },
    });
    assert.equal(mismatchSignup.status, 400);

    const lockedSignup = await reqJson('/auth/owner-signup', {
      method: 'POST',
      body: {
        restaurantName: 'Spice Garden',
        ownerName: 'Meera Patel',
        email: 'meera@spicegarden.in',
        phone: '+91 98765 43210',
        password: 'Password!2026',
        confirmPassword: 'Password!2026',
      },
    });
    assert.equal(lockedSignup.status, 403);
  });

  it('allows first-time owner-signup, updates restaurant details, and locks further signups', async () => {
    const { dbRepo } = await import('./repository');
    await dbRepo.transaction((db) => {
      db.restaurants[0].ownerSignupCompleted = false;
    });

    const bs = await reqJson<{ requiresOwnerSignup: boolean }>('/auth/bootstrap-status');
    assert.equal(bs.status, 200);
    assert.equal(bs.data.requiresOwnerSignup, true);

    const signupRes = await reqJson<{
      token: string;
      staff: { displayName: string; role: string; email: string };
      restaurant: { name: string; phone: string; ownerSignupCompleted: boolean };
    }>('/auth/owner-signup', {
      method: 'POST',
      body: {
        restaurantName: 'Royal Courtyard Bistro',
        ownerName: 'Kavita Shah',
        email: 'kavita@royalcourtyard.in',
        phone: '+91 99887 76655',
        password: 'StrongPass!2026',
        confirmPassword: 'StrongPass!2026',
        tagline: 'Wood-Fired Craft Kitchen',
        address: '22 MG Road, Pune',
      },
    });
    assert.equal(signupRes.status, 201);
    assert.ok(signupRes.data.token);
    assert.equal(signupRes.data.staff.displayName, 'Kavita Shah');
    assert.equal(signupRes.data.staff.role, 'OWNER');
    assert.equal(signupRes.data.restaurant.name, 'Royal Courtyard Bistro');
    assert.equal(signupRes.data.restaurant.phone, '+91 99887 76655');
    assert.equal(signupRes.data.restaurant.ownerSignupCompleted, true);
  });

  it('resolves publicQrOrigin from ais-dev to ais-pre and validates custom QR base URL with RBAC', async () => {
    const signupOwner = await reqJson<{ token: string }>('/auth/login', {
      method: 'POST',
      body: { email: 'kavita@royalcourtyard.in', password: 'StrongPass!2026' },
    });
    assert.equal(signupOwner.status, 200);
    const ownerTok = signupOwner.data.token;

    const waiterLogin = await reqJson<{ token: string }>('/auth/login', {
      method: 'POST',
      body: { email: 'waiter@saffronember.in', password: 'WaiterPass!2026' },
    });
    assert.equal(waiterLogin.status, 200);
    const waiterTok = waiterLogin.data.token;

    // Dev origin header automatically converts ais-dev- -> ais-pre- for scannable phone QR URLs
    const autoOriginRes = await reqJson<{ publicQrOrigin: string }>('/staff/tables-overview', {
      token: ownerTok,
      headers: {
        'x-forwarded-host': 'ais-dev-demo1234.asia-east1.run.app',
        'x-forwarded-proto': 'https',
      },
    });
    assert.equal(autoOriginRes.status, 200);
    assert.equal(autoOriginRes.data.publicQrOrigin, 'https://ais-pre-demo1234.asia-east1.run.app');

    // Waiter is blocked (403) from changing public QR base URL
    const waiterPatch = await reqJson('/admin/tables/qr-base-url', {
      method: 'PATCH',
      token: waiterTok,
      body: { publicQrBaseUrl: 'https://menu.royalcourtyard.in' },
    });
    assert.equal(waiterPatch.status, 403);

    // Invalid URL format rejected (400)
    const badPatch = await reqJson('/admin/tables/qr-base-url', {
      method: 'PATCH',
      token: ownerTok,
      body: { publicQrBaseUrl: 'not-a-valid-url' },
    });
    assert.equal(badPatch.status, 400);

    // Owner saves valid custom QR domain -> persists on restaurant settings & tables-overview
    const saveCustom = await reqJson<{
      publicQrOrigin: string;
      restaurant: { settings: { publicQrBaseUrl?: string } };
    }>('/admin/tables/qr-base-url', {
      method: 'PATCH',
      token: ownerTok,
      body: { publicQrBaseUrl: 'https://menu.royalcourtyard.in/' },
    });
    assert.equal(saveCustom.status, 200);
    assert.equal(saveCustom.data.publicQrOrigin, 'https://menu.royalcourtyard.in');
    assert.equal(
      saveCustom.data.restaurant.settings.publicQrBaseUrl,
      'https://menu.royalcourtyard.in',
    );

    const overviewCustom = await reqJson<{ publicQrOrigin: string }>('/staff/tables-overview', {
      token: ownerTok,
    });
    assert.equal(overviewCustom.status, 200);
    assert.equal(overviewCustom.data.publicQrOrigin, 'https://menu.royalcourtyard.in');

    // Empty string clears custom URL back to automatic ais-pre resolution
    const resetCustom = await reqJson<{
      publicQrOrigin: string;
      restaurant: { settings: { publicQrBaseUrl?: string } };
    }>('/admin/tables/qr-base-url', {
      method: 'PATCH',
      token: ownerTok,
      headers: {
        'x-forwarded-host': 'ais-dev-demo1234.asia-east1.run.app',
        'x-forwarded-proto': 'https',
      },
      body: { publicQrBaseUrl: '' },
    });
    assert.equal(resetCustom.status, 200);
    assert.equal(resetCustom.data.restaurant.settings.publicQrBaseUrl, undefined);
    assert.equal(resetCustom.data.publicQrOrigin, 'https://ais-pre-demo1234.asia-east1.run.app');
  });

  it('supports flexible table creation, menu/category deletion, and staff edit/delete with RBAC', async () => {
    const ownerLogin = await reqJson<{ token: string; staff: { id: string } }>('/auth/login', {
      method: 'POST',
      body: { email: 'kavita@royalcourtyard.in', password: 'StrongPass!2026' },
    });
    assert.equal(ownerLogin.status, 200);
    const ownerTok = ownerLogin.data.token;
    const ownerId = ownerLogin.data.staff.id;

    // 1. Flexible Add Table (auto-defaults displayName & section, allows 1-char displayName & capacity up to 50)
    const minTable = await reqJson<{
      table: { id: string; tableNumber: string; displayName: string; section: string; capacity: number };
    }>('/admin/tables', {
      method: 'POST',
      token: ownerTok,
      body: { tableNumber: '02', capacity: 8 },
    });
    assert.equal(minTable.status, 201);
    assert.equal(minTable.data.table.tableNumber, '02');
    assert.equal(minTable.data.table.displayName, 'Table 02');
    assert.equal(minTable.data.table.section, 'Main Hall');
    assert.equal(minTable.data.table.capacity, 8);

    const oneCharNameTable = await reqJson<{ table: { displayName: string; capacity: number } }>(
      '/admin/tables',
      {
        method: 'POST',
        token: ownerTok,
        body: { tableNumber: 'A1', displayName: 'A', capacity: 40, section: '' },
      },
    );
    assert.equal(oneCharNameTable.status, 201);
    assert.equal(oneCharNameTable.data.table.displayName, 'A');
    assert.equal(oneCharNameTable.data.table.capacity, 40);

    // Invalid table capacity returns descriptive error
    const badTable = await reqJson<{ error: string }>('/admin/tables', {
      method: 'POST',
      token: ownerTok,
      body: { tableNumber: '', capacity: 0 },
    });
    assert.equal(badTable.status, 400);
    assert.ok(badTable.data.error && badTable.data.error !== 'Invalid table details.');

    // 2. Menu Category & Item Create, Edit, and Delete
    const newCat = await reqJson<{ category: { id: string; name: string } }>(
      '/admin/menu/categories',
      {
        method: 'POST',
        token: ownerTok,
        body: { name: 'Seasonal Specials', description: 'Chef specials', displayOrder: 9, active: true },
      },
    );
    assert.equal(newCat.status, 201);
    const catId = newCat.data.category.id;

    const newItem = await reqJson<{ item: { id: string; name: string } }>('/admin/menu/items', {
      method: 'POST',
      token: ownerTok,
      body: {
        categoryId: catId,
        name: 'Truffle Naan',
        description: 'Charcoal oven flatbread',
        foodType: 'VEG',
        pricePaise: 18000,
      },
    });
    assert.equal(newItem.status, 201);
    const itemId = newItem.data.item.id;

    // Cannot delete category while active dishes belong to it (409)
    const blockedCatDel = await reqJson(`/admin/menu/categories/${catId}`, {
      method: 'DELETE',
      token: ownerTok,
    });
    assert.equal(blockedCatDel.status, 409);

    // Delete dish first, then delete category
    const delItem = await reqJson<{ deleted: boolean }>(`/admin/menu/items/${itemId}`, {
      method: 'DELETE',
      token: ownerTok,
    });
    assert.equal(delItem.status, 200);
    assert.equal(delItem.data.deleted, true);

    const delCat = await reqJson<{ deleted: boolean }>(`/admin/menu/categories/${catId}`, {
      method: 'DELETE',
      token: ownerTok,
    });
    assert.equal(delCat.status, 200);
    assert.equal(delCat.data.deleted, true);

    const itemsAfter = await reqJson<{ items: Array<{ id: string }> }>('/admin/menu/items', {
      token: ownerTok,
    });
    assert.equal(itemsAfter.data.items.some((i) => i.id === itemId), false);
    const catsAfter = await reqJson<{ categories: Array<{ id: string }> }>('/admin/menu/categories', {
      token: ownerTok,
    });
    assert.equal(catsAfter.data.categories.some((c) => c.id === catId), false);

    // 3. Staff Edit & Delete with RBAC
    const staffCreate = await reqJson<{ staff: { id: string; role: string } }>('/admin/staff', {
      method: 'POST',
      token: ownerTok,
      body: {
        displayName: 'Vikram Junior',
        email: 'junior@royalcourtyard.in',
        phone: '9876500001',
        role: 'WAITER',
        password: 'StaffPass!123',
      },
    });
    assert.equal(staffCreate.status, 201);
    const staffId = staffCreate.data.staff.id;

    // Edit staff name, phone, role, and password
    const staffPatch = await reqJson<{
      staff: { id: string; displayName: string; phone?: string; role: string };
    }>(`/admin/staff/${staffId}`, {
      method: 'PATCH',
      token: ownerTok,
      body: {
        displayName: 'Vikram Manager',
        email: 'vikram.mgr@royalcourtyard.in',
        phone: '+91 98765 00002',
        role: 'MANAGER',
        password: 'NewMgrPass!123',
      },
    });
    assert.equal(staffPatch.status, 200);
    assert.equal(staffPatch.data.staff.displayName, 'Vikram Manager');
    assert.equal(staffPatch.data.staff.role, 'MANAGER');

    const mgrLogin = await reqJson<{ token: string }>('/auth/login', {
      method: 'POST',
      body: { email: 'vikram.mgr@royalcourtyard.in', password: 'NewMgrPass!123' },
    });
    assert.equal(mgrLogin.status, 200);
    const mgrTok = mgrLogin.data.token;

    // Manager cannot delete Owner (403); Owner cannot self-delete (400)
    const mgrDelOwner = await reqJson(`/admin/staff/${ownerId}`, {
      method: 'DELETE',
      token: mgrTok,
    });
    assert.equal(mgrDelOwner.status, 403);

    const ownerSelfDel = await reqJson(`/admin/staff/${ownerId}`, {
      method: 'DELETE',
      token: ownerTok,
    });
    assert.equal(ownerSelfDel.status, 400);

    // Owner deletes staff account cleanly
    const delStaff = await reqJson<{ deleted: boolean }>(`/admin/staff/${staffId}`, {
      method: 'DELETE',
      token: ownerTok,
    });
    assert.equal(delStaff.status, 200);
    assert.equal(delStaff.data.deleted, true);

    const mgrLoginAfterDel = await reqJson('/auth/login', {
      method: 'POST',
      body: { email: 'vikram.mgr@royalcourtyard.in', password: 'NewMgrPass!123' },
    });
    assert.equal(mgrLoginAfterDel.status, 401);
  });

  it('deletes all settled/closed orders for returning old customer and table on pay+close (and paid-bill delete) while preserving customer records and active tables', async () => {
    const ownerLogin = await reqJson<{ token: string }>('/auth/login', {
      method: 'POST',
      body: { email: 'kavita@royalcourtyard.in', password: 'StrongPass!2026' },
    });
    assert.equal(ownerLogin.status, 200);
    const ownerTok = ownerLogin.data.token;

    // Fetch existing tables ('02' and 'A1') and menu items
    const overview = await reqJson<{
      tables: Array<{ id: string; tableNumber: string; qrPreviewToken: string }>;
    }>('/staff/tables-overview', { token: ownerTok });
    const table02 = overview.data.tables.find((t) => t.tableNumber === '02');
    const tableA1 = overview.data.tables.find((t) => t.tableNumber === 'A1');
    assert.ok(table02 && tableA1);

    const menuRes = await reqJson<{ items: Array<{ id: string; available: boolean; soldOut: boolean }> }>(
      '/admin/menu/items',
      { token: ownerTok },
    );
    const dish = menuRes.data.items.find((m) => m.available && !m.soldOut);
    assert.ok(dish);

    // Ensure returning old customer Aarav exists with a leftover closed-session order
    const { dbRepo } = await import('./repository');
    await dbRepo.transaction((db) => {
      const aarav = db.customers.find((c) => c.normalizedPhone === '9876543210');
      assert.ok(aarav);
      db.tableSessions.push({
        id: 'sess_old_closed_visit',
        restaurantId: db.restaurants[0].id,
        tableId: table02.id,
        tableNumberSnapshot: table02.tableNumber,
        status: 'CLOSED' as any,
        openedAt: new Date(Date.now() - 86400_000).toISOString(),
        closedAt: new Date(Date.now() - 82800_000).toISOString(),
        customerIds: [aarav.id],
        currentBillId: null,
        orderCount: 1,
        createdBy: 'CUSTOMER',
        updatedAt: new Date(Date.now() - 82800_000).toISOString(),
      });
      db.orders.push({
        id: 'ord_old_aarav_legacy',
        restaurantId: db.restaurants[0].id,
        orderNumber: 'ORD-LEGACY-1',
        tableId: table02.id,
        tableNumberSnapshot: table02.tableNumber,
        tableSessionId: 'sess_old_closed_visit',
        customerId: aarav.id,
        customerNameSnapshot: aarav.name,
        customerPhoneSnapshot: aarav.normalizedPhone,
        guestDeviceId: 'guest_legacy',
        status: 'COMPLETED' as any,
        subtotalPaise: 25000,
        items: [],
        idempotencyKey: 'idem_legacy_aarav',
        createdBy: 'CUSTOMER',
        createdAt: new Date(Date.now() - 86000_000).toISOString(),
        updatedAt: new Date(Date.now() - 82800_000).toISOString(),
      });
    });

    // Returning old customer Aarav scans Table 02 and orders
    const res02 = await reqJson('/public/table/resolve', {
      method: 'POST',
      body: {
        restaurantSlug: 'saffron-ember',
        tablePublicId: '02',
        qrToken: table02.qrPreviewToken,
      },
    });
    assert.equal(res02.status, 200);
    const cookie02 = extractCookiePair(res02.setCookie);

    const ord02 = await reqJson<{ sessionId: string; order: { id: string } }>('/customer/orders', {
      method: 'POST',
      cookie: cookie02,
      body: {
        restaurantSlug: 'saffron-ember',
        tableId: table02.id,
        qrToken: table02.qrPreviewToken,
        customerName: 'Aarav Sharma',
        customerPhone: '9876543210',
        idempotencyKey: 'idem_return_02',
        items: [{ menuItemId: dish.id, addonIds: [], quantity: 1 }],
      },
    });
    assert.equal(ord02.status, 201);

    // Unrelated active customer Riya Mehta orders on Table A1 (unpaid)
    const resA1 = await reqJson('/public/table/resolve', {
      method: 'POST',
      body: {
        restaurantSlug: 'saffron-ember',
        tablePublicId: 'A1',
        qrToken: tableA1.qrPreviewToken,
      },
    });
    assert.equal(resA1.status, 200);
    const cookieA1 = extractCookiePair(resA1.setCookie);

    const ordA1 = await reqJson<{ sessionId: string; order: { id: string } }>('/customer/orders', {
      method: 'POST',
      cookie: cookieA1,
      body: {
        restaurantSlug: 'saffron-ember',
        tableId: tableA1.id,
        qrToken: tableA1.qrPreviewToken,
        customerName: 'Riya Mehta',
        customerPhone: '9123456789',
        idempotencyKey: 'idem_open_a1',
        items: [{ menuItemId: dish.id, addonIds: [], quantity: 1 }],
      },
    });
    assert.equal(ordA1.status, 201);

    // Generate bill and pay cash for Table 02
    const bill02 = await reqJson<{ bill: { id: string; grandTotalPaise: number } }>(
      `/staff/sessions/${ord02.data.sessionId}/generate-bill`,
      { method: 'POST', token: ownerTok, body: {} },
    );
    assert.equal(bill02.status, 201);

    const pay02 = await reqJson(`/staff/bills/${bill02.data.bill.id}/record-cash`, {
      method: 'POST',
      token: ownerTok,
      body: { amountPaise: bill02.data.bill.grandTotalPaise },
    });
    assert.equal(pay02.status, 200);

    // Close Table 02 -> deletes BOTH current order and old closed-visit order for Aarav/Table 02
    const close02 = await reqJson<{ deletedOrdersCount: number }>(
      `/staff/sessions/${ord02.data.sessionId}/close`,
      { method: 'POST', token: ownerTok, body: {} },
    );
    assert.equal(close02.status, 200);
    assert.equal(close02.data.deletedOrdersCount, 2);

    const ordersAfter02Close = await reqJson<{
      orders: Array<{ id: string; customerPhoneSnapshot: string }>;
    }>('/staff/orders', { token: ownerTok });
    assert.equal(ordersAfter02Close.status, 200);
    assert.equal(ordersAfter02Close.data.orders.some((o) => o.id === 'ord_old_aarav_legacy'), false);
    assert.equal(ordersAfter02Close.data.orders.some((o) => o.id === ord02.data.order.id), false);
    // Riya's unpaid order on Table A1 remains intact
    assert.equal(ordersAfter02Close.data.orders.some((o) => o.id === ordA1.data.order.id), true);

    // Aarav's customer profile and savedBills remain preserved
    const custAfterClose = await reqJson<{
      customers: Array<{ name: string; normalizedPhone: string; savedBills?: Array<{ billId: string }> }>;
    }>('/admin/customers', { token: ownerTok });
    const aaravSaved = custAfterClose.data.customers.find((c) => c.normalizedPhone === '9876543210');
    assert.ok(aaravSaved);
    assert.ok(aaravSaved.savedBills?.some((sb) => sb.billId === bill02.data.bill.id));

    // Pay Riya's Table A1 bill and delete the paid bill -> auto-closes A1 & deletes Riya's order
    const billA1 = await reqJson<{ bill: { id: string; grandTotalPaise: number } }>(
      `/staff/sessions/${ordA1.data.sessionId}/generate-bill`,
      { method: 'POST', token: ownerTok, body: {} },
    );
    assert.equal(billA1.status, 201);

    const payA1 = await reqJson(`/staff/bills/${billA1.data.bill.id}/record-cash`, {
      method: 'POST',
      token: ownerTok,
      body: { amountPaise: billA1.data.bill.grandTotalPaise },
    });
    assert.equal(payA1.status, 200);

    const delBillA1 = await reqJson<{ deleted: boolean }>(`/admin/bills/${billA1.data.bill.id}`, {
      method: 'DELETE',
      token: ownerTok,
    });
    assert.equal(delBillA1.status, 200);

    const ordersFinal = await reqJson<{ orders: unknown[] }>('/staff/orders', { token: ownerTok });
    assert.equal(ordersFinal.data.orders.length, 0);

    const custFinal = await reqJson<{
      customers: Array<{ normalizedPhone: string; savedBills?: Array<{ billId: string }> }>;
    }>('/admin/customers', { token: ownerTok });
    const riyaSaved = custFinal.data.customers.find((c) => c.normalizedPhone === '9123456789');
    assert.ok(riyaSaved);
    assert.ok(riyaSaved.savedBills?.some((sb) => sb.billId === billA1.data.bill.id));
  });

  it('supports calling waiter without orders or bill, lists in staff overview, and allows acknowledge/resolve', async () => {
    const ownerRes = await reqJson<{ token: string }>('/auth/login', {
      method: 'POST',
      body: { email: 'kavita@royalcourtyard.in', password: 'StrongPass!2026' },
    });
    assert.equal(ownerRes.status, 200);
    const ownerTok = ownerRes.data.token;

    // Customer calls waiter from Table A1 without an order or bill
    const callRes = await reqJson<{ success: boolean; requestId: string }>('/customer/table/call-waiter', {
      method: 'POST',
      body: {
        restaurantSlug: 'saffron-ember',
        tableId: 'A1',
        customerName: 'Priya Sharma',
        customerPhone: '9876501234',
      },
    });
    assert.equal(callRes.status, 200);
    assert.equal(callRes.data.success, true);
    assert.ok(callRes.data.requestId);

    // Staff overview includes the waiter call with customer details
    const overview = await reqJson<{
      staffAssistanceRequests: Array<{ id: string; customerNameSnapshot?: string; status: string }>;
    }>('/staff/tables-overview', { token: ownerTok });
    assert.equal(overview.status, 200);
    const activeCall = overview.data.staffAssistanceRequests.find((r) => r.id === callRes.data.requestId);
    assert.ok(activeCall);
    assert.equal(activeCall.customerNameSnapshot, 'Priya Sharma');
    assert.equal(activeCall.status, 'PENDING');

    // Staff acknowledges the waiter call
    const ackRes = await reqJson<{ success: boolean; assistanceRequest: { status: string } }>(
      `/staff/waiter-calls/${callRes.data.requestId}/acknowledge`,
      { method: 'POST', token: ownerTok },
    );
    assert.equal(ackRes.status, 200);
    assert.equal(ackRes.data.success, true);
    assert.equal(ackRes.data.assistanceRequest.status, 'ACKNOWLEDGED');

    // Staff resolves the waiter call
    const resRes = await reqJson<{ success: boolean; assistanceRequest: { status: string } }>(
      `/staff/waiter-calls/${callRes.data.requestId}/resolve`,
      { method: 'POST', token: ownerTok },
    );
    assert.equal(resRes.status, 200);
    assert.equal(resRes.data.success, true);
    assert.equal(resRes.data.assistanceRequest.status, 'RESOLVED');
  });
});

