# Restaurant QR Ordering, Waiter Bill & Payment System
## Master Product Requirements Document + Google AI Studio Master Build Prompt

**Document version:** 1.0  
**Date:** 29 November 2026  
**Market:** India  
**Currency:** INR (₹)  
**Product:** Mobile-first restaurant website, staff dashboards and owner management dashboard  
**Build environment:** Google AI Studio — Build mode  

---

# PART A — PRODUCT REQUIREMENTS DOCUMENT (PRD)

## 1. Executive summary

Build a mobile-first restaurant ordering and management web application. Customers scan a unique QR code fixed to their restaurant table, view the menu, select food and place one or more orders during their visit. Orders are grouped under one active table session and appear in real time on the owner, waiter and kitchen dashboards.

**Customers do not pay when they place food orders.** When they finish, they tap **Request Bill**. The waiter receives a real-time alert, visits the table, reviews all orders in the open table session, generates one final itemized bill and brings the bill to the customer with a bill-specific UPI payment QR. The customer can pay by scanning the QR or choose cash and pay the waiter/cashier. A cash payment is recorded as paid only by authorized staff after collecting the cash. An online payment is marked paid only after the backend verifies the payment provider's signed webhook or server-side payment status.

The system must stop ordinary customers outside the restaurant from submitting table orders. The control uses a table-specific QR token, a short-lived ordering session and server-side geofence checks. GPS from a browser is not tamper-proof; therefore, this is an abuse deterrent, not absolute proof of physical presence. A staff-assisted one-time approval or rotating table QR can handle GPS problems and provide a stronger check.

The first release is for one restaurant, but data and authorization must be structured with `restaurantId` scoping so the product can later support multiple restaurants or branches.

## 2. Product vision and goals

### 2.1 Vision

Make dine-in ordering, waiter service, bill settlement and restaurant reporting simple, fast and traceable from one connected web system.

### 2.2 Goals

1. Let diners place orders from their own phones without installing an app.
2. Identify the correct restaurant and table from each table QR code.
3. Prevent a customer from submitting an order from outside the restaurant's permitted area, subject to browser-location limitations.
4. Route each order to owner and kitchen screens in real time.
5. Group multiple rounds of ordering into one table visit/session.
6. Let customers request a waiter and final bill from their phone.
7. Let a waiter produce one combined bill with a dynamic, bill-specific payment QR.
8. Support online QR payment and cash settlement at the final bill stage.
9. Record customer details and order history with appropriate access controls.
10. Show accurate sales, collected income, pending cash, payments, refunds and operational reports.

### 2.3 Success measures

- Every active table QR opens the correct restaurant and table.
- A normal customer outside the configured geofence cannot submit an order through the UI or direct API request.
- New orders appear on owner and kitchen screens without manual refresh.
- All orders for one visit are included in the correct combined bill.
- No bill is marked paid based only on a browser redirect, screenshot or customer claim.
- Pending cash is excluded from collected income until staff confirms receipt.
- Menu, price, table and staff changes are reflected without altering historical orders or bills.

## 3. Scope and key business rules

### 3.1 In scope for MVP

- One restaurant, designed for future multi-restaurant support.
- Public customer menu opened from table-specific QR codes.
- Menu categories, menu items, photos, variants, add-ons and sold-out state.
- Cart, customer name and mobile number, special instructions.
- Table QR validation and geofence verification.
- Multiple customer orders under one active table session.
- Owner/admin dashboard.
- Waiter dashboard and bill-request workflow.
- Kitchen dashboard and preparation statuses.
- Final combined bill generation.
- Dynamic UPI payment QR via a configured payment provider that supports bill-specific QR or equivalent hosted UPI payment flow.
- Cash settlement recorded by authorized staff.
- Customer management and order history.
- Daily, weekly and monthly reports.
- Role-based access, audit logs and basic exports.

### 3.2 Out of scope for MVP (future phase)

- Delivery fleet management and delivery tracking.
- Customer app for iOS/Android.
- Table reservations and waitlist.
- Loyalty points, memberships and customer wallet.
- Inventory, recipe costing and purchase orders.
- Split bills, partial payments and multiple payment methods on one bill.
- Multi-branch central management and franchise settlement UI.
- Automated WhatsApp/SMS notifications unless a provider is later configured.
- AI demand forecasting.

### 3.3 Non-negotiable business rules

1. **No payment at food-order checkout.** Ordering and payment are separate workflows. A customer can place food orders without selecting online/cash payment.
2. A table's orders during one visit belong to one `tableSession`.
3. Multiple rounds of orders are allowed while the session is open and before the final bill is issued.
4. The **Request Bill** action notifies staff; it does not itself create a paid bill or close the table.
5. One final bill includes all eligible orders in the session, including subsequent orders added before bill issuance.
6. Once a bill is issued, new customer orders are blocked for that session. If an extra item must be added, an authorized waiter/manager must void or reopen the bill, record the reason, add the order and issue a new bill. Preserve the old bill in the audit history.
7. A QR payment code is generated for a specific bill and amount, not a generic restaurant QR code.
8. Online payment is successful only after server-side provider verification.
9. Cash is successful only after an authorized staff member confirms cash was received. Record staff identity, amount and time.
10. A table session closes only after the bill is fully settled and an authorized staff member closes the session.
11. A menu price change does not change prices on existing order items or issued bills.
12. Monetary values are stored as integer paise, not floating-point rupees.
13. Tax rates and charges are configurable; do not hardcode an assumed GST rate.
14. All private records are scoped by restaurant and protected by role-based authorization.

## 4. Users, roles and permissions

### 4.1 Customer (no account required for MVP)

Can:
- Open a restaurant menu from a valid table QR.
- View categories and available products.
- Add items, variants and add-ons to a cart.
- Submit orders after successful table and location verification.
- Enter a name and mobile number.
- View order status for their own browser/session and the table's bill-request status, without exposing other diners' private contact data.
- Request the final bill.
- View the final bill and payment instructions after staff issues it.
- Choose UPI/dynamic QR or cash at the final settlement stage.

Cannot:
- Edit menu, prices, payments or order statuses.
- View owner-only sales reports or customer database.
- Mark a payment as paid.
- Close a table session.
- Bypass server-side location, table-token or order validation.

### 4.2 Owner

Full access to restaurant configuration, menu, tables, QR codes, orders, sessions, bills, payments, customers, reports, staff, roles, taxes/charges, geofence and audit logs.

### 4.3 Manager

Can manage menu, availability, tables, sessions, orders, bill requests, bill issuance and staff operations according to permissions assigned by the owner. Refunds, tax settings, role changes and manual payment overrides can be owner-only or separately permissioned.

### 4.4 Waiter

Can see active tables and assigned/unassigned bill requests, view table orders, accept/assign bill requests, generate/print bills, show payment QR, record cash receipt if permitted, mark food as served and close a settled table session. Cannot change owner settings or view full financial reports unless permission is granted.

### 4.5 Kitchen staff

Can see relevant incoming orders and item notes, accept/prepare/mark ready. Cannot view customer phone numbers, payments or financial reporting unless separately authorized.

### 4.6 Cashier

Can view bills and payment status, collect and record cash, view gateway transactions and print receipts. Cannot alter food item prices or delete historical orders.

### 4.7 Authorization implementation

Use Firebase Authentication for staff sign-in. Maintain staff role/restaurant membership in server-controlled user records and/or Firebase custom claims set only by trusted server code. Never trust a role value supplied by the browser. Validate role, restaurant scope and record ownership on every privileged API request. Customers should use short-lived opaque table-session access tokens, not staff authentication.

## 5. End-to-end customer journey

### 5.1 Entry and table identification

1. Customer scans a printed QR code at Table T01.
2. Browser opens a URL such as `/r/{restaurantSlug}/t/{tablePublicId}?k={opaqueQrToken}`.
3. Backend validates restaurant, active table, QR-token hash, token status and token/table association.
4. Customer sees restaurant name, logo and **Table T01**.
5. Menu can be browsed without creating an order. The menu may be visible outside the premises, but order submission remains gated.

