import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateBillTotals,
  calculateOrderLineTotalPaise,
  canDeleteTable,
  canTransitionOrder,
  canTransitionSession,
  formatPaiseToINR,
  normalizePhone,
  validateGeofence,
} from './billing';
import {
  FoodType,
  GeofenceConfig,
  OrderRecord,
  OrderStatus,
  StaffRole,
  TableSessionStatus,
  TaxRule,
} from './types';

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    id: 'ord-1',
    restaurantId: 'rest-1',
    orderNumber: 'ORD-1001',
    tableId: 'tbl-1',
    tableNumberSnapshot: 'T01',
    tableSessionId: 'sess-1',
    customerId: 'cust-1',
    customerNameSnapshot: 'Aarav',
    customerPhoneSnapshot: '9876543210',
    guestDeviceId: 'dev-1',
    status: OrderStatus.SERVED,
    subtotalPaise: 50000,
    items: [
      {
        id: 'li-1',
        menuItemId: 'item-1',
        nameSnapshot: 'Butter Chicken',
        foodTypeSnapshot: FoodType.NON_VEG,
        taxCodeSnapshot: 'STANDARD',
        baseUnitPricePaise: 45000,
        variantDeltaPaise: 0,
        addons: [{ addonId: 'a1', name: 'Extra Butter', pricePaise: 5000 }],
        quantity: 1,
        unitTotalPaise: 50000,
        lineSubtotalPaise: 50000,
      },
    ],
    idempotencyKey: 'idem-1',
    createdBy: 'CUSTOMER',
    createdAt: '2026-11-29T10:00:00Z',
    updatedAt: '2026-11-29T10:00:00Z',
    ...overrides,
  };
}

test('formatPaiseToINR formats integer paise cleanly', () => {
  assert.equal(formatPaiseToINR(12550), '₹125.50');
  assert.equal(formatPaiseToINR(50000), '₹500');
  assert.equal(formatPaiseToINR(125000), '₹1,250');
});

test('normalizePhone handles +91 and leading zero', () => {
  assert.equal(normalizePhone('+91 98765-43210'), '9876543210');
  assert.equal(normalizePhone('09876543210'), '9876543210');
});

test('calculateOrderLineTotalPaise combines base, variant, addons, and quantity in paise', () => {
  const res = calculateOrderLineTotalPaise({
    baseUnitPricePaise: 32000,
    variantDeltaPaise: 8000,
    addons: [{ pricePaise: 4500 }, { pricePaise: 2500 }],
    quantity: 2,
  });
  assert.equal(res.unitTotalPaise, 47000);
  assert.equal(res.lineSubtotalPaise, 94000);
});

test('calculateBillTotals combines multiple orders, applies discount, service charge, and configurable exclusive taxes', () => {
  const taxRules: TaxRule[] = [
    { id: 't1', name: 'CGST', rateBasisPoints: 250, taxCode: 'STANDARD', inclusive: false, active: true },
    { id: 't2', name: 'SGST', rateBasisPoints: 250, taxCode: 'STANDARD', inclusive: false, active: true },
  ];
  const order1 = makeOrder({ id: 'ord-1', orderNumber: 'ORD-1' });
  const order2 = makeOrder({
    id: 'ord-2',
    orderNumber: 'ORD-2',
    items: [
      {
        id: 'li-2',
        menuItemId: 'item-2',
        nameSnapshot: 'Garlic Naan',
        foodTypeSnapshot: FoodType.VEG,
        taxCodeSnapshot: 'STANDARD',
        baseUnitPricePaise: 9000,
        variantDeltaPaise: 0,
        addons: [],
        quantity: 2,
        unitTotalPaise: 9000,
        lineSubtotalPaise: 18000,
      },
    ],
  });
  const cancelledOrder = makeOrder({ id: 'ord-3', status: OrderStatus.CANCELLED });

  const result = calculateBillTotals({
    orders: [order1, order2, cancelledOrder],
    taxRules,
    serviceCharge: { enabled: true, rateBasisPoints: 500, label: 'Service Charge', applyBeforeTax: false },
    discountPaise: 8000,
  });

  // Subtotal = 50000 + 18000 = 68000; cancelled order excluded
  assert.equal(result.subtotalPaise, 68000);
  // Net = 68000 - 8000 = 60000
  // Service charge 5% = 3000
  assert.equal(result.serviceChargePaise, 3000);
  // CGST 2.5% on 60000 = 1500, SGST 2.5% on 60000 = 1500
  assert.equal(result.totalTaxPaise, 3000);
  assert.equal(result.grandTotalPaise, 60000 + 3000 + 3000);
});

