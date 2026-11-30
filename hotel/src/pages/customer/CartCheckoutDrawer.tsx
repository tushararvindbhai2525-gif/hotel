import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Loader2,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { ApiError, apiFetch } from '../../lib/api';
import { calculateOrderLineTotalPaise, formatPaiseToINR } from '../../shared/billing';
import { CartDraftItem } from './DishModal';

export interface LocationState {
  status: 'UNCHECKED' | 'CHECKING' | 'VERIFIED' | 'OUTSIDE' | 'DENIED' | 'INACCURATE' | 'ERROR';
  locationToken: string | null;
  expiresAt: string | null;
  message: string;
}

export function CartCheckoutDrawer({
  restaurantSlug,
  tableId,
  tableNumber,
  qrToken,
  enforceGeofence,
  cart,
  guestProfile,
  onChangeGuestProfile,
  locationState,
  onSetLocationState,
  onUpdateQty,
  onRemoveItem,
  onClearCart,
  onOrderCreated,
  onClose,
}: {
  restaurantSlug: string;
  tableId: string;
  tableNumber: string;
  qrToken: string;
  enforceGeofence: boolean;
  cart: CartDraftItem[];
  guestProfile: { name: string; phone: string; email: string };
  onChangeGuestProfile: (next: { name: string; phone: string; email: string }) => void;
  locationState: LocationState;
  onSetLocationState: (next: LocationState) => void;
  onUpdateQty: (cartItemId: string, delta: number) => void;
  onRemoveItem: (cartItemId: string) => void;
  onClearCart: () => void;
  onOrderCreated: (sessionId: string) => void;
  onClose: () => void;
}) {
  const customerName = guestProfile.name;
  const customerPhone = guestProfile.phone;
  const customerEmail = guestProfile.email;
  const setCustomerName = (name: string) => onChangeGuestProfile({ ...guestProfile, name });
  const setCustomerPhone = (phone: string) => onChangeGuestProfile({ ...guestProfile, phone });
  const [orderNotes, setOrderNotes] = useState('');
  const [overrideCode, setOverrideCode] = useState('');
  const [showOverrideInput, setShowOverrideInput] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const estimatedSubtotalPaise = cart.reduce((acc, item) => {
    const line = calculateOrderLineTotalPaise({
      baseUnitPricePaise: item.menuItem.pricePaise,
      variantDeltaPaise: item.variantDeltaPaise,
      addons: item.addons,
      quantity: item.quantity,
    });
    return acc + line.lineSubtotalPaise;
  }, 0);

  const verifyViaGps = async () => {
    setError(null);
    onSetLocationState({
      status: 'CHECKING',
      locationToken: null,
      expiresAt: null,
      message: 'Checking browser location...',
    });

    if (!navigator.geolocation) {
      onSetLocationState({
        status: 'ERROR',
        locationToken: null,
        expiresAt: null,
        message: 'This browser does not support geolocation. Ask your waiter for a 1-time table code.',
      });
      setShowOverrideInput(true);
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const res = await apiFetch<{
            verified: boolean;
            locationToken: string;
            expiresAt: string;
            message: string;
          }>('/api/public/location/verify', {
            method: 'POST',
            body: JSON.stringify({
              method: 'GEOFENCE_GPS',
              restaurantSlug,
              tableId,
              qrToken,
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              accuracyMeters: pos.coords.accuracy,
              timestampMs: pos.timestamp || Date.now(),
            }),
          });
          onSetLocationState({
            status: 'VERIFIED',
            locationToken: res.locationToken,
            expiresAt: res.expiresAt,
            message: res.message,
          });
        } catch (err) {
          const apiErr = err as ApiError;
          const result = String(apiErr.data?.result || '');
          onSetLocationState({
            status:
              result === 'OUTSIDE'
                ? 'OUTSIDE'
                : result === 'INACCURATE'
                  ? 'INACCURATE'
                  : 'ERROR',
            locationToken: null,
            expiresAt: null,
            message: apiErr.message,
          });
          setShowOverrideInput(true);
        }
      },
      (geoErr) => {
        const denied = geoErr.code === geoErr.PERMISSION_DENIED;
        onSetLocationState({
          status: denied ? 'DENIED' : 'INACCURATE',
          locationToken: null,
          expiresAt: null,
          message: denied
            ? 'Location permission was denied. Enable browser location or ask staff for a 1-time approval code.'
            : 'Unable to obtain a sharp GPS reading indoors. Retry or ask staff for a 1-time code.',
        });
        setShowOverrideInput(true);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 },
    );
  };

  const verifyViaStaffCode = async () => {
    if (!overrideCode.trim()) {
      setError('Enter the 6-character code provided by your waiter.');
      return;
    }
    setError(null);
    onSetLocationState({
      status: 'CHECKING',
      locationToken: null,
      expiresAt: null,
      message: 'Validating staff approval code...',
    });
    try {
      const res = await apiFetch<{
        verified: boolean;
        locationToken: string;
        expiresAt: string;
        message: string;
      }>('/api/public/location/verify', {
        method: 'POST',
        body: JSON.stringify({
          method: 'STAFF_OVERRIDE_CODE',
          restaurantSlug,
          tableId,
          qrToken,
          code: overrideCode.trim(),
        }),
      });
      onSetLocationState({
        status: 'VERIFIED',
        locationToken: res.locationToken,
        expiresAt: res.expiresAt,
        message: res.message,
      });
      setShowOverrideInput(false);
    } catch (err) {
      onSetLocationState({
        status: 'ERROR',
        locationToken: null,
        expiresAt: null,
        message: err instanceof Error ? err.message : 'Code validation failed.',
      });
    }
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (cart.length === 0) {
      setError('Your cart is empty.');
      return;
    }
    if (!customerName.trim() || customerName.trim().length < 2) {
      setError('Please enter your name.');
      return;
    }
    if (!customerPhone.trim()) {
      setError('Please enter your 10-digit mobile number.');
      return;
    }

    setSubmitting(true);
    try {
      const idempotencyKey = `ord_${tableId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const res = await apiFetch<{ sessionId: string }>('/api/customer/orders', {
        method: 'POST',
        body: JSON.stringify({
          restaurantSlug,
          tableId,
          qrToken,
          locationToken: locationState.locationToken || undefined,
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          customerEmail: customerEmail.trim(),
          specialInstructions: orderNotes.trim() || undefined,
          idempotencyKey,
          items: cart.map((c) => ({
            menuItemId: c.menuItem.id,
            variantId: c.variantId,
            addonIds: c.addonIds,
            quantity: c.quantity,
            specialInstructions: c.specialInstructions || undefined,
          })),
        }),
      });
      onClearCart();
      onOrderCreated(res.sessionId);
    } catch (err) {
      const apiErr = err as ApiError;
      setError(apiErr.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Order cart for Table ${tableNumber}`}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm p-0 sm:p-4"
    >
      <div className="w-full max-w-xl rounded-t-3xl sm:rounded-2xl border border-[#E5E2DC] bg-white shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b border-stone-200 px-5 py-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-stone-900">
              Your Order · {tableNumber}
            </h2>
            <p className="text-xs text-stone-500">
              No payment needed now — tap Request Bill after your meal.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close cart"
            className="flex h-10 w-10 items-center justify-center rounded-full text-stone-600 hover:bg-stone-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form
          id="cart-checkout-form"
          onSubmit={handlePlaceOrder}
          className="flex-1 overflow-y-auto p-5 space-y-5"
        >
          {cart.length === 0 ? (
            <div className="py-10 text-center text-sm text-stone-500">
              Your cart is empty. Add dishes from the menu to send an order to the kitchen.
            </div>
          ) : (
            <>
              {/* Cart Items */}
              <div className="divide-y divide-stone-100 border-b border-stone-200 pb-3">
                {cart.map((item) => {
                  const line = calculateOrderLineTotalPaise({
                    baseUnitPricePaise: item.menuItem.pricePaise,
                    variantDeltaPaise: item.variantDeltaPaise,
                    addons: item.addons,
                    quantity: item.quantity,
                  });
                  return (
                    <div key={item.cartItemId} className="flex items-start justify-between gap-3 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-sm text-stone-900">{item.menuItem.name}</p>
                        {(item.variantName || item.addons.length > 0) && (
                          <p className="text-xs text-stone-500 mt-0.5">
                            {[item.variantName, ...item.addons.map((a) => a.name)]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                        {item.specialInstructions && (
                          <p className="text-xs italic text-stone-500 mt-0.5">
                            Note: {item.specialInstructions}
                          </p>
                        )}
                        <p className="mt-1 font-mono-tabular text-xs font-semibold text-stone-800">
                          {formatPaiseToINR(line.lineSubtotalPaise)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <div className="flex items-center rounded-lg border border-stone-200 bg-stone-50">
                          <button
                            type="button"
                            onClick={() => onUpdateQty(item.cartItemId, -1)}
                            aria-label={`Decrease quantity of ${item.menuItem.name}`}
                            className="flex h-9 w-9 items-center justify-center text-stone-700 hover:bg-stone-200/60"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span className="w-6 text-center font-mono-tabular text-xs font-semibold">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => onUpdateQty(item.cartItemId, 1)}
                            aria-label={`Increase quantity of ${item.menuItem.name}`}
                            className="flex h-9 w-9 items-center justify-center text-stone-700 hover:bg-stone-200/60"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRemoveItem(item.cartItemId)}
                          aria-label={`Remove ${item.menuItem.name}`}
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-stone-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Estimated Subtotal */}
              <div className="flex items-center justify-between text-sm">
                <span className="text-stone-600">Estimated Items Subtotal (excl. configured taxes)</span>
                <span className="font-mono-tabular font-semibold text-stone-900">
                  {formatPaiseToINR(estimatedSubtotalPaise)}
                </span>
              </div>

              {/* Guest Contact Details */}
              <div className="space-y-3 border-t border-stone-200 pt-4">
                <h3 className="text-sm font-semibold text-stone-900">Your Details</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="guest-name" className="block text-xs font-medium text-stone-700 mb-1">
                      Full Name *
                    </label>
                    <input
                      id="guest-name"
                      type="text"
                      required
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="e.g. Priya Sharma"
                      className="w-full min-h-[44px] rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#C2410C] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="guest-phone" className="block text-xs font-medium text-stone-700 mb-1">
                      Mobile Number *
                    </label>
                    <input
                      id="guest-phone"
                      type="tel"
                      required
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="10-digit mobile"
                      className="w-full min-h-[44px] rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#C2410C] focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="order-notes" className="block text-xs font-medium text-stone-700 mb-1">
                    Order Notes (optional)
                  </label>
                  <input
                    id="order-notes"
                    type="text"
                    value={orderNotes}
                    onChange={(e) => setOrderNotes(e.target.value)}
                    placeholder="Serve starters first, allergy note..."
                    className="w-full min-h-[44px] rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#C2410C] focus:outline-none"
                  />
                </div>
              </div>

              {error && (
                <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>{error}</span>
                </div>
              )}
            </>
          )}
        </form>

        {cart.length > 0 && (
          <div className="border-t border-stone-200 bg-white px-5 py-3.5 shrink-0 pb-safe">
            <button
              type="submit"
              form="cart-checkout-form"
              disabled={submitting}
              className="w-full min-h-[48px] rounded-xl bg-[#C2410C] px-5 py-3 text-sm font-semibold text-white hover:bg-[#9A3412] disabled:opacity-50 transition-colors"
            >
              {submitting ? 'Sending Order to Kitchen...' : 'Place Food Order (Pay Later)'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