### 5.2 Menu and food selection

Customer sees:
- Restaurant branding and opening status.
- Search and category filters.
- Category tabs.
- Item photograph, name, description and price.
- Vegetarian/non-vegetarian indicators and dietary/allergen labels if configured.
- Available/sold-out state.
- Variant choices (e.g. regular/large) and add-ons.
- Quantity controls and special instructions.

Menu examples are seed/demo content only and must be editable by the owner. Do not hardcode the sample menu as permanent data.

### 5.3 Cart and order placement

Cart shows item name, selected variant, add-ons, quantity, unit price, line total and special instructions. The browser may show an estimated subtotal, but the server recalculates all item prices, availability, tax/charges if relevant and total using current menu configuration.

Before submit:
- Ask for customer name and mobile number.
- Optionally verify mobile by OTP if a provider is configured; OTP is not a blocker for MVP when no provider is configured.
- Verify table QR token and active session.
- Verify on-premises location session.
- Validate items and prices again on the server.
- Require an idempotency key to prevent double-submit.

After successful order creation, show order number, table number and status. **Do not ask for or collect payment at this step.**

### 5.4 Additional orders during a visit

Diners may place multiple orders from one table during one visit. Each order is stored independently for kitchen routing but linked to the same `tableSessionId`. All eligible orders are rolled into the final bill. The customer page should show a simple “Your table orders” summary and current estimated total, without revealing other diners' personal details.

### 5.5 Order tracking

Customer can see status such as New, Accepted, Preparing, Ready and Served. The table session remains open. A customer may place another order while the session is OPEN or BILL_REQUESTED (before bill issuance), subject to restaurant configuration. If an order is placed while a bill request is pending, the bill request remains active and the waiter dashboard shows the updated total.

### 5.6 Request Bill

A prominent **Request Bill** button appears on the active table session.

On tap:
1. Confirm the request with the customer.
2. Submit an idempotent bill-request record.
3. Set table-session status to `BILL_REQUESTED`.
4. Notify the waiter dashboard and owner dashboard in real time.
5. Show the customer “Bill requested — a staff member will visit your table.”
6. Prevent duplicate active requests. If a request is already open, show its status rather than create another.

Customer can optionally cancel the request before a waiter accepts it. Once accepted, staff manages the request status.

### 5.7 Waiter visits and issues the final bill

Waiter opens the bill request, accepts it, and sees:
- Table and session ID.
- Customer contact details only where operationally needed.
- All orders in the open session.
- Food items, quantities, variants, add-ons and notes.
- Served/preparation status and any voided items.
- Subtotal, configured tax components, discount and service charge.
- Current grand total.

Waiter confirms that all billable items are correct, can apply an authorized discount if permitted, then clicks **Generate Final Bill**. Server creates an immutable bill snapshot, assigns a unique bill number and marks the session `BILL_ISSUED`. New customer orders are blocked until the bill is settled or an authorized staff member reopens it.

### 5.8 Final bill and payment method

The bill is itemized and can be printed on A4 or 80mm thermal paper. It shows restaurant details, bill number, date/time, table, customer name when available, item list, quantities, unit prices, tax breakup, discount, service charge and total.

At the bill stage, customer can settle by:

**A. UPI / online QR payment**
- Backend creates a payment request with the configured payment provider for the exact bill amount and unique bill reference.
- Provider returns a supported dynamic QR payload/image or hosted payment flow.
- Display/print that QR alongside the exact amount and bill number.
- Customer scans with a UPI app and pays.
- Backend verifies signed webhook and/or queries provider status from the server.
- Only after verified success does payment become `SUCCEEDED`, bill become `PAID` and session become eligible for closure.
- If the payment is pending, failed or the QR expires, the staff can check status or generate a fresh payment attempt.

**B. Cash**
- Customer tells/selects cash at the final bill stage.
- Waiter/cashier collects cash.
- Authorized staff records the exact amount received and confirms **Cash Received**.
- Backend writes a cash payment record with staff UID, timestamp and audit entry.
- Bill becomes PAID only if the amount received covers the outstanding balance.

For MVP, require full settlement in one method. Split/partial payments are future scope.

### 5.9 Receipt and close table

After payment verification, issue a receipt with bill number and payment reference. Staff confirms the table is cleared and taps **Close Table Session**. The session status becomes CLOSED, the table becomes available and a new QR scan/order begins a new session. Payment settlement and session closure are separate events so paid-but-not-yet-cleared tables remain visible.

## 6. Location and outside-order prevention

### 6.1 Threat model and honest limitation

A browser's GPS coordinate is supplied by the device and can be inaccurate indoors or spoofed. A static printed QR can also be photographed and shared. Therefore, GPS plus a static QR cannot guarantee absolute physical presence. The product must not claim 100% location proof.

### 6.2 MVP verification sequence

1. Validate table QR token on the backend.
2. Ask browser for geolocation on a secure HTTPS origin.
3. Require a recent reading with accuracy within a restaurant-configured maximum.
4. Send coordinates, reported accuracy, timestamp, QR token and session challenge to the backend.
5. Backend checks the point against either a configured radius or a polygon geofence.
6. Backend issues a short-lived signed ordering-session token bound to restaurant, table and browser session.
7. Every order-creation request validates token expiry, session status, table, QR token status and order limits server-side.
8. Refresh/recheck location periodically and before important order submission events.

Suggested starting configuration for a pilot: a small boundary matching the actual premises, a maximum acceptable accuracy threshold (for example 50 metres as a starting test value, not a universal rule), and a short ordering-session validity (for example 10 minutes). Make values owner-configurable and test on real Android/iPhone devices before production.

### 6.3 Outside, denied and inaccurate location

- Outside configured boundary: allow menu browse; block order submit with a clear message.
- Location permission denied: explain how to enable it; show “Ask staff for help” option.
- Poor accuracy or timeout: allow retry; do not silently accept.
- Staff-assisted exception: authorized waiter/manager generates a one-time approval code bound to one table, expiring quickly (e.g. five minutes), limited to one use and fully audited.
- Optional stronger control: rotating QR shown on an electronic table display, or a staff-issued one-time code. Static QR plus geofence remains deterrence, not proof.

Do not use IP address as the only location test. Do not continuously track customer location. Store only verification outcome, time, reported accuracy and minimal fraud metadata; avoid retaining raw coordinates longer than operationally necessary.

## 7. Order, table-session, bill and payment state machines

Keep these states separate.

### 7.1 Order status

- `NEW`
- `ACCEPTED`
- `PREPARING`
- `READY`
- `SERVED`
- `COMPLETED`
- `CANCELLED`
- `VOIDED`

Allowed transitions must be validated by server. Kitchen can normally move NEW → ACCEPTED → PREPARING → READY. Waiter/manager can mark READY → SERVED and SERVED → COMPLETED. Cancellation/void requires a reason and permission.

### 7.2 Table-session status

- `OPEN`
- `BILL_REQUESTED`
- `BILL_ASSIGNED`
- `BILL_ISSUED`
- `PAID_AWAITING_CLOSE`
- `CLOSED`
- `VOIDED`

### 7.3 Bill-request status

- `REQUESTED`
- `ACCEPTED`
- `IN_PROGRESS`
- `BILL_ISSUED`
- `CANCELLED`
- `COMPLETED`

### 7.4 Bill status

- `DRAFT`
- `ISSUED`
- `PAID`
- `VOID`
- `CANCELLED`
- `REFUND_PENDING`
- `REFUNDED`

### 7.5 Payment status

- `CREATED`
- `PENDING`
- `SUCCEEDED`
- `FAILED`
- `EXPIRED`
- `REFUND_PENDING`
- `REFUNDED`
- `CASH_RECORDED`

State changes must be server-side, validated, timestamped and audit logged. Do not allow arbitrary status values from the client.

## 8. Owner/admin dashboard requirements

### 8.1 Main overview

