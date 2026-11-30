export enum StaffRole {
  OWNER = 'OWNER',
  MANAGER = 'MANAGER',
  WAITER = 'WAITER',
  KITCHEN = 'KITCHEN',
  CASHIER = 'CASHIER',
}

export enum FoodType {
  VEG = 'VEG',
  NON_VEG = 'NON_VEG',
  EGG = 'EGG',
}

export enum OrderStatus {
  NEW = 'NEW',
  ACCEPTED = 'ACCEPTED',
  PREPARING = 'PREPARING',
  READY = 'READY',
  SERVED = 'SERVED',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
  VOIDED = 'VOIDED',
}

export enum TableSessionStatus {
  OPEN = 'OPEN',
  BILL_REQUESTED = 'BILL_REQUESTED',
  BILL_ASSIGNED = 'BILL_ASSIGNED',
  BILL_ISSUED = 'BILL_ISSUED',
  PAID_AWAITING_CLOSE = 'PAID_AWAITING_CLOSE',
  CLOSED = 'CLOSED',
  VOIDED = 'VOIDED',
}

export enum BillRequestStatus {
  REQUESTED = 'REQUESTED',
  ACCEPTED = 'ACCEPTED',
  IN_PROGRESS = 'IN_PROGRESS',
  BILL_ISSUED = 'BILL_ISSUED',
  CANCELLED = 'CANCELLED',
  COMPLETED = 'COMPLETED',
}

export enum BillStatus {
  DRAFT = 'DRAFT',
  ISSUED = 'ISSUED',
  PAID = 'PAID',
  VOID = 'VOID',
  CANCELLED = 'CANCELLED',
  REFUND_PENDING = 'REFUND_PENDING',
  REFUNDED = 'REFUNDED',
}

export enum PaymentStatus {
  CREATED = 'CREATED',
  PENDING = 'PENDING',
  SUCCEEDED = 'SUCCEEDED',
  FAILED = 'FAILED',
  EXPIRED = 'EXPIRED',
  REFUND_PENDING = 'REFUND_PENDING',
  REFUNDED = 'REFUNDED',
  CASH_RECORDED = 'CASH_RECORDED',
}

export enum PaymentMethod {
  UPI_QR = 'UPI_QR',
  CASH = 'CASH',
  OTHER_ONLINE = 'OTHER_ONLINE',
}

export interface TaxRule {
  id: string;
  name: string; // e.g., "CGST", "SGST", "VAT"
  rateBasisPoints: number; // 250 = 2.5%, 500 = 5.0%
  taxCode: string; // e.g., "STANDARD", "BEVERAGE", "EXEMPT"
  inclusive: boolean;
  active: boolean;
}

export interface ServiceChargeConfig {
  enabled: boolean;
  rateBasisPoints: number; // e.g., 0 = 0%, 500 = 5%
  label: string;
  applyBeforeTax: boolean;
}

export interface GeofenceConfig {
  mode: 'RADIUS' | 'POLYGON';
  centerLat: number;
  centerLng: number;
  radiusMeters: number;
  polygon: Array<{ lat: number; lng: number }>;
  maxAccuracyMeters: number;
  sessionValidityMinutes: number;
  enforceGeofence: boolean;
}

export interface RestaurantSettings {
  taxRules: TaxRule[];
  serviceCharge: ServiceChargeConfig;
  geofence: GeofenceConfig;
  allowOrdersDuringBillRequest: boolean;
  invoicePrefix: string;
  invoiceFooter: string;
  qrPolicy: 'STATIC_TOKEN' | 'ROTATING_DISPLAY';
  directUpiVpa?: string;
  publicQrBaseUrl?: string;
}

export interface OpeningHoursEntry {
  day: string;
  open: string;
  close: string;
  closed: boolean;
}

export interface Restaurant {
  id: string;
  name: string;
  slug: string;
  logoUrl: string;
  tagline: string;
  address: string;
  phone: string;
  email: string;
  gstin?: string;
  currency: 'INR';
  timezone: 'Asia/Kolkata';
  openingHours: OpeningHoursEntry[];
  isOpen: boolean;
  acceptingOrders: boolean;
  ownerSignupCompleted?: boolean;
  settings: RestaurantSettings;
  createdAt: string;
  updatedAt: string;
}

export interface StaffPermissions {
  canRecordCash: boolean;
  canApplyDiscount: boolean;
  canVoidBill: boolean;
  canViewReports: boolean;
  canManageMenu: boolean;
  canManageTables: boolean;
  canRefund: boolean;
}

export interface StaffUser {
  id: string;
  restaurantId: string;
  displayName: string;
  email: string;
  phone?: string;
  role: StaffRole;
  permissions: StaffPermissions;
  active: boolean;
  passwordHash: string;
  createdAt: string;
  updatedAt: string;
}

