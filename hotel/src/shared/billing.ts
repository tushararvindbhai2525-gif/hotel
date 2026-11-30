import {
  BillLineItemSnapshot,
  BillStatus,
  BillTaxLine,
  GeofenceConfig,
  OrderAddonSnapshot,
  OrderRecord,
  OrderStatus,
  PaymentStatus,
  ServiceChargeConfig,
  StaffRole,
  TableSession,
  TableSessionStatus,
  TaxRule,
} from './types';

export function formatPaiseToINR(paise: number): string {
  const isNegative = paise < 0;
  const absPaise = Math.abs(Math.round(paise));
  const rupees = absPaise / 100;
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: absPaise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(rupees);
  return `${isNegative ? '-' : ''}₹${formatted}`;
}

export function formatPaiseToINRFixed(paise: number): string {
  const isNegative = paise < 0;
  const absPaise = Math.abs(Math.round(paise));
  const rupees = absPaise / 100;
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(rupees);
  return `${isNegative ? '-' : ''}₹${formatted}`;
}

export function normalizePhone(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

export function isValidIndianPhone(rawPhone: string): boolean {
  const normalized = normalizePhone(rawPhone);
  return /^[6-9]\d{9}$/.test(normalized);
}

export function calculateOrderLineTotalPaise(params: {
  baseUnitPricePaise: number;
  variantDeltaPaise: number;
  addons: Pick<OrderAddonSnapshot, 'pricePaise'>[];
  quantity: number;
}): { unitTotalPaise: number; lineSubtotalPaise: number } {
  const addonsSum = params.addons.reduce((acc, a) => acc + Math.round(a.pricePaise), 0);
  const unitTotalPaise = Math.round(params.baseUnitPricePaise) + Math.round(params.variantDeltaPaise) + addonsSum;
  const qty = Math.max(1, Math.round(params.quantity));
  return {
    unitTotalPaise,
    lineSubtotalPaise: unitTotalPaise * qty,
  };
}

export interface BillCalculationInput {
  orders: OrderRecord[];
  taxRules: TaxRule[];
  serviceCharge: ServiceChargeConfig;
  discountPaise: number;
}

export interface BillCalculationResult {
  lineItems: BillLineItemSnapshot[];
  subtotalPaise: number;
  discountPaise: number;
  serviceChargePaise: number;
  taxLines: BillTaxLine[];
  totalTaxPaise: number;
  grandTotalPaise: number;
}

/**
 * Deterministic integer-paise bill calculator.
 * Never hardcodes GST rates; computes strictly from configured TaxRule[] and ServiceChargeConfig.
 */
export function calculateBillTotals(input: BillCalculationInput): BillCalculationResult {
  const eligibleOrders = input.orders.filter(
    (o) => o.status !== OrderStatus.CANCELLED && o.status !== OrderStatus.VOIDED,
  );

  const lineItems: BillLineItemSnapshot[] = [];
  let subtotalPaise = 0;

  for (const order of eligibleOrders) {
    for (const item of order.items) {
      if (item.voided) continue;
      const addonsSummary =
        item.addons.length > 0 ? item.addons.map((a) => a.name).join(', ') : undefined;
      lineItems.push({
        orderId: order.id,
        orderNumber: order.orderNumber,
        menuItemId: item.menuItemId,
        name: item.nameSnapshot,
        variantName: item.variantNameSnapshot,
        addonsSummary,
        quantity: item.quantity,
        unitPricePaise: item.unitTotalPaise,
        lineTotalPaise: item.lineSubtotalPaise,
        taxCode: item.taxCodeSnapshot,
      });
      subtotalPaise += item.lineSubtotalPaise;
    }
  }

  const clampedDiscountPaise = Math.max(0, Math.min(Math.round(input.discountPaise), subtotalPaise));
  const netAfterDiscount = subtotalPaise - clampedDiscountPaise;

  const serviceChargePaise =
    input.serviceCharge.enabled && input.serviceCharge.rateBasisPoints > 0
      ? Math.round((netAfterDiscount * input.serviceCharge.rateBasisPoints) / 10000)
      : 0;

  // Group line amounts by taxCode, then proportionally apply discount (and serviceCharge if applyBeforeTax)
  const amountByTaxCode = new Map<string, number>();
  for (const line of lineItems) {
    amountByTaxCode.set(line.taxCode, (amountByTaxCode.get(line.taxCode) ?? 0) + line.lineTotalPaise);
  }

  const activeTaxRules = input.taxRules.filter((r) => r.active && r.rateBasisPoints > 0);
  const taxLines: BillTaxLine[] = [];
  let totalExclusiveTaxPaise = 0;

  for (const rule of activeTaxRules) {
    const codeSubtotal =
      rule.taxCode === 'ALL'
        ? subtotalPaise
        : (amountByTaxCode.get(rule.taxCode) ?? 0);

    if (codeSubtotal <= 0 || subtotalPaise <= 0) {
      continue;
    }

    // Proportional discount allocation in integer paise
    const proportionalDiscount = Math.round((clampedDiscountPaise * codeSubtotal) / subtotalPaise);
    const proportionalServiceCharge = input.serviceCharge.applyBeforeTax
      ? Math.round((serviceChargePaise * codeSubtotal) / subtotalPaise)
      : 0;

    const baseAmount = Math.max(0, codeSubtotal - proportionalDiscount + proportionalServiceCharge);

    if (rule.inclusive) {
      // Tax is already included in baseAmount: tax = base - base / (1 + r)
      const taxAmountPaise = Math.round(
        (baseAmount * rule.rateBasisPoints) / (10000 + rule.rateBasisPoints),
      );
      const taxableAmountPaise = baseAmount - taxAmountPaise;
      taxLines.push({
        taxRuleId: rule.id,
        name: rule.name,
        rateBasisPoints: rule.rateBasisPoints,
        inclusive: true,
        taxableAmountPaise,
        taxAmountPaise,
      });
    } else {
      const taxAmountPaise = Math.round((baseAmount * rule.rateBasisPoints) / 10000);
      taxLines.push({
        taxRuleId: rule.id,
        name: rule.name,
        rateBasisPoints: rule.rateBasisPoints,
        inclusive: false,
        taxableAmountPaise: baseAmount,
        taxAmountPaise,
      });
      totalExclusiveTaxPaise += taxAmountPaise;
    }
  }

  const totalTaxPaise = taxLines.reduce((acc, t) => acc + t.taxAmountPaise, 0);
  const grandTotalPaise = netAfterDiscount + serviceChargePaise + totalExclusiveTaxPaise;

  return {
    lineItems,
    subtotalPaise,
    discountPaise: clampedDiscountPaise,
    serviceChargePaise,
    taxLines,
    totalTaxPaise,
    grandTotalPaise,
  };
}

// --- State Machine Validation ---

const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  [OrderStatus.NEW]: [OrderStatus.ACCEPTED, OrderStatus.PREPARING, OrderStatus.CANCELLED, OrderStatus.VOIDED],
  [OrderStatus.ACCEPTED]: [OrderStatus.PREPARING, OrderStatus.CANCELLED, OrderStatus.VOIDED],
  [OrderStatus.PREPARING]: [OrderStatus.READY, OrderStatus.CANCELLED, OrderStatus.VOIDED],
  [OrderStatus.READY]: [OrderStatus.SERVED, OrderStatus.VOIDED],
  [OrderStatus.SERVED]: [OrderStatus.COMPLETED, OrderStatus.VOIDED],
  [OrderStatus.COMPLETED]: [OrderStatus.VOIDED],
  [OrderStatus.CANCELLED]: [],
  [OrderStatus.VOIDED]: [],
};