Show date-filtered cards:
- Orders today.
- Open table sessions.
- Bill requests waiting.
- Bills issued and pending payment.
- Gross bill value.
- Collected income.
- Online collected.
- Cash collected.
- Pending cash (not collected income).
- Refunds.
- Cancelled/voided orders.
- Best-selling items.

Dashboard definitions must be visible in tooltips/help text to avoid confusing bill value with money collected.

### 8.2 Orders

- Live order feed across all tables.
- Filter by table, status, date/time, customer phone, item, order number.
- Open detailed order and see item snapshots.
- Update status with role validation.
- Cancel/void with mandatory reason and audit log.
- Print kitchen ticket if supported by configured printer/browser.

### 8.3 Table and session management

- Create, edit, deactivate and reactivate tables.
- Generate/download/print a unique QR per table.
- Regenerate/revoke a compromised QR token.
- View table occupancy and active session.
- View all orders, bill request and settlement status for each table.
- Manually open/close session only with role permission and audit log.
- Do not make a table available while a bill is unpaid unless owner uses a documented override.

### 8.4 Menu categories

- Create, edit, reorder, activate/deactivate and archive categories.
- Category name, description, display order and image.
- Prevent deletion if active items depend on a category; require reassignment or archive.

### 8.5 Menu items

- Create/edit/archive items.
- Name, description, category, image, item code/SKU (optional), price, tax classification, veg/non-veg/egg marker, allergen labels, preparation time, availability and display order.
- Variant groups and add-ons with prices.
- Toggle sold out/unavailable immediately.
- Changes affect future orders only. Existing order/bill snapshots remain unchanged.
- Upload image with file validation, size limits and safe storage rules.

### 8.6 Bill requests and billing

Dedicated bill-management screen:
- New/unassigned bill requests.
- Assigned waiter.
- Table, request time and wait duration.
- Customer name (if supplied) and total estimate.
- Review all table orders.
- Assign/reassign waiter.
- Generate bill snapshot.
- Reprint bill.
- Generate/retry payment QR.
- View gateway payment status.
- Record cash received.
- Void/reopen bill with reason and permission.
- Close table after settlement.

### 8.7 Customer management

Store name, mobile, optional email, first/last visit, total orders, total spend from settled bills and order/bill history. Search by name/mobile. Do not expose customer records to kitchen role. Deduplicate by normalized phone per restaurant, while allowing a guest to use a different name on a later visit. Show only the minimum personal information needed to waiter/cashier roles.

### 8.8 Payment management

- Online transaction reference and provider.
- Bill number and table.
- Amount and currency.
- Created/paid/failed/expired time.
- Current status and verification source.
- Refund reference/status.
- Cash amount, receiving staff and timestamp.
- Reconciliation view for pending or mismatched transactions.

### 8.9 Reports

Date range and daily/weekly/monthly summaries:
- Orders placed and cancelled.
- Bills issued and paid.
- Gross bill value.
- Online collections.
- Cash collections.
- Total collected income.
- Pending bill/payment amount.
- Discounts and service charges.
- Tax breakup as configured.
- Refunds.
- Net collections.
- Average bill value.
- Top items/categories.
- Sales by hour/day.

**Financial definitions:**
- `Gross bill value`: total value of issued bills in the selected period, before subtracting refunds, clearly labelled.
- `Collected income`: verified successful online payments + staff-confirmed cash receipts − completed refunds.
- `Pending`: issued bills not fully settled; do not include in collected income.
- `Cancelled/void`: exclude from collected income and show separately.

Exports: CSV for data and printable PDF for reports/receipts. Exports must respect user permissions.

### 8.10 Settings

- Restaurant name, logo, address, phone, email, GSTIN (optional), timezone (`Asia/Kolkata` default), currency INR.
- Opening hours and accepting-orders flag.
- Tax configuration and invoice footer.
- Service charge/packing/other configurable charges (dine-in default may be zero).
- Geofence type and coordinates/polygon, location accuracy threshold and session expiry.
- QR policy and token regeneration.
- Payment provider configuration status (keys stored only in secrets, never database/client code).
- Staff roles and permissions.

## 9. Waiter dashboard requirements

Optimized for mobile/tablet use with large touch targets.

Screens:
- My assigned tables.
- New/unassigned bill requests.
- Accepted bill requests.
- Bill preparation.
- Issued bills awaiting payment.
- Paid tables awaiting close.

For each request show table, request time, time waiting, current estimate and order count. Waiter can accept request, review orders, generate/print bill, show QR, collect cash, record cash receipt and close session after payment. Waiter must not see broad financial reporting unless permitted.

## 10. Kitchen dashboard requirements

- Large, readable order cards grouped by NEW, PREPARING and READY.
- Order number, table, time since placed, items and quantities.
- Add-ons/variants and kitchen notes clearly visible.
- Accept, start preparation, mark ready.
- Optional sound/browser notification for new orders, with a visible fallback if browser sound is blocked.
- Real-time updates.
- No access to payment or customer financial details.

## 11. Pages and navigation map

### Customer
- `/r/:restaurantSlug/t/:tablePublicId` — restaurant/table menu.
- `/r/:restaurantSlug/cart` — cart.
- `/r/:restaurantSlug/order/:orderPublicId` — order confirmation/tracking, protected by customer session token.
- `/r/:restaurantSlug/session/:sessionPublicId` — table session summary and Request Bill.
- `/r/:restaurantSlug/bill/:billPublicId` — issued bill and settlement instructions, protected by scoped token.

### Staff
- `/staff/login`
- `/staff/overview`
- `/staff/orders`
- `/staff/kitchen`
- `/staff/tables`
- `/staff/bill-requests`
- `/staff/bills/:billId`
- `/staff/payments`

### Owner/admin
- `/admin/login`
- `/admin/dashboard`
- `/admin/orders`
- `/admin/sessions`
- `/admin/bill-requests`
- `/admin/bills`
- `/admin/menu/categories`
- `/admin/menu/items`
- `/admin/tables`
- `/admin/qr-codes`
- `/admin/customers`
- `/admin/payments`
- `/admin/reports`
- `/admin/staff`
- `/admin/settings`
- `/admin/audit-logs`

Do not expose admin routes or navigation to unauthenticated customers.

## 12. Recommended implementation architecture for Google AI Studio

### 12.1 Stack

- Google AI Studio Build mode.
- React + TypeScript frontend (use the web-app option).
- Node.js server runtime for trusted API routes and webhooks.
- Firebase Authentication for staff accounts.
- Cloud Firestore for persistent records and real-time listeners.
- Firebase Storage or Google Cloud Storage for food/restaurant images, with authenticated upload rules.
- Server-side Firebase Admin SDK for privileged database operations.
- Cloud Run for deployment through AI Studio when ready.
- A supported Indian payment provider with dynamic UPI QR/payment API and signed webhook.

The original planning notes mentioned PostgreSQL as a possible database. For the Google AI Studio-first implementation, use Firestore because the AI Studio Build flow has a direct Firebase setup path. Keep the data access layer modular so a future SQL migration remains possible.

### 12.2 Firebase region decision

Before enabling Firebase/creating Firestore, choose the database location deliberately. For an India-based restaurant, `asia-south1` (Mumbai) is a reasonable candidate if offered by the setup flow and consistent with the deployment plan. `asia-south2` (Delhi) is another listed Firestore region. Firestore location is immutable after provisioning, so confirm region and billing requirements first.

### 12.3 Application layers

1. Customer React experience.
2. Staff/admin React dashboards.
3. Node server API layer for all privileged actions.
4. Firestore repository/data-access layer.
5. Firebase Authentication and authorization middleware.
6. Payment provider adapter and webhook handler.
7. Real-time Firestore subscriptions for dashboards.
8. Storage service for uploaded media.
9. Audit/logging and report aggregation services.

### 12.4 Security boundary

