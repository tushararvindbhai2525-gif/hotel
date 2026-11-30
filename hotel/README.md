# Saffron & Ember — Restaurant QR Ordering, Waiter Billing & Table Settlement

A mobile-first dine-in QR ordering, waiter bill generation, and table settlement platform built for Indian restaurants (`INR ₹`, `Asia/Kolkata`), operating with **no external payment gateway**.

## Key Architecture & Workflow

1. **Table QR Ordering (No Payment at Order Placement)**:
   - Customers scan a table-bound QR code (`/r/:restaurantSlug/t/:tablePublicId?k=:opaqueQrToken`).
   - Menu browsing is public; placing an order verifies both the table QR token hash and an on-premises location check (one-shot GPS geofence verification with accuracy/staleness limits, or a 5-minute single-use staff approval code fallback).
   - No payment method or checkout payment occurs when ordering food. Multiple orders from one table visit share an atomic `TableSession`.
2. **Request Bill & Immutable Final Bill Snapshot**:
   - Customer taps **Request Bill** -> alerts Waiter and Owner in real time via Server-Sent Events (`/api/realtime/stream`), preventing duplicate open requests.
   - Waiter accepts the request, reviews active orders, optionally applies an authorized discount, and generates an **immutable final bill snapshot** using integer-paise math and configurable restaurant tax rules (`TaxRule[]`) and service charges.
   - Once `BILL_ISSUED`, new customer orders are locked unless an authorized Manager/Owner voids the bill with a mandatory reason (recorded in `auditLogs`).
3. **Direct Settlement & Table Close (No Payment Gateway)**:
   - Authorized staff confirm **Cash**, **Direct UPI**, or **Card / POS** settlement directly at the table or counter with staff UID, optional reference/UTR note, and audit trail.
   - Optionally, the Owner can configure the restaurant's own `Direct UPI ID (VPA)` in **Settings** to display a scannable `upi://pay` QR code on issued bills without any payment gateway integration.
   - Waiter explicitly closes the paid session (`PAID_AWAITING_CLOSE -> CLOSED`) to make the table available for the next guests.

## Persistence & Auth Architecture

- **Backend**: Express + TypeScript (`server.ts`) serving both API endpoints (`/api/*`) and the React Vite SPA.
- **Storage**: Serialized atomic file repository (`server/repository.ts` -> `./data/restaurant-db.json`).
  - *Note*: Firebase setup was declined, so persistence and authentication run locally via the Node.js server (`scrypt` password hashing + HMAC-SHA256 staff Bearer tokens held in JS memory + `HttpOnly` signed guest session cookies).
- **Privacy Boundaries**:
  - Kitchen accounts (`KITCHEN`) cannot read customer phone numbers, payments, or financial reports.
  - Other devices sharing a table see itemized table orders without exposing personal phone numbers.

## Environment Variables (`.env`)

See `.env.example` for supported variables:
- `PORT=3000`
- `SESSION_SECRET`: Secret key for signing staff tokens, location tokens, and guest cookies.
- `DATA_DIR`: Optional directory override for `restaurant-db.json` (useful in tests or persistent volumes).

## GPS & Geofence Limitations Disclosure

- Browser geolocation can vary indoors (Wi-Fi/cell triangulation) and can be spoofed on rooted devices; therefore, geofencing is paired with table-bound QR tokens and an explicit 5-minute single-use **Staff Approval Code** fallback (`POST /api/staff/tables/:tableId/location-override`).
- Coordinates are checked **only at verification/order time** and are never tracked continuously in the background.

## Running & Testing

```bash
npm install
npm run dev      # Starts Express + Vite on http://localhost:3000
npm test         # Runs unit & API integration tests
npm run build    # Builds frontend into dist/
npm start        # Runs production Express server on port 3000
```