export function canTransitionOrder(
  from: OrderStatus,
  to: OrderStatus,
  role: StaffRole,
): { allowed: boolean; reason?: string } {
  if (from === to) {
    return { allowed: false, reason: 'Order is already in this status.' };
  }
  const nextList = ORDER_TRANSITIONS[from] ?? [];
  if (!nextList.includes(to)) {
    return { allowed: false, reason: `Cannot transition order from ${from} to ${to}.` };
  }
  if (role === StaffRole.KITCHEN) {
    const kitchenAllowed = [OrderStatus.ACCEPTED, OrderStatus.PREPARING, OrderStatus.READY];
    if (!kitchenAllowed.includes(to)) {
      return { allowed: false, reason: 'Kitchen role can only move orders to ACCEPTED, PREPARING, or READY.' };
    }
  }
  if (role === StaffRole.CASHIER) {
    return { allowed: false, reason: 'Cashier role cannot modify kitchen order statuses.' };
  }
  if (to === OrderStatus.CANCELLED || to === OrderStatus.VOIDED) {
    if (role !== StaffRole.OWNER && role !== StaffRole.MANAGER && role !== StaffRole.WAITER) {
      return { allowed: false, reason: 'Only Waiter, Manager, or Owner can cancel or void orders.' };
    }
  }
  return { allowed: true };
}