- Browser may read only public restaurant/menu data and its own scoped order/session status.
- Browser cannot write orders, bills, payment status, staff roles, cash confirmations or reports directly to Firestore.
- All sensitive writes go through authenticated Node API routes using Firebase Admin SDK.
- Firestore Security Rules default to deny and explicitly allow only required public reads and safe user-owned reads.
- Admin SDK access bypasses rules, so API authorization must be comprehensive.
- Secrets such as payment keys and webhook secrets belong in AI Studio server-side Secrets / environment configuration only.

### 12.5 Realtime

Use Firestore listeners for staff dashboard order/request updates, with restaurant and role scoping. Avoid subscribing a customer browser to other customers' private data. Add retry/loading/offline states.

## 13. Data model (Firestore-oriented)

Use Firestore documents with `restaurantId` scope and server timestamps. Use subcollections or top-level collections consistently. A recommended logical model is:

### `restaurants/{restaurantId}`
- `name`, `slug`, `logoUrl`, `address`, `phone`, `email`, `gstin` optional
- `currency: "INR"`, `timezone: "Asia/Kolkata"`
- `openingHours`, `isOpen`, `acceptingOrders`
- `settings` (tax rules, service charge, geofence config, bill footer)
- `createdAt`, `updatedAt`

### `restaurants/{restaurantId}/staff/{uid}`
- `uid`, `displayName`, `email`, `phone`
- `role`: OWNER / MANAGER / WAITER / KITCHEN / CASHIER
- `permissions` optional override map
- `active`, `createdAt`, `updatedAt`

### `restaurants/{restaurantId}/tables/{tableId}`
- `tableNumber`, `displayName`, `active`, `currentSessionId`
- `qrTokenHash`, `qrVersion`, `createdAt`, `updatedAt`

### `restaurants/{restaurantId}/menuCategories/{categoryId}`
- `name`, `description`, `imageUrl`, `displayOrder`, `active`, timestamps

### `restaurants/{restaurantId}/menuItems/{itemId}`
- `categoryId`, `name`, `description`, `imageUrl`, `pricePaise`
- `taxCode` / configurable tax classification
- `foodType`, `allergens`, `preparationTimeMinutes`
- `variants[]`, `addons[]`, `available`, `displayOrder`
- `createdAt`, `updatedAt`, `archivedAt`

### `restaurants/{restaurantId}/tableSessions/{sessionId}`
- `tableId`, `tableNumberSnapshot`, `status`
- `openedAt`, `billRequestedAt`, `billIssuedAt`, `paidAt`, `closedAt`
- `customerIds[]` (where appropriate)
- `currentBillId`, `orderCount`, `createdBy` (system/staff)

### `restaurants/{restaurantId}/customers/{customerId}`
- `name`, `normalizedPhone`, `phone`, `email` optional
- `firstVisitAt`, `lastVisitAt`, `totalOrders`, `totalSettledPaise`
- timestamps

### `restaurants/{restaurantId}/orders/{orderId}`
- `orderNumber`, `tableId`, `tableSessionId`, `customerId`
- `customerNameSnapshot`, `customerPhoneSnapshot` (access restricted)
- `status`, `subtotalPaise`, `discountPaise`, `taxPaise`, `totalPaise`
- `items[]` or `orderItems` subcollection with item/variant/add-on price snapshots
- `specialInstructions`, `createdAt`, `updatedAt`, `cancelReason`, `createdBy: CUSTOMER`
- `idempotencyKey`

### `restaurants/{restaurantId}/billRequests/{requestId}`
- `tableSessionId`, `tableId`, `status`, `requestedAt`
- `acceptedAt`, `assignedWaiterUid`, `completedAt`, `cancelReason`
- `estimatedTotalPaise`, `createdBySessionId`

### `restaurants/{restaurantId}/bills/{billId}`
- `billNumber`, `tableSessionId`, `tableId`, `status`
- immutable `lineItems[]` snapshots
- `subtotalPaise`, `discountPaise`, `serviceChargePaise`, `taxLines[]`, `grandTotalPaise`
- `issuedAt`, `issuedByUid`, `voidedAt`, `voidReason`
- `currency`, restaurant identity snapshot

### `restaurants/{restaurantId}/payments/{paymentId}`
- `billId`, `billNumber`, `provider`, `providerOrderId`, `providerPaymentId`
- `method`: UPI_QR / CASH / OTHER_ONLINE
- `amountPaise`, `status`, `createdAt`, `paidAt`, `expiresAt`
- `verifiedBy`: WEBHOOK / SERVER_STATUS_API / STAFF_CASH_CONFIRMATION
- `cashReceivedByUid` if cash
- `failureCode`, `refundAmountPaise`, `refundReference`

### `restaurants/{restaurantId}/locationChecks/{checkId}`
- `tableId`, `result`, `reportedAccuracyMeters`, `checkedAt`, `expiresAt`
- `sessionId`, minimal fraud metadata; avoid long-term raw coordinates

### `restaurants/{restaurantId}/auditLogs/{logId}`
- `actorUid`, `actorRole`, `action`, `entityType`, `entityId`
- `beforeSummary`, `afterSummary`, `reason`, `createdAt`, `ipHash` optional

### `restaurants/{restaurantId}/qrTokens/{tokenId}` (or token fields on table)
- Store only token hash, table association, active/version, created/expiry/revoked times. Never store a raw secret token in plaintext.

### Data constraints

- Store rupees as integer paise: ₹125.50 = 12550.
- Use server timestamps, not browser clocks, for financial events.
- Snapshot names, prices, options and tax configuration into each order/bill.
- Keep audit history for bill voids, price changes, manual payment and session reopen.
- Add Firestore indexes for common filters: status + createdAt, tableId + status, sessionId + createdAt, bill status + issuedAt, payment status + paidAt.

## 14. Backend API requirements

Use typed request/response objects, schema validation and consistent error responses. Route names may be adjusted by the implementation agent, but the behavior must match.

### Public/customer APIs

- `GET /api/public/restaurant/:slug` — public restaurant profile and opening state.
- `GET /api/public/restaurant/:slug/menu` — active categories and available items.
- `POST /api/public/table/resolve` — validate QR token and return safe table context.
- `POST /api/public/location/verify` — validate geofence and issue short-lived ordering session.
- `POST /api/customer/orders` — create an order after all server checks; no payment method.
- `GET /api/customer/orders/:publicId` — safe status for scoped customer token.
- `GET /api/customer/sessions/:publicId` — safe table session summary.
- `POST /api/customer/sessions/:id/request-bill` — create one active bill request.
- `POST /api/customer/bill/:id/payment-intent` — create provider payment intent only for an issued bill, if customer UPI path is supported.
- `GET /api/customer/bill/:id` — protected issued bill summary.

### Staff APIs

- `GET /api/staff/orders` — role-scoped orders.
- `PATCH /api/staff/orders/:id/status` — validated state change.
- `GET /api/staff/bill-requests` — pending/assigned requests.
- `POST /api/staff/bill-requests/:id/accept` — accept/assign request.
- `POST /api/staff/sessions/:id/generate-bill` — snapshot all eligible orders and issue final bill.
- `POST /api/staff/bills/:id/create-payment-qr` — create dynamic QR/payment attempt.
- `POST /api/staff/bills/:id/record-cash` — record cash with staff identity and audit.
- `POST /api/staff/bills/:id/void` — authorized void with reason.
- `POST /api/staff/sessions/:id/close` — close paid table session.
- `POST /api/staff/sessions/:id/reopen` — authorized reopen with reason.

### Owner APIs

- `GET /api/admin/dashboard`
- CRUD for menu categories and items.
- CRUD for tables and QR tokens.
- CRUD/manage staff and permissions.
- Search customers and customer order/bill history.
- List/reconcile bills and payments.
- Generate daily/weekly/monthly reports and exports.
- Update restaurant settings and geofence.
- Read audit logs.

### Payment provider APIs

- `POST /api/webhooks/payment/:provider` — verify signature, deduplicate event and update payment/bill/session transactionally.
- Server-to-server payment status lookup for uncertain/pending transactions.

Do not expose provider secrets or Admin SDK credentials to browser code.

## 15. Payment integration requirements