export type PublicStaffUser = Omit<StaffUser, 'passwordHash'>;

export interface TableRecord {
  id: string;
  restaurantId: string;
  tableNumber: string; // e.g., "T01"
  displayName: string; // e.g., "Table 01 · Window"
  capacity: number;
  section: string;
  active: boolean;
  currentSessionId: string | null;
  qrTokenHash: string;
  qrPreviewToken: string; // Demo/Admin print helper stored only in admin-accessible record
  qrVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface MenuCategory {
  id: string;
  restaurantId: string;
  name: string;
  description: string;
  imageUrl?: string;
  displayOrder: number;
  active: boolean;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MenuVariant {
  id: string;
  name: string;
  priceDeltaPaise: number;
  available: boolean;
}

export interface MenuAddon {
  id: string;
  name: string;
  pricePaise: number;
  available: boolean;
}

export interface MenuItem {
  id: string;
  restaurantId: string;
  categoryId: string;
  name: string;
  description: string;
  imageUrl?: string;
  sku?: string;
  pricePaise: number;
  taxCode: string;
  foodType: FoodType;
  allergens: string[];
  preparationTimeMinutes: number;
  variants: MenuVariant[];
  addons: MenuAddon[];
  available: boolean;
  soldOut: boolean;
  archived: boolean;
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerSavedBill {
  billId: string;
  billNumber: string;
  tableNumber: string;
  grandTotalPaise: number;
  paidPaise: number;
  status: BillStatus;
  issuedAt: string;
  paidAt?: string;
  itemsSummary: string;
}

export interface CustomerRecord {
  id: string;
  restaurantId: string;
  name: string;
  normalizedPhone: string;
  phone: string;
  email?: string;
  firstVisitAt: string;
  lastVisitAt: string;
  totalOrders: number;
  totalSettledPaise: number;
  savedBills?: CustomerSavedBill[];
  createdAt: string;
  updatedAt: string;
}

export interface OrderAddonSnapshot {
  addonId: string;
  name: string;
  pricePaise: number;
}

export interface OrderLineItem {
  id: string;
  menuItemId: string;
  nameSnapshot: string;
  foodTypeSnapshot: FoodType;
  taxCodeSnapshot: string;
  variantId?: string;
  variantNameSnapshot?: string;
  baseUnitPricePaise: number;
  variantDeltaPaise: number;
  addons: OrderAddonSnapshot[];
  quantity: number;
  unitTotalPaise: number;
  lineSubtotalPaise: number;
  specialInstructions?: string;
  voided?: boolean;
  voidReason?: string;
}

export interface OrderRecord {
  id: string;
  restaurantId: string;
  orderNumber: string;
  tableId: string;
  tableNumberSnapshot: string;
  tableSessionId: string;
  customerId: string;
  customerNameSnapshot: string;
  customerPhoneSnapshot: string; // Stripped for kitchen and other customer devices
  guestDeviceId: string;
  status: OrderStatus;
  subtotalPaise: number;
  items: OrderLineItem[];
  specialInstructions?: string;
  idempotencyKey: string;
  cancelReason?: string;
  createdBy: 'CUSTOMER' | 'STAFF';
  createdAt: string;
  updatedAt: string;
}

export interface SafeCustomerOrderView {
  id: string;
  orderNumber: string;
  tableNumberSnapshot: string;
  status: OrderStatus;
  subtotalPaise: number;
  items: OrderLineItem[];
  specialInstructions?: string;
  isOwnDevice: boolean;
  customerFirstName: string;
  createdAt: string;
  updatedAt: string;
}

export interface TableSession {
  id: string;
  restaurantId: string;
  tableId: string;
  tableNumberSnapshot: string;
  status: TableSessionStatus;
  openedAt: string;
  billRequestedAt?: string;
  billIssuedAt?: string;
  paidAt?: string;
  closedAt?: string;
  customerIds: string[];
  currentBillId: string | null;
  orderCount: number;
  assignedWaiterUid?: string | null;
  assignedWaiterName?: string | null;
  createdBy: 'CUSTOMER' | 'STAFF';
  updatedAt: string;
}

export interface BillRequest {
  id: string;
  restaurantId: string;
  tableSessionId: string;
  tableId: string;
  tableNumberSnapshot: string;
  status: BillRequestStatus;
  requestedAt: string;
  acceptedAt?: string;
  assignedWaiterUid?: string | null;
  assignedWaiterName?: string | null;
  completedAt?: string;
  cancelReason?: string;
  estimatedTotalPaise: number;
  orderCountSnapshot: number;
  customerNameSnapshot?: string;
  createdByGuestDeviceId: string;
  idempotencyKey: string;
  updatedAt: string;
}

export enum StaffAssistanceStatus {
  PENDING = 'PENDING',
  ACKNOWLEDGED = 'ACKNOWLEDGED',
  RESOLVED = 'RESOLVED',
}

export interface StaffAssistanceRequest {
  id: string;
  restaurantId: string;
  tableId: string;
  tableNumberSnapshot: string;
  sessionId: string;
  customerNameSnapshot?: string;
  customerPhoneSnapshot?: string;
  status: StaffAssistanceStatus;
  requestedAt: string;
  acknowledgedAt?: string | null;
  resolvedAt?: string | null;
  assignedWaiterUid?: string | null;
  assignedWaiterName?: string | null;
  updatedAt: string;
}

export interface BillTaxLine {
  taxRuleId: string;
  name: string;
  rateBasisPoints: number;
  inclusive: boolean;
  taxableAmountPaise: number;
  taxAmountPaise: number;
}

export interface BillLineItemSnapshot {
  orderId: string;
  orderNumber: string;
  menuItemId: string;
  name: string;
  variantName?: string;
  addonsSummary?: string;
  quantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
  taxCode: string;
}

export interface BillRecord {
  id: string;
  restaurantId: string;
  billNumber: string;
  tableSessionId: string;
  tableId: string;
  tableNumberSnapshot: string;
  customerNameSnapshot?: string;
  status: BillStatus;
  lineItems: BillLineItemSnapshot[];
  subtotalPaise: number;
  discountPaise: number;
  discountReason?: string;
  serviceChargePaise: number;
  serviceChargeLabel?: string;
  taxLines: BillTaxLine[];
  totalTaxPaise: number;
  grandTotalPaise: number;
  paidPaise: number;
  refundedPaise: number;
  currency: 'INR';
  restaurantSnapshot: {
    name: string;
    address: string;
    phone: string;
    gstin?: string;
    invoiceFooter: string;
  };
  issuedAt: string;
  issuedByUid: string;
  issuedByName: string;
  paidAt?: string;
  voidedAt?: string;
  voidReason?: string;
  voidedByUid?: string;
  idempotencyKey: string;
  updatedAt: string;
}

export interface PaymentRecord {
  id: string;
  restaurantId: string;
  billId: string;
  billNumber: string;
  tableId: string;
  tableNumberSnapshot: string;
  provider: 'cash' | 'direct_upi' | 'card_pos';
  qrPayload?: string;
  qrImageDataUrl?: string;
  method: PaymentMethod;
  amountPaise: number;
  currency: 'INR';
  status: PaymentStatus;
  verifiedBy?: 'STAFF_CASH_CONFIRMATION' | 'STAFF_DIRECT_CONFIRMATION';
  cashReceivedByUid?: string;
  cashReceivedByName?: string;
  referenceNote?: string;
  refundAmountPaise: number;
  refundReference?: string;
  idempotencyKey: string;
  createdAt: string;
  paidAt?: string;
  expiresAt?: string;
  updatedAt: string;
}

export interface LocationCheckRecord {
  id: string;
  restaurantId: string;
  tableId: string;
  guestDeviceId: string;
  method: 'GEOFENCE_GPS' | 'STAFF_OVERRIDE_CODE';
  result: 'VERIFIED' | 'OUTSIDE' | 'INACCURATE' | 'STALE' | 'DENIED';
  reportedAccuracyMeters?: number;
  distanceMeters?: number;
  checkedAt: string;
  expiresAt: string;
}

export interface StaffOverrideCode {
  id: string;
  restaurantId: string;
  tableId: string;
  tableNumberSnapshot: string;
  code: string;
  issuedByUid: string;
  issuedByName: string;
  used: boolean;
  usedAt?: string;
  expiresAt: string;
  createdAt: string;
}

export interface AuditLogRecord {
  id: string;
  restaurantId: string;
  actorUid: string;
  actorName: string;
  actorRole: StaffRole | 'CUSTOMER' | 'SYSTEM' | 'WEBHOOK';
  action: string;
  entityType: string;
  entityId: string;
  beforeSummary?: string;
  afterSummary?: string;
  reason?: string;
  createdAt: string;
}

export interface ReportSummary {
  from: string;
  to: string;
  ordersPlaced: number;
  ordersCancelledOrVoided: number;
  billsIssuedCount: number;
  billsPaidCount: number;
  grossBillValuePaise: number;
  digitalCollectedPaise: number;
  cashCollectedPaise: number;
  totalCollectedIncomePaise: number;
  pendingBillAmountPaise: number;
  discountsPaise: number;
  serviceChargesPaise: number;
  taxTotalPaise: number;
  taxBreakdown: Array<{ name: string; amountPaise: number }>;
  refundsPaise: number;
  netCollectionsPaise: number;
  averageBillValuePaise: number;
  topItems: Array<{ name: string; quantity: number; revenuePaise: number }>;
  dailySeries: Array<{ date: string; grossPaise: number; collectedPaise: number; ordersCount: number }>;
}