const SESSION_TRANSITIONS: Record<TableSessionStatus, TableSessionStatus[]> = {
  [TableSessionStatus.OPEN]: [
    TableSessionStatus.BILL_REQUESTED,
    TableSessionStatus.BILL_ASSIGNED,
    TableSessionStatus.BILL_ISSUED,
    TableSessionStatus.VOIDED,
  ],
  [TableSessionStatus.BILL_REQUESTED]: [
    TableSessionStatus.OPEN, // If customer cancels bill request before waiter accepts
    TableSessionStatus.BILL_ASSIGNED,
    TableSessionStatus.BILL_ISSUED,
    TableSessionStatus.VOIDED,
  ],
  [TableSessionStatus.BILL_ASSIGNED]: [
    TableSessionStatus.BILL_ISSUED,
    TableSessionStatus.OPEN,
    TableSessionStatus.VOIDED,
  ],
  [TableSessionStatus.BILL_ISSUED]: [
    TableSessionStatus.PAID_AWAITING_CLOSE,
    TableSessionStatus.OPEN, // Only via authorized bill void/reopen
    TableSessionStatus.VOIDED,
  ],
  [TableSessionStatus.PAID_AWAITING_CLOSE]: [
    TableSessionStatus.CLOSED,
    TableSessionStatus.OPEN, // Authorized reopen with reason
  ],
  [TableSessionStatus.CLOSED]: [],
  [TableSessionStatus.VOIDED]: [],
};

export function canTransitionSession(from: TableSessionStatus, to: TableSessionStatus): boolean {
  return (SESSION_TRANSITIONS[from] ?? []).includes(to);
}

export function isBillPayableStatus(status: BillStatus): boolean {
  return status === BillStatus.ISSUED;
}

export function isPaymentSuccessfulStatus(status: PaymentStatus): boolean {
  return status === PaymentStatus.SUCCEEDED || status === PaymentStatus.CASH_RECORDED;
}

// --- Geofence Math ---

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function isPointInPolygon(
  lat: number,
  lng: number,
  polygon: Array<{ lat: number; lng: number }>,
): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].lat;
    const yi = polygon[i].lng;
    const xj = polygon[j].lat;
    const yj = polygon[j].lng;
    const intersect = yi > lng !== yj > lng && lat < ((xj - xi) * (lng - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export interface GeofenceValidationInput {
  lat: number;
  lng: number;
  accuracyMeters: number;
  timestampMs: number;
  geofence: GeofenceConfig;
  nowMs?: number;
}

export interface GeofenceValidationResult {
  valid: boolean;
  result: 'VERIFIED' | 'OUTSIDE' | 'INACCURATE' | 'STALE';
  distanceMeters: number;
  message: string;
}

export function validateGeofence(input: GeofenceValidationInput): GeofenceValidationResult {
  const now = input.nowMs ?? Date.now();
  const distanceMeters = Math.round(
    haversineMeters(input.lat, input.lng, input.geofence.centerLat, input.geofence.centerLng),
  );

  // Reject stale readings older than 3 minutes or future timestamps > 1 minute
  if (now - input.timestampMs > 180_000 || input.timestampMs - now > 60_000) {
    return {
      valid: false,
      result: 'STALE',
      distanceMeters,
      message: 'Location reading is stale. Please refresh your location and try again.',
    };
  }

  if (!input.geofence.enforceGeofence) {
    return {
      valid: true,
      result: 'VERIFIED',
      distanceMeters,
      message: 'On-premises location verified.',
    };
  }

  if (!Number.isFinite(input.accuracyMeters) || input.accuracyMeters > input.geofence.maxAccuracyMeters) {
    return {
      valid: false,
      result: 'INACCURATE',
      distanceMeters,
      message: `GPS accuracy (${Math.round(input.accuracyMeters)}m) exceeds the ${input.geofence.maxAccuracyMeters}m limit. Retry near a window or ask staff for a 1-time code.`,
    };
  }

  let inside = false;
  if (input.geofence.mode === 'POLYGON' && input.geofence.polygon.length >= 3) {
    inside = isPointInPolygon(input.lat, input.lng, input.geofence.polygon);
  } else {
    inside = distanceMeters <= input.geofence.radiusMeters;
  }

  if (!inside) {
    return {
      valid: false,
      result: 'OUTSIDE',
      distanceMeters,
      message: `Your device appears to be ${distanceMeters}m away from the restaurant (allowed radius: ${input.geofence.radiusMeters}m). Dine-in orders can only be submitted on-premises.`,
    };
  }

  return {
    valid: true,
    result: 'VERIFIED',
    distanceMeters,
    message: 'Table location verified.',
  };
}

export function canDeleteTable(params: {
  tableId: string;
  sessions: Pick<TableSession, 'tableId' | 'status'>[];
}): { allowed: boolean; reason?: string } {
  const activeSession = params.sessions.find(
    (s) =>
      s.tableId === params.tableId &&
      s.status !== TableSessionStatus.CLOSED &&
      s.status !== TableSessionStatus.VOIDED,
  );
  if (activeSession) {
    return {
      allowed: false,
      reason: 'Close or settle the active dining session on this table before deleting it.',
    };
  }
  return { allowed: true };
}