1. Payment provider must support a bill-specific dynamic UPI QR or a provider-hosted payment flow that can be printed as a QR and tied to an exact bill reference.
2. Verify the chosen provider's current merchant onboarding, API capabilities, UPI availability, settlement terms and webhook documentation before implementation.
3. Build a provider adapter interface so one provider can be integrated now and swapped later.
4. Create an immutable payment attempt for each QR generation/retry.
5. QR should contain provider-issued payment details; do not invent a QR payload or generate a fake payment QR.
6. Bind amount, currency, bill ID and reference on the server.
7. Verify webhook signature and event freshness; deduplicate webhook IDs.
8. Verify final status server-side; do not trust front-end callback/redirect.
9. Handle asynchronous webhook, delayed confirmation, failed payment, expired QR and repeated payment attempts.
10. If a duplicate successful payment occurs, do not mark it as a second bill settlement; flag it for reconciliation/refund.
11. For cash, only an authorized cashier/waiter endpoint can create a successful cash payment, with staff UID and audit record.
12. No card/UPI secrets, private keys or webhook secrets may appear in source, browser bundle, Firestore public docs or logs.

## 16. Tax, bill and rounding rules

- Owner configures tax rates/classification and whether prices are tax-inclusive or tax-exclusive after obtaining the correct accounting guidance for the restaurant.
- Never hardcode a GST percentage.
- Support line-level or bill-level configurable tax rules as designed, with separate tax lines such as CGST/SGST/IGST only when configured.
- Apply discount and service charge according to configured precedence and show calculations transparently.
- Use deterministic rounding to paise and test boundary cases.
- Issued bills are immutable. Any correction is made through a void/reissue with reason, not silent editing.
- Print both restaurant and customer-facing information appropriate for a tax invoice/receipt, with optional GSTIN and configured invoice numbering.

## 17. UI/UX and visual design requirements

### General style

- Premium, clean, modern restaurant product.
- Warm neutral surfaces, readable dark typography and one restrained accent color.
- Clear hierarchy, generous spacing, subtle borders/shadows and consistent iconography.
- Avoid overcrowded admin screens and overly decorative gradients.
- Mobile-first for customer and waiter; tablet/desktop optimized for owner and kitchen.
- Accessible contrast, keyboard support, visible focus, large touch targets and clear loading/error/empty states.

### Customer experience

- Keep customer menu fast and simple.
- Sticky cart summary on mobile.
- Clear table label at top.
- Availability labels and clear add-on price differences.
- Show a non-alarming geofence status and clear recovery steps.
- Request Bill button must be prominent but require confirmation.
- Show payment state clearly: awaiting waiter, bill issued, awaiting payment, paid.

### Owner/staff experience

- Sidebar navigation on desktop, compact navigation on mobile.
- Dashboard cards, tables, filters, detail drawers/pages.
- Live alert for new order and bill request.
- Color status chips with text labels (never color alone).
- Print-friendly bill and receipt templates.
- Confirmation for destructive operations and reason-required void/reopen.

## 18. Notifications and real-time behavior

- New order: alert owner and kitchen.
- New bill request: alert waiter(s) and owner.
- Request accepted/assigned: update customer status and all staff screens.
- Bill issued: update customer bill page and waiter dashboard.
- Payment verified: update bill, payment and session dashboards.
- Cash received: real-time update and audit record.
- New order after bill request but before bill issue: update request total and notify assigned waiter.

Use Firestore listeners with role-scoped queries. Add browser notification permission as optional enhancement; in-app notification feed is mandatory. Do not rely solely on push notifications.

## 19. Security, privacy and reliability requirements

- HTTPS only.
- Firebase Auth for staff; secure session handling.
- Server-side role and restaurant authorization on every protected route.
- Firestore rules default deny; expose only minimal public menu/table data.
- All financial writes and status transitions on trusted server.
- CSRF/CORS protections appropriate to the session design.
- Validate/sanitize every request with typed schemas.
- Rate limit QR resolve, geofence, order, bill request, payment creation and OTP endpoints.
- Use idempotency keys for order creation, bill request, bill issuance and payment attempts.
- Verify provider webhook signature and deduplicate events.
- Do not trust browser-calculated price, role, table, location result or payment success.
- Avoid leaking phone/email/location to kitchen or public clients.
- Store only minimal location data; define retention and deletion controls.
- Audit menu price changes, staff changes, discounts, cash confirmations, refunds, voids and session reopen.
- Automated Firestore backups/export plan and recovery test before launch.
- Graceful error handling, retries and offline/loading state.
- Monitoring for failed API calls, webhook errors and realtime listener failures.

## 20. Empty, error and edge cases

The application must handle:

- Invalid, expired, revoked or copied QR token.
- Inactive table or restaurant closed/not accepting orders.
- Customer outside boundary.
- Permission denied, inaccurate GPS, timeout or browser lacks geolocation.
- Staff-assisted code expired/used/wrong table.
- Item sold out or price changed while cart is open.
- Duplicate order submission or flaky internet.
- Order cancelled or item voided after placement.
- Multiple customer phones ordering at one table.
- Multiple consecutive orders from one table.
- Customer requests bill twice.
- Waiter accepts/reassigns request.
- Additional order arrives while bill request is open.
- Additional item is requested after bill has been issued.
- Bill generated from stale order list.
- QR expires, payment fails or payment webhook is delayed.
- Browser closes after payment but before customer sees confirmation.
- Duplicate webhook or duplicate provider payment.
- Cash received partially or staff enters wrong amount.
- Unauthorized staff attempts a payment confirmation or refund.
- Session paid but table not yet cleared.
- Owner changes menu/tax/charges while a session is active.
- Restaurant internet connection briefly drops.

## 21. Acceptance criteria / launch checklist

### Customer and ordering
- [ ] Active table QR resolves to correct restaurant and table.
- [ ] Invalid/revoked tokens are rejected.
- [ ] Customer can browse menu without signing in.
- [ ] Menu is responsive on common mobile browsers.
- [ ] Variants/add-ons/special instructions are persisted correctly.
- [ ] Server recalculates price and validates availability.
- [ ] Customer name and phone are captured and access controlled.
- [ ] Customer can place a second order into the same open table session.
- [ ] No payment choice or payment collection is shown at food-order submission.
- [ ] Idempotency prevents accidental duplicate orders.

### Location
- [ ] Valid table + valid location session can place order.
- [ ] Outside location is rejected by backend.
- [ ] Direct API request without a valid session is rejected.
- [ ] Denied/poor-accuracy GPS shows retry/staff-assist path.
- [ ] Staff exception code is table-bound, expires, single-use and audited.
- [ ] UI does not claim GPS is impossible to spoof or absolute proof.

### Kitchen and owner
- [ ] Orders appear on owner and kitchen dashboard in real time.
- [ ] Kitchen can update allowed statuses.
- [ ] Owner can create/edit/archive categories and items.
- [ ] Price/availability changes affect future orders only.
- [ ] Table QR can be printed and revoked/regenerated.
- [ ] Role restrictions prevent kitchen/waiter from seeing unauthorized reports/settings.

### Bill and payment
- [ ] Request Bill creates one active request and notifies waiter.
- [ ] Waiter can accept and generate one combined bill for all eligible orders.
- [ ] New orders are blocked after bill issue.
- [ ] Bill snapshot does not change when menu prices later change.
- [ ] Dynamic QR is associated with exact bill and amount.
- [ ] Payment is marked successful only after backend verification.
- [ ] Failed/pending/expired payment can be retried safely.
- [ ] Cash payment is pending until authorized staff confirms receipt.
- [ ] Bill becomes paid only when full outstanding amount is settled.
- [ ] Staff can close session only after payment is fully settled.
- [ ] Void/reopen actions require permission, reason and audit log.

### Reporting/security
- [ ] Pending cash is not counted as collected income.
- [ ] Online and cash collections reconcile to payment records.
- [ ] Refunds reduce net collections and remain traceable.
- [ ] Customer information is role-restricted.
- [ ] Firestore rules deny unsafe direct writes.
- [ ] Secrets do not appear in browser code or repository.
- [ ] Audit logs record important financial/admin actions.
- [ ] Backup and restore process is tested.

