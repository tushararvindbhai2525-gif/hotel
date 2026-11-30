import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Receipt,
  Search,
  ShoppingBag,
  Utensils,
} from 'lucide-react';
import { apiFetch, notifyAutoSync, useRealtimeStream } from '../../lib/api';
import { calculateOrderLineTotalPaise, formatPaiseToINR } from '../../shared/billing';
import { FoodType, MenuCategory, MenuItem, TableSessionStatus } from '../../shared/types';
import { FoodTypeMark } from '../../components/ui/FoodTypeMark';
import { useToast } from '../../components/ui/ToastProvider';
import { CartDraftItem, DishModal } from './DishModal';
import { CartCheckoutDrawer, LocationState } from './CartCheckoutDrawer';
import { SessionBillDrawer, TableSessionSummaryData } from './SessionBillDrawer';

interface ResolvedTableData {
  table: {
    id: string;
    tableNumber: string;
    displayName: string;
    capacity: number;
    section: string;
  };
  restaurant: {
    id: string;
    name: string;
    slug: string;
    isOpen: boolean;
    acceptingOrders: boolean;
    settings: {
      allowOrdersDuringBillRequest: boolean;
      geofence: {
        mode: string;
        radiusMeters: number;
        maxAccuracyMeters: number;
        enforceGeofence: boolean;
      };
    };
  };
  activeSessionId: string | null;
  activeSessionStatus: TableSessionStatus | null;
}