test('calculateBillTotals supports tax-inclusive pricing without double-adding tax', () => {
  const taxRules: TaxRule[] = [
    { id: 't1', name: 'CGST (Incl.)', rateBasisPoints: 250, taxCode: 'STANDARD', inclusive: true, active: true },
    { id: 't2', name: 'SGST (Incl.)', rateBasisPoints: 250, taxCode: 'STANDARD', inclusive: true, active: true },
  ];
  const order = makeOrder({
    items: [
      {
        id: 'li-1',
        menuItemId: 'item-1',
        nameSnapshot: 'Thali',
        foodTypeSnapshot: FoodType.VEG,
        taxCodeSnapshot: 'STANDARD',
        baseUnitPricePaise: 42000,
        variantDeltaPaise: 0,
        addons: [],
        quantity: 1,
        unitTotalPaise: 42000,
        lineSubtotalPaise: 42000,
      },
    ],
  });
  const result = calculateBillTotals({
    orders: [order],
    taxRules,
    serviceCharge: { enabled: false, rateBasisPoints: 0, label: 'Service Charge', applyBeforeTax: false },
    discountPaise: 0,
  });
  assert.equal(result.grandTotalPaise, 42000);
  assert.ok(result.totalTaxPaise > 0);
});

test('order and session state machine transitions enforce role boundaries', () => {
  assert.equal(canTransitionOrder(OrderStatus.NEW, OrderStatus.ACCEPTED, StaffRole.KITCHEN).allowed, true);
  assert.equal(canTransitionOrder(OrderStatus.READY, OrderStatus.SERVED, StaffRole.KITCHEN).allowed, false);
  assert.equal(canTransitionOrder(OrderStatus.READY, OrderStatus.SERVED, StaffRole.WAITER).allowed, true);
  assert.equal(canTransitionOrder(OrderStatus.NEW, OrderStatus.SERVED, StaffRole.OWNER).allowed, false);
  assert.equal(canTransitionSession(TableSessionStatus.PAID_AWAITING_CLOSE, TableSessionStatus.CLOSED), true);
  assert.equal(canTransitionSession(TableSessionStatus.OPEN, TableSessionStatus.CLOSED), false);
});

test('geofence validation rejects outside, inaccurate, and stale coordinates', () => {
  const geofence: GeofenceConfig = {
    mode: 'RADIUS',
    centerLat: 19.076,
    centerLng: 72.8777,
    radiusMeters: 100,
    polygon: [],
    maxAccuracyMeters: 50,
    sessionValidityMinutes: 10,
    enforceGeofence: true,
  };
  const now = 1_700_000_000_000;

  assert.equal(
    validateGeofence({ lat: 19.0761, lng: 72.8777, accuracyMeters: 15, timestampMs: now - 1000, geofence, nowMs: now }).valid,
    true,
  );
  assert.equal(
    validateGeofence({ lat: 19.09, lng: 72.8777, accuracyMeters: 15, timestampMs: now - 1000, geofence, nowMs: now }).result,
    'OUTSIDE',
  );
  assert.equal(
    validateGeofence({ lat: 19.076, lng: 72.8777, accuracyMeters: 120, timestampMs: now - 1000, geofence, nowMs: now }).result,
    'INACCURATE',
  );
  assert.equal(
    validateGeofence({ lat: 19.076, lng: 72.8777, accuracyMeters: 15, timestampMs: now - 300_000, geofence, nowMs: now }).result,
    'STALE',
  );
});

test('canDeleteTable blocks tables with active sessions and allows closed/voided history', () => {
  assert.equal(canDeleteTable({ tableId: 'tbl-1', sessions: [] }).allowed, true);
  assert.equal(
    canDeleteTable({
      tableId: 'tbl-1',
      sessions: [
        { tableId: 'tbl-1', status: TableSessionStatus.CLOSED },
        { tableId: 'tbl-1', status: TableSessionStatus.VOIDED },
      ],
    }).allowed,
    true,
  );
  assert.equal(
    canDeleteTable({
      tableId: 'tbl-1',
      sessions: [{ tableId: 'tbl-1', status: TableSessionStatus.OPEN }],
    }).allowed,
    false,
  );
  assert.equal(
    canDeleteTable({
      tableId: 'tbl-1',
      sessions: [{ tableId: 'tbl-1', status: TableSessionStatus.BILL_ISSUED }],
    }).allowed,
    false,
  );
  assert.equal(
    canDeleteTable({
      tableId: 'tbl-1',
      sessions: [{ tableId: 'tbl-2', status: TableSessionStatus.OPEN }],
    }).allowed,
    true,
  );
});