## 22. Phased implementation plan

### Phase 0 — Project foundation
- Create React/TypeScript web app structure.
- Enable Firebase after selecting region.
- Configure Firestore, Authentication and Storage as needed.
- Establish server API and Firebase Admin SDK.
- Add role middleware, validation, error handling and design system.

### Phase 1 — Restaurant setup and menu
- Restaurant profile/settings.
- Menu categories/items/variants/add-ons.
- Storage uploads.
- Owner sign-in and owner menu management.

### Phase 2 — Tables, QR and customer ordering
- Table management and QR generation.
- Customer menu routes.
- Cart and customer details.
- Geofence and QR verification.
- Ordering sessions and multiple orders.
- Owner/kitchen live order feeds.

### Phase 3 — Waiter and table-session workflow
- Waiter roles/dashboard.
- Table session lifecycle.
- Request Bill notifications.
- Staff assignment.
- Combined bill calculation and immutable bill snapshot.

### Phase 4 — Payment and settlement
- Payment provider adapter.
- Dynamic UPI QR/payment attempt creation.
- Webhook verification and reconciliation.
- Cash settlement workflow.
- Receipt and session closure.

### Phase 5 — Reports, hardening and launch
- Customer management.
- Financial reports and exports.
- Audit logs.
- Firestore rules review.
- Real-device testing.
- Payment sandbox tests.
- Backup/restore, monitoring and Cloud Run deployment.

Do not fake production integrations. Until payment credentials are configured, use a clearly labelled payment sandbox/demo mode; never show a fake QR as a real payable QR and never mark demo payments as real collections.

## 23. Testing strategy

- Unit tests: bill arithmetic, tax/discount rounding, state transitions, geofence calculations, permissions.
- Integration tests: order creation, table-session linking, bill generation, payment webhook, cash settlement.
- Security tests: direct API without QR, expired token, forged role, altered price, duplicate order, replayed webhook, cross-restaurant data access.
- UI tests: mobile menu, cart, customer form, waiter bill request, kitchen updates, print view.
- Device tests: Android Chrome and iOS Safari GPS permission and location accuracy.
- Payment tests: provider sandbox success, failure, expiry, duplicate webhook, delayed webhook, mismatch amount and duplicate capture.
- Operational test: simulate restaurant rush with many concurrent table orders and live dashboard subscriptions.

## 24. Assumptions and decisions to confirm before production

These can be configured without changing the core architecture:
- Restaurant name, logo, address, phone and table count.
- Menu items, variants, add-ons and food categories.
- Tax treatment, GSTIN and invoice numbering.
- Service charge/discount policy.
- Geofence shape/radius and acceptable accuracy.
- Whether an active bill request allows another order until bill issuance (default: yes).
- Which payment provider has been onboarded and supports the required dynamic UPI QR flow.
- Staff role permissions and whether waiter can confirm cash.
- Whether mobile OTP is required or just name/phone is collected for MVP.

---

# PART B — GOOGLE AI STUDIO MASTER BUILD PROMPT

Copy everything inside the prompt block below into **Google AI Studio → Build mode → New app**. Choose a web application. When AI Studio asks to enable Firebase, review the project and region before approving. For India, consider `asia-south1` (Mumbai) if available; confirm before creation because the database location cannot be changed later.

## MASTER PROMPT (copy/paste)

You are a senior full-stack product engineer, solution architect, database designer, security engineer and UI/UX designer. Build a complete, working, mobile-first restaurant QR ordering, waiter bill and payment management web application. Do not create only a static design or frontend mockup. Implement persistent database storage, server-side validation, authentication, role permissions, real-time dashboards and all core workflows described below.

### 1. Product identity

Product name: Restaurant QR Ordering & Table Billing System.
Market: India. Currency: INR (₹). Default timezone: Asia/Kolkata.
Build a single-restaurant MVP with a multi-restaurant-ready data model (`restaurantId` on all business records). Use React + TypeScript for the web app, the Node.js server runtime for trusted APIs and webhooks, Firebase Authentication for staff accounts, Cloud Firestore for persistent data and realtime subscriptions, and Firebase Storage/Google Cloud Storage for images where available. Use Firebase Admin SDK only on the server for privileged database actions. Use a clean repository/service architecture so database and payment provider implementations can be replaced later.

### 2. Critical business workflow — follow exactly

A. Customer scans the unique QR code attached to a restaurant table. The URL identifies the restaurant and table and contains an unguessable QR token. Validate the token on the server.

B. Customer opens the menu, selects food, variants, add-ons, quantities and special instructions, then enters name and mobile number. The customer may place more than one order during the same table visit.

C. Before an order is submitted, verify both the table QR token and an active short-lived on-premises ordering session. Use browser geolocation and backend geofence validation. The menu may be browsed outside the restaurant, but order creation must be rejected outside the permitted area or without a valid session. A staff-issued, one-time, table-bound approval code is the fallback for GPS permission/accuracy problems. Be honest in UI copy: GPS may be inaccurate or spoofed; QR + geofence is an anti-abuse measure, not absolute physical-presence proof. Never track a customer continuously.

D. When the customer taps Place Order, create/reuse the table's active session atomically (so concurrent devices cannot create duplicate active sessions), create an order with status NEW, link it to that session, and notify owner and kitchen dashboards in real time. **Do not ask for payment, do not show online/cash payment selection and do not collect money at food-order checkout.** This is a mandatory product rule.

E. Allow multiple orders in the same table session. The customer can see a safe session summary. All orders are kept separately for kitchen workflows but will later be grouped into one final table bill.

F. After finishing, customer taps Request Bill. Create one active bill request for the table session and notify waiters and owner in real time. Show “Bill requested; a staff member will visit your table.” Avoid duplicate active requests.

G. Waiter accepts the request, visits table, reviews all billable orders in the session, then generates one final itemized bill. The server snapshots line items, names, prices, quantities, add-ons, taxes, charges and total. Bill is immutable after issue. Once issued, block new customer orders for that session. If an extra order is required, authorized staff must void/reopen with a reason and audit it, then generate a replacement bill.

H. The waiter presents/prints the final bill with a **dynamic, bill-specific UPI payment QR** for the exact amount. Integrate through a configurable payment-provider adapter. Do not fabricate a QR or assume a generic static UPI QR is verified. Payment provider account, API keys and webhook secrets must be supplied by the restaurant owner/developer through server-side Secrets. If credentials are missing, show an explicit sandbox/demo state and never claim money was collected.

I. The customer can settle the final bill by UPI/online QR or cash. For UPI, verify the signed payment webhook or fetch status server-to-server before marking paid. Never trust a client redirect or screenshot. For cash, only authorized waiter/cashier can record the cash as received, with their UID, timestamp and audit log. For MVP require full payment in one method; do not implement split payment unless asked later.

J. After full settlement, mark bill PAID and table session PAID_AWAITING_CLOSE. Waiter confirms table cleared and closes it. Only then make the table session CLOSED and available for the next visit.

### 3. User roles

Implement role-based access for:
- OWNER: full access.
- MANAGER: operational management based on permissions.
- WAITER: view tables, orders and bill requests; accept bill request; generate/print bill; show payment QR; record cash if allowed; close paid sessions.
- KITCHEN: view order ticket details and update NEW → ACCEPTED → PREPARING → READY only.
- CASHIER: view bills/payments and confirm cash receipt; no menu price editing by default.
- CUSTOMER: anonymous table-scoped guest session; no admin access.

Use Firebase Authentication for staff. Store staff-to-restaurant membership and role in server-controlled records or custom claims issued only by trusted server code. Never accept a role or restaurantId from the browser without checking it against authenticated identity and server data. Do not provide an open public owner signup. Seed or document a secure first-owner bootstrap method using environment configuration or a one-time server-side setup action; do not hardcode an owner password.