export function CustomerMenuPage() {
  const navigate = useNavigate();
  const { restaurantSlug = 'saffron-ember', tablePublicId = 'T01' } = useParams();
  const [searchParams] = useSearchParams();
  const qrToken = searchParams.get('k') || '';
  const { showToast } = useToast();

  const [resolved, setResolved] = useState<ResolvedTableData | null>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [vegOnly, setVegOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [activeDish, setActiveDish] = useState<MenuItem | null>(null);
  const [cart, setCart] = useState<CartDraftItem[]>([]);
  const [showCart, setShowCart] = useState(false);
  const [showSession, setShowSession] = useState(false);
  const [sessionData, setSessionData] = useState<TableSessionSummaryData | null>(null);

  const [guestProfile, setGuestProfile] = useState({ name: '', phone: '', email: '' });
  const [locationState, setLocationState] = useState<LocationState>({
    status: 'UNCHECKED',
    locationToken: null,
    expiresAt: null,
    message: '',
  });

  const loadSession = useCallback(async () => {
    try {
      const query = new URLSearchParams();
      if (restaurantSlug) query.set('restaurantSlug', restaurantSlug);
      if (tablePublicId) query.set('tableNumber', tablePublicId);
      if (resolved?.table.id) query.set('tableId', resolved.table.id);

      const qs = query.toString();
      const s = await apiFetch<TableSessionSummaryData>(`/api/customer/table-session${qs ? `?${qs}` : ''}`);
      setSessionData(s);
    } catch (err) {
      console.warn('Failed to load table session:', err);
    }
  }, [restaurantSlug, tablePublicId, resolved?.table.id]);

  const loadMenu = useCallback(async () => {
    try {
      const m = await apiFetch<{ categories: MenuCategory[]; items: MenuItem[] }>(
        `/api/public/restaurant/${encodeURIComponent(restaurantSlug)}/menu`,
      );
      if (m && Array.isArray(m.categories)) setCategories(m.categories);
      if (m && Array.isArray(m.items)) setItems(m.items);
    } catch {
      // ignore
    }
  }, [restaurantSlug]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setResolveError(null);

    Promise.all([
      apiFetch<ResolvedTableData>('/api/public/table/resolve', {
        method: 'POST',
        body: JSON.stringify({
          restaurantSlug,
          tablePublicId,
          ...(qrToken ? { qrToken } : {}),
        }),
      }),
      apiFetch<{ categories: MenuCategory[]; items: MenuItem[] }>(
        `/api/public/restaurant/${encodeURIComponent(restaurantSlug)}/menu`,
      ),
    ])
      .then(([resData, menuData]) => {
        if (!active) return;
        setResolved(resData);
        setCategories(Array.isArray(menuData?.categories) ? menuData.categories : []);
        setItems(Array.isArray(menuData?.items) ? menuData.items : []);
        void loadSession();
      })
      .catch((err) => {
        if (!active) return;
        setResolveError(err instanceof Error ? err.message : 'Unable to verify table.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [restaurantSlug, tablePublicId, qrToken, loadSession]);

  const handleRealtimeEvent = useCallback(
    (ev: { type: string }) => {
      if (ev.type === 'MENU_UPDATED') {
        void loadMenu();
      } else if (ev.type === 'AUTO_SYNC') {
        void loadMenu();
        void loadSession();
      } else {
        void loadSession();
      }
    },
    [loadMenu, loadSession],
  );

  useRealtimeStream({
    enabled: Boolean(resolved),
    scope: 'customer',
    onEvent: handleRealtimeEvent,
  });

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const safeItems = Array.isArray(items) ? items : [];
    return safeItems.filter((item) => {
      if (selectedCategory !== 'ALL' && item.categoryId !== selectedCategory) return false;
      if (vegOnly && item.foodType !== FoodType.VEG) return false;
      if (q) {
        const hay = `${item.name || ''} ${item.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, selectedCategory, vegOnly, searchQuery]);

  const cartStats = useMemo(() => {
    let count = 0;
    let totalPaise = 0;
    for (const c of cart) {
      count += c.quantity;
      const line = calculateOrderLineTotalPaise({
        baseUnitPricePaise: c.menuItem.pricePaise,
        variantDeltaPaise: c.variantDeltaPaise,
        addons: c.addons,
        quantity: c.quantity,
      });
      totalPaise += line.lineSubtotalPaise;
    }
    return { count, totalPaise };
  }, [cart]);

  const addToCart = (draft: CartDraftItem) => {
    setCart((prev) => {
      const existingIdx = prev.findIndex((p) => p.cartItemId === draft.cartItemId);
      if (existingIdx >= 0) {
        const next = [...prev];
        next[existingIdx] = {
          ...next[existingIdx],
          quantity: next[existingIdx].quantity + draft.quantity,
        };
        return next;
      }
      return [...prev, draft];
    });
    showToast(`Added ${draft.menuItem.name} to your order`, 'success');
  };

  const updateCartQty = (cartItemId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => (c.cartItemId === cartItemId ? { ...c, quantity: c.quantity + delta } : c))
        .filter((c) => c.quantity > 0),
    );
  };

  const removeCartItem = (cartItemId: string) => {
    setCart((prev) => prev.filter((c) => c.cartItemId !== cartItemId));
  };

  const isSessionLockedByBill =
    sessionData?.session?.status === TableSessionStatus.BILL_ISSUED ||
    sessionData?.session?.status === TableSessionStatus.PAID_AWAITING_CLOSE;

  const handleCallWaiter = async () => {
    if (!resolved) return;
    try {
      await apiFetch('/api/customer/table/call-waiter', {
        method: 'POST',
        body: JSON.stringify({
          restaurantSlug,
          tableId: resolved.table.id,
          customerName: guestProfile.name,
          customerPhone: guestProfile.phone,
        }),
      });
      notifyAutoSync('STAFF_ASSISTANCE_REQUESTED');
      showToast(
        `Staff notified! A waiter is on their way to Table ${resolved.table.tableNumber}.`,
        'success',
      );
      await loadSession();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not alert waiter.', 'error');
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8F7F4] p-6 max-w-5xl mx-auto space-y-4">
        <div className="h-16 animate-pulse rounded-xl bg-white border border-[#E5E2DC]" />
        <div className="h-44 animate-pulse rounded-2xl bg-white border border-[#E5E2DC]" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-32 animate-pulse rounded-xl bg-white border border-[#E5E2DC]" />
          ))}
        </div>
      </div>
    );
  }

  if (resolveError || !resolved) {
    return (
      <div className="min-h-screen bg-[#F8F7F4] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-red-200 bg-white p-6 text-center space-y-4 shadow-sm">
          <AlertTriangle className="mx-auto h-10 w-10 text-red-600" />
          <h1 className="font-display text-xl font-semibold text-stone-900">
            Table QR Verification Failed
          </h1>
          <p className="text-sm text-stone-600">{resolveError}</p>
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-xl bg-stone-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-stone-800"
          >
            Return to Restaurant Home
          </Link>
        </div>
      </div>
    );
  }

  const orderCount = sessionData?.orders.length ?? 0;

  return (
    <div className="min-h-screen bg-[#F8F7F4] pb-24">
      {/* Compact Sticky Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#E5E2DC] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 sm:px-6 h-14">
          <div className="min-w-0 flex items-center gap-2 sm:gap-3">
            <span className="font-display text-sm sm:text-lg font-bold text-stone-900 truncate">
              {resolved.restaurant.name}
            </span>
            <span className="text-stone-300 shrink-0" aria-hidden="true">·</span>
            <span className="font-mono-tabular text-xs sm:text-sm font-semibold text-[#C2410C] whitespace-nowrap shrink-0">
              {resolved.table.tableNumber}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setShowSession(true)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#C2410C]/40 bg-orange-50 px-3 py-1.5 text-xs font-bold text-[#9A3412] hover:bg-orange-100 transition-colors whitespace-nowrap shrink-0 shadow-sm"
          >
            <Receipt className="h-4 w-4 text-[#C2410C]" />
            <span>
              {sessionData?.issuedBill
                ? 'My Bill (Final Bill)'
                : orderCount > 0
                  ? `My Bill (${orderCount})`
                  : 'My Bill'}
            </span>
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 sm:px-6 py-5 space-y-6">
        {/* Restaurant Status / Bill Lock Banner */}
        {(!resolved.restaurant.isOpen || !resolved.restaurant.acceptingOrders) && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
            Kitchen is currently paused or closed for new orders. You can still browse the menu.
          </div>
        )}

        {isSessionLockedByBill && (
          <div className="rounded-xl border border-orange-300 bg-orange-50 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-[#9A3412]">
                Final bill issued for Table {resolved.table.tableNumber}
              </p>
              <p className="text-xs text-stone-700">
                New orders are locked until settlement. Ask your waiter to reopen if you need to add more items.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowSession(true)}
              className="rounded-lg bg-[#C2410C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#9A3412]"
            >
              Open Bill &amp; Pay
            </button>
          </div>
        )}

        {/* Location quick status line */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-600">
          <span>
            {resolved.table.displayName} · {resolved.table.section} · Pay after your meal via Request Bill
          </span>
          {locationState.status === 'VERIFIED' && (
            <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Table location verified
            </span>
          )}
        </div>

        {/* Search & Dietary Controls */}
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-stone-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search paneer, biryani, naan..."
              aria-label="Search menu items"
              className="w-full min-h-[44px] rounded-xl border border-[#E5E2DC] bg-white pl-10 pr-4 text-sm text-stone-900 placeholder:text-stone-400 focus:border-[#C2410C] focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-1 rounded-xl border border-[#E5E2DC] bg-white p-1 shrink-0">
            <button
              type="button"
              onClick={() => setVegOnly(false)}
              className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                !vegOnly ? 'bg-stone-900 text-white' : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              All Dishes
            </button>
            <button
              type="button"
              onClick={() => setVegOnly(true)}
              className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                vegOnly ? 'bg-[#15803D] text-white' : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              Pure Veg Only
            </button>
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setSelectedCategory('ALL')}
            className={`min-h-[40px] rounded-lg px-4 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              selectedCategory === 'ALL'
                ? 'bg-[#C2410C] text-white'
                : 'border border-[#E5E2DC] bg-white text-stone-700 hover:bg-stone-50'
            }`}
          >
            All Categories
          </button>
          {(categories || []).map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategory(cat.id)}
              className={`min-h-[40px] rounded-lg px-4 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                selectedCategory === cat.id
                  ? 'bg-[#C2410C] text-white'
                  : 'border border-[#E5E2DC] bg-white text-stone-700 hover:bg-stone-50'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>

        {/* Menu Items Grid */}
        {filteredItems.length === 0 ? (
          <div className="rounded-2xl border border-[#E5E2DC] bg-white p-10 text-center text-sm text-stone-500">
            No dishes match your current filter. Try clearing search or category selection.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredItems.map((item) => (
              <div
                key={item.id}
                className={`flex gap-4 rounded-2xl border border-[#E5E2DC] bg-white p-4 transition-colors ${
                  item.soldOut ? 'opacity-65' : 'hover:border-stone-300'
                }`}
              >
                <div className="flex-1 min-w-0 flex flex-col justify-between space-y-2">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-stone-500">
                      <FoodTypeMark foodType={item.foodType} />
                      <span>{item.preparationTimeMinutes} min</span>
                      {item.allergens.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{item.allergens.join(', ')}</span>
                        </>
                      )}
                    </div>
                    <h2 className="mt-1.5 font-sans text-base font-semibold text-stone-900">
                      {item.name}
                    </h2>
                    <p className="mt-1 text-xs text-stone-600 line-clamp-2 leading-relaxed">
                      {item.description}
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <span className="font-mono-tabular text-sm font-semibold text-stone-900">
                      {formatPaiseToINR(item.pricePaise)}
                    </span>

                    {item.soldOut ? (
                      <span className="text-xs font-semibold text-red-700">Sold Out</span>
                    ) : isSessionLockedByBill ? (
                      <span className="text-xs text-stone-500">Bill Issued</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setActiveDish(item)}
                        className="min-h-[40px] rounded-lg border border-[#C2410C] bg-white px-4 py-1.5 text-xs font-semibold text-[#C2410C] hover:bg-[#C2410C] hover:text-white transition-colors whitespace-nowrap"
                      >
                        + Add
                      </button>
                    )}
                  </div>
                </div>

                {/* Dish Photo or Clean Typographic Visual */}
                <div className="h-28 w-28 shrink-0 overflow-hidden rounded-xl border border-stone-200 bg-stone-100">
                  {item.imageUrl ? (
                    <img
                      src={item.imageUrl}
                      alt={item.name}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center p-2 text-center bg-gradient-to-br from-[#FBF8F3] to-[#F1ECE4]">
                      <Utensils className="h-5 w-5 text-[#C2410C]/60 mb-1" aria-hidden="true" />
                      <span className="text-[10px] font-medium text-stone-500 leading-tight">
                        House Kitchen
                      </span>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* Compact Sticky Bottom Action Bar */}
      {resolved && (
        <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-[#E5E2DC] bg-white/95 backdrop-blur-md px-4 py-2.5 pb-safe">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 sm:gap-3">
            <button
              type="button"
              onClick={handleCallWaiter}
              className="min-h-[46px] rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-xs font-bold text-stone-900 hover:bg-stone-50 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 shadow-sm"
              aria-label="Call Waiter"
            >
              <Bell className="h-4 w-4 text-[#C2410C]" />
              <span>Call Waiter</span>
            </button>

            {cartStats.count > 0 ? (
              <div className="flex flex-1 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowCart(true)}
                  className="flex flex-1 min-h-[46px] items-center justify-between rounded-xl bg-[#C2410C] px-4 py-2.5 text-white hover:bg-[#9A3412] transition-colors shadow-md"
                >
                  <span className="flex items-center gap-2 text-xs sm:text-sm font-semibold">
                    <ShoppingBag className="h-4 w-4" />
                    {cartStats.count} {cartStats.count === 1 ? 'item' : 'items'} in cart
                  </span>
                  <span className="font-mono-tabular text-xs sm:text-sm font-bold">
                    Review · {formatPaiseToINR(cartStats.totalPaise)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowSession(true)}
                  className="min-h-[46px] rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-xs font-bold text-stone-900 hover:bg-stone-50 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 shadow-sm"
                  aria-label="Open My Bill"
                >
                  <Receipt className="h-4 w-4 text-[#C2410C]" />
                  <span>My Bill</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowSession(true)}
                className="flex flex-1 min-h-[48px] items-center justify-between rounded-xl bg-stone-900 px-4 py-2.5 text-white hover:bg-stone-800 transition-colors shadow-lg"
              >
                <div className="flex items-center gap-2.5 text-left">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#C2410C] text-white">
                    <Receipt className="h-4 w-4" />
                  </div>
                  <div>
                    <span className="block text-xs sm:text-sm font-bold leading-tight">
                      {sessionData?.issuedBill
                        ? `My Bill · Final Bill ${sessionData.issuedBill.billNumber}`
                        : orderCount > 0
                          ? `My Bill · ${orderCount} ${orderCount === 1 ? 'order' : 'orders'} placed`
                          : `My Bill · Table ${resolved.table.tableNumber}`}
                    </span>
                    <span className="block text-[11px] text-stone-400 leading-tight">
                      Table {resolved.table.tableNumber}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-lg bg-[#C2410C] px-3 py-1.5 text-xs font-bold text-white shadow-sm">
                    {sessionData?.issuedBill
                      ? 'View & Settle Bill →'
                      : sessionData?.activeBillRequest
                        ? 'Staff Coming with Bill →'
                        : orderCount > 0
                          ? 'Get My Bill →'
                          : 'View Bill & Orders →'}
                  </span>
                </div>
              </button>
            )}
          </div>
        </div>
      )}

      {activeDish && (
        <DishModal
          item={activeDish}
          onClose={() => setActiveDish(null)}
          onAddToCart={addToCart}
        />
      )}

      {showCart && (
        <CartCheckoutDrawer
          restaurantSlug={resolved.restaurant.slug}
          tableId={resolved.table.id}
          tableNumber={resolved.table.tableNumber}
          qrToken={qrToken}
          enforceGeofence={resolved.restaurant.settings.geofence.enforceGeofence}
          cart={cart}
          guestProfile={guestProfile}
          onChangeGuestProfile={setGuestProfile}
          locationState={locationState}
          onSetLocationState={setLocationState}
          onUpdateQty={updateCartQty}
          onRemoveItem={removeCartItem}
          onClearCart={() => setCart([])}
          onOrderCreated={async () => {
            setShowCart(false);
            notifyAutoSync('ORDER_CREATED');
            showToast('Order placed successfully! Added to your table bill.', 'success');
            setShowSession(true);
            await loadSession();
          }}
          onClose={() => setShowCart(false)}
        />
      )}

      {showSession && (
        <SessionBillDrawer
          data={sessionData}
          onRefresh={loadSession}
          onClose={() => setShowSession(false)}
        />
      )}
    </div>
  );
}