### 4. Required screens

CUSTOMER:
- Restaurant/table menu page with restaurant logo, name and Table number.
- Category filter and item search.
- Food item detail modal/page with variants, add-ons, price and special instructions.
- Cart with quantity edits, remove item and calculated display total.
- Customer name/mobile form.
- Location verification state (checking, verified, outside, denied, inaccurate, retry, ask staff).
- Order confirmation and order tracking.
- Table-session summary with multiple orders and Request Bill button.
- Bill request status.
- Final issued bill page with itemization, total, UPI QR/payment state or cash instructions.
- Payment confirmation/receipt state.

OWNER/ADMIN:
- Secure login.
- Dashboard overview with today orders, open tables, bill requests, bills pending payment, gross bill value, collected income, cash collected, online collected, pending cash, refunds and best sellers.
- Live order management with search/filter/detail/status controls.
- Table and table-session management.
- QR code management: create, download, print, revoke/regenerate.
- Menu categories CRUD.
- Menu item CRUD with photos, price, variants, add-ons, food type, availability and sold-out toggle.
- Bill request management and waiter assignment.
- Bill and payment management, reconciliation and reprint.
- Customer list/search/profile/order history.
- Staff management and roles.
- Daily/weekly/monthly reports with CSV export and print/PDF-friendly view.
- Restaurant settings: profile, opening hours, timezone, taxes/charges, geofence and payment integration status.
- Audit log.

WAITER:
- Mobile-friendly dashboard.
- New/unassigned and assigned bill requests.
- Table details and all orders in session.
- Accept/assign request.
- Generate final bill.
- Print bill (A4 and 80mm thermal-friendly layout).
- Create/show dynamic payment QR through provider adapter.
- Record cash received if permission allows.
- View settlement status and close paid session.

KITCHEN:
- Large order cards grouped by NEW, PREPARING and READY.
- Table/order number, time, item quantity, variants/add-ons and special instructions.
- Controls for allowed preparation transitions.
- Real-time updates and optional sound/in-app alert.

### 5. Design system

Create a premium, modern, clean restaurant SaaS interface. Use warm neutral background surfaces, dark readable typography and one restrained accent color. Use consistent spacing, clear section hierarchy, subtle borders and shadows, rounded cards, well-designed tables, useful status chips and polished icons. Avoid generic clutter, giant gradients and excessive decorative cards. Customer and waiter screens must be mobile-first with large touch targets. Owner dashboard must work beautifully on desktop/tablet and remain usable on mobile. Include loading, empty, success, error, offline and permission-denied states. Use accessible contrast, semantic HTML, keyboard focus and responsive layouts.

### 6. Required database collections / logical model

Use Firestore with restaurant scope. Create and document collections/documents for:
- restaurants
- staff/users (restaurant membership + role)
- tables
- QR token hashes/versions
- menuCategories
- menuItems (including variants/add-ons)
- customers
- tableSessions
- orders and order items / snapshots
- billRequests
- bills and immutable bill line snapshots
- payments/payment attempts
- locationChecks
- auditLogs

All business documents must contain `restaurantId` or be nested under restaurant path. Include createdAt/updatedAt server timestamps. Store currency values as integer paise, never floating-point rupees. Store item-name, price, add-on and tax snapshots for orders and bills so historical records cannot change when menu/settings change. Use normalized phone numbers for customer lookup. Add indexes needed for dashboard filters and status/time queries.

Use these main states:
- Order: NEW, ACCEPTED, PREPARING, READY, SERVED, COMPLETED, CANCELLED, VOIDED.
- Table session: OPEN, BILL_REQUESTED, BILL_ASSIGNED, BILL_ISSUED, PAID_AWAITING_CLOSE, CLOSED, VOIDED.
- Bill request: REQUESTED, ACCEPTED, IN_PROGRESS, BILL_ISSUED, CANCELLED, COMPLETED.
- Bill: DRAFT, ISSUED, PAID, VOID, CANCELLED, REFUND_PENDING, REFUNDED.
- Payment: CREATED, PENDING, SUCCEEDED, FAILED, EXPIRED, REFUND_PENDING, REFUNDED, CASH_RECORDED.

Do not let the browser choose arbitrary status values. Implement server-side state-transition validation.

### 7. Essential data and money rules

- Customer name and mobile are captured at order placement. Email optional.
- Multiple customer devices may place orders into one table session; keep each order attribution but do not expose other diners' phone numbers to customer browsers.
- Server calculates all prices and totals. Never trust cart totals from browser.
- Use price snapshots in order and bill records.
- Configure tax rates/charges in restaurant settings; never hardcode GST rates.
- Display tax components only as configured by the owner.
- Use deterministic integer-paise math and rounding.
- A table bill combines every billable order in the table session.
- Cash pending is not collected income.
- Collected income = verified online payments + staff-confirmed cash − completed refunds.
- Voids/cancellations are excluded from collected income but visible in reports.

### 8. Location validation implementation

- QR code contains restaurant/table public identifier and an unguessable token; store only token hash server-side.
- Resolve token on server.
- Create or reuse one active table session atomically when the first validated order is submitted; ensure concurrent devices at one table cannot create duplicate active sessions.
- Keep guest session credentials in secure HttpOnly SameSite cookies where supported, not in URL/localStorage.
- Request browser geolocation only when customer attempts to order or needs to create ordering session.
- Check accuracy, timestamp, radius or polygon on server.
- Issue short-lived signed token bound to table, restaurant and guest session.
- Revalidate every order request.
- Default to deny if token invalid, location outside, check stale or session expired.
- On permission denial/poor accuracy show retry and staff-issued one-time code route.
- Staff code must be single-use, table-bound, short expiry and audit logged.
- Static QR can be photographed and GPS can be spoofed; explicitly document limitations and support rotating QR as a stronger future option.
- Do not use IP alone to decide whether user is inside.
- Do not store a continuous trail of customer coordinates.

### 9. Backend architecture and security

Create Node.js server routes/services for:
- Public restaurant/menu/table QR resolution.
- Location verification and short-lived ordering session issuance.
- Order creation and idempotency.
- Session summary and Request Bill.
- Staff authentication/authorization middleware.
- Order status updates.
- Bill request assignment.
- Final bill generation.
- Payment QR/payment intent creation.
- Payment provider webhook and server-side verification.
- Cash payment recording.
- Bill void/reopen and table closure.
- Menu/table/staff administration.
- Reports and exports.

Use Firebase Admin SDK server-side. Firestore security rules must default deny direct client writes to orders, bills, payments, staff roles, cash confirmation, audit logs and sensitive customer data. Allow only narrowly scoped public menu reads and protected guest status reads. Validate every API payload with schemas. Enforce restaurant scoping, role permissions, rate limits and idempotency. Audit important actions.

Keep all secret values in Google AI Studio server-side Secrets/environment variables. Never put payment secrets, webhook secrets or Admin credentials in client code, public Firestore documents, generated QR data or Git history. Add clear setup documentation listing required environment variables using placeholder names, not real secrets.

### 10. Payment provider adapter

Implement an interface with methods such as:
- `createBillPayment({ billId, billNumber, amountPaise, currency })`
- `verifyWebhook({ rawBody, headers })`
- `fetchPaymentStatus({ providerPaymentId })`
- `refundPayment(...)` (optional/permission protected)

Do not pretend a real payment provider is configured before credentials are added. If credentials are absent, provide an explicit SANDBOX/DEMO mode with a visible banner, simulated test-only outcomes and no real revenue reporting. Never display a fake QR as a genuine payment code. When a provider is configured, its dynamic QR or hosted payment QR must be tied to the exact bill amount and reference. Verify webhook signatures, handle duplicate events and delayed webhooks, and reconcile payment status server-to-server.

### 11. Bill generation and waiter workflow

When Request Bill is pressed, notify waiters in real time and create only one active request. Waiter accepts it, reviews all billable orders and generates final bill. Use a Firestore transaction or safe server-side concurrency guard to prevent two staff members issuing duplicate bills simultaneously. Snapshot bill items, tax, discount and charges. After issue, lock customer ordering for that session. Permit authorized void/reopen only with a reason and audit. Bill printing must have a clean A4 and 80mm format with restaurant details, bill number, date/time, table, item lines, tax breakdown and total. Print view should hide web navigation/buttons.

### 12. Reporting

Create daily, weekly, monthly and custom date reports. Clearly distinguish gross bill value, collected income and pending amount. Online collection must come from verified payment records; cash from confirmed cash records; refunds reduce net collections. Exclude cancelled/voided/unpaid items from collected income. Provide date filters and CSV export. PDF can be browser print-to-PDF if a dedicated PDF backend is not available; label it clearly.

### 13. Reliability and edge cases

Handle invalid/expired QR, inactive table, restaurant closed, poor GPS, denied GPS, stale location session, out-of-geofence, sold-out item, price changes, duplicate submit, multiple devices at one table, multiple orders, duplicate Request Bill, additional order during bill request, new order after bill issue, waiter reassignment, expired QR payment, failed payment, delayed/duplicate webhook, browser closed after payment, duplicate payment, partial cash entered, unauthorized cash confirm, table paid but not cleared, network interruption and owner tax/menu changes during an active session.

### 14. Build quality requirements

- Implement all core pages and workflows; do not leave inert buttons or fake navigation.
- No placeholder lorem ipsum in main screens; use realistic sample/demo records clearly labelled.
- Seed development data only through a safe seed script or protected setup action.
- Keep components modular and typed.
- Include form validation, success/error notifications and confirmation dialogs.
- Add loading and empty states.
- Add README with architecture, setup, Firebase configuration, environment variable names, payment adapter setup, seed/demo data instructions, security rules and deployment steps.
- Add Firestore indexes and security rules files.
- Add tests for monetary calculations, state transitions, authorization, duplicate requests and payment webhook idempotency.
- Run typecheck/build/tests, fix all errors and inspect the app in preview before declaring completion.

### 15. Build sequence

Work in manageable stages while keeping the whole architecture in mind:
1. Create project architecture, theme and routes; enable Firebase and verify Firestore/Auth connection.
2. Implement staff authentication, roles and restaurant settings.
3. Implement menu management and public customer menu.
4. Implement table/QR, geofence and guest ordering session.
5. Implement cart, order creation and real-time owner/kitchen screens.
6. Implement table sessions and Request Bill workflow.
7. Implement waiter dashboard, final bill generation and print layouts.
8. Implement payment adapter, dynamic QR integration boundary, webhook verification and cash recording.
9. Implement customer management, reports, audit logs and settings.
10. Add security rules, indexes, tests, README and deployment readiness.

Do not stop after creating the dashboard UI. Persist all core data in Firestore and use server routes for privileged mutations. If an external provider credential or merchant account is missing, implement the adapter boundary and clearly mark integration as not configured; do not fabricate success.

First, inspect the available AI Studio project capabilities and create the application foundation. Then build the complete MVP. At the end, report which features are fully implemented, which require external credentials, any deployment configuration still needed, and the tests actually run. Do not claim a test passed unless it was executed.

--- END MASTER PROMPT ---

# PART C — FOLLOW-UP PROMPTS FOR ITERATING IN AI STUDIO

Use these after the master prompt if the agent builds an incomplete first pass. Paste one at a time.

## Prompt 1 — Audit the build against the PRD

Audit the entire current codebase against the Restaurant QR Ordering & Table Billing PRD. Do not redesign or remove working features. Produce a checklist of missing, incomplete, insecure or nonfunctional requirements, then fix them in priority order. Inspect customer flow, owner, waiter and kitchen dashboards, Firestore persistence, server-side authorization, location validation, table sessions, bill generation, payment handling, reports, mobile responsiveness and error states. Verify that order placement has NO payment step and that payment happens only after Request Bill and waiter-issued final bill. Run typecheck/build/tests and report actual results.

## Prompt 2 — Verify the order-to-bill business logic

Review and test the exact business flow: customer scans table QR → validates location → places one or more unpaid food orders → orders appear in kitchen/owner dashboards → customer requests bill → waiter accepts → waiter generates one combined bill for the active table session → bill-specific UPI QR or cash settlement → verified payment → waiter closes session. Fix any mismatch. Make sure multiple orders are not billed separately by accident, bill requests cannot duplicate, and additional orders are blocked after bill issue unless an authorized user voids/reopens with a reason.

## Prompt 3 — Security review

Perform a security review. Try direct API calls without a valid QR token, without a current location session, with an expired session, with a forged restaurantId, with a customer role, and with manipulated prices/totals. Try direct Firestore writes for orders, bill/payment status, cash confirmations and staff roles. Confirm that server authorization prevents every unauthorized action. Review Firestore rules, CORS, rate limits, idempotency, webhook signature verification, secrets exposure, customer-data access and cross-restaurant isolation. Fix issues and add tests. Do not claim GPS is impossible to spoof.

## Prompt 4 — Payment integration readiness

Review the payment provider adapter. Confirm that payment QR creation is bill-specific and amount-specific, provider credentials are server-side secrets, webhook signature is verified against the raw request body, duplicate webhooks are idempotent, and payment status can be fetched server-to-server. Ensure no frontend redirect or screenshot can mark a bill paid. If real credentials are missing, leave a clearly labelled sandbox mode and provide a precise list of required secret names and provider onboarding tasks without fabricating a real QR.

## Prompt 5 — Final launch readiness

Prepare the app for a controlled restaurant pilot. Test on Android Chrome and iPhone Safari; test GPS permission and poor accuracy indoors; print table QR codes; test all table/session states; test kitchen and waiter notifications; print A4 and 80mm bills; test UPI provider sandbox success/failure/expiry/delayed webhook; test cash confirmation; reconcile reports; review Firestore security rules; verify backups; verify Cloud Run configuration; and write a step-by-step owner/staff setup guide. Report all unresolved blockers honestly.

---

# PART D — HOW TO USE THIS WITH GOOGLE AI STUDIO

1. Open Google AI Studio and select **Build** / **New app**.
2. Choose a web application, not native Android, for this first restaurant website.
3. Paste **PART B — MASTER PROMPT** into the build prompt.
4. When AI Studio offers Firebase setup, inspect the Google Cloud/Firebase project and choose the database region before confirming. Consider Mumbai (`asia-south1`) for an India-based restaurant if it is available for the selected setup. Firestore location cannot be changed after provisioning.
5. Let the agent generate the app and preview it. Test the customer menu first, then staff roles and order flow.
6. Use the follow-up prompts in Part C one at a time to audit and complete the build.
7. Create a payment-provider merchant account and add its API keys/webhook secret only in server-side Secrets. A dynamic bill QR cannot process real payments until this is configured and tested with the provider.
8. Connect GitHub or export a ZIP for version control and independent review.
9. Deploy to Cloud Run only after security, payment, location and backup tests pass.
10. Print a unique QR for each real table and test the complete dine-in journey before opening it to customers.

## Important implementation notes

- Google AI Studio Build mode can generate a React web app with a Node.js server runtime, npm packages, server-side secrets, Firebase Firestore/Authentication integration, and Cloud Run deployment. Use these features for the implementation rather than building a frontend-only prototype.
- The application still needs a Firebase project/database decision, staff setup, payment-provider merchant account and production secrets. AI-generated code does not automatically create a verified payment merchant account.
- Firestore region selection is permanent for the database. Confirm location before provisioning.
- Location checks based on browser GPS are a practical barrier but not guaranteed proof. For stronger assurance, use rotating table QR screens or staff-issued short-lived one-time approval.
- Do not launch with demo payments presented as real payments.

## Official platform references

- Google AI Studio Build mode: https://ai.google.dev/gemini-api/docs/aistudio-build-mode
- Firebase integration for Google AI Studio: https://firebase.google.com/docs/ai-assistance/ai-studio-integration
- Firestore locations: https://firebase.google.com/docs/firestore/locations
