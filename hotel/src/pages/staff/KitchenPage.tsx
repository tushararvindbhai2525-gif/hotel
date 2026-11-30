import { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff, ChefHat, RefreshCw, Volume2 } from 'lucide-react';
import { apiFetch, useRealtimeStream, useStaffAuth } from '../../lib/api';
import { OrderRecord, OrderStatus, StaffRole } from '../../shared/types';
import { FoodTypeMark } from '../../components/ui/FoodTypeMark';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useToast } from '../../components/ui/ToastProvider';
import { StaffShell } from './StaffShell';

function playKitchenChime(): boolean {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.15);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

export function KitchenPage() {
  const { staff } = useStaffAuth();
  const { showToast } = useToast();
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [soundBlockedBanner, setSoundBlockedBanner] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());

  const loadOrders = useCallback(async () => {
    try {
      const data = await apiFetch<{ orders: OrderRecord[] }>('/api/staff/orders');
      setOrders(data.orders);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to fetch orders.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (!staff) return;
    void loadOrders();
    const timer = setInterval(() => setNowTick(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [staff, loadOrders]);

  const handleRealtime = useCallback(
    (ev: { type: string }) => {
      void loadOrders();
      if (ev.type === 'ORDER_CREATED') {
        showToast('New kitchen order ticket arrived!', 'info');
        if (soundEnabled) {
          const ok = playKitchenChime();
          if (!ok) setSoundBlockedBanner(true);
        }
      }
    },
    [loadOrders, soundEnabled, showToast],
  );

  const { connected } = useRealtimeStream({
    enabled: Boolean(staff),
    scope: 'staff',
    onEvent: handleRealtime,
  });

  const handleTransition = async (orderId: string, nextStatus: OrderStatus) => {
    setBusyId(orderId);
    try {
      await apiFetch(`/api/staff/orders/${orderId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadOrders();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Status update failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    setSoundBlockedBanner(false);
    if (next) {
      const ok = playKitchenChime();
      if (!ok) setSoundBlockedBanner(true);
    }
  };

  const newOrders = orders.filter((o) => o.status === OrderStatus.NEW);
  const preparingOrders = orders.filter(
    (o) => o.status === OrderStatus.ACCEPTED || o.status === OrderStatus.PREPARING,
  );
  const readyOrders = orders.filter((o) => o.status === OrderStatus.READY);

  const formatElapsed = (iso: string) => {
    const mins = Math.max(0, Math.floor((nowTick - new Date(iso).getTime()) / 60_000));
    return `${mins}m`;
  };

  const renderColumn = (
    heading: string,
    list: OrderRecord[],
    emptyText: string,
    actionsFor: (o: OrderRecord) => React.ReactNode,
  ) => (
    <section className="space-y-3">
      <div className="flex items-center justify-between border-b border-stone-200 pb-2">
        <h2 className="font-sans text-sm font-bold tracking-tight text-stone-900">{heading}</h2>
        <span className="font-mono-tabular text-xs font-semibold text-stone-600">{list.length}</span>
      </div>
      {list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-stone-300 bg-white/60 p-6 text-center text-xs text-stone-500">
          {emptyText}
        </div>
      ) : (
        <div className="space-y-3">
          {list.map((order) => (
            <article
              key={order.id}
              className="rounded-xl border border-[#E5E2DC] bg-white p-4 space-y-3 shadow-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="font-mono-tabular text-base font-bold text-stone-900">
                    Table {order.tableNumberSnapshot}
                  </span>
                  <span className="mx-1.5 text-stone-300">·</span>
                  <span className="font-mono-tabular text-xs font-medium text-stone-600">
                    {order.orderNumber}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono-tabular text-xs font-semibold text-stone-600">
                    {formatElapsed(order.createdAt)}
                  </span>
                  <StatusBadge status={order.status} />
                </div>
              </div>

              <ul className="divide-y divide-stone-100 border-t border-stone-100 pt-2 space-y-1.5">
                {order.items.map((item) => (
                  <li key={item.id} className="pt-1.5 first:pt-0 text-sm">
                    <div className="flex items-start gap-2">
                      <span className="font-mono-tabular font-bold text-[#C2410C] w-6 shrink-0">
                        {item.quantity}×
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <FoodTypeMark foodType={item.foodTypeSnapshot} />
                          <span className="font-semibold text-stone-900">{item.nameSnapshot}</span>
                        </div>
                        {(item.variantNameSnapshot || item.addons.length > 0) && (
                          <p className="mt-0.5 text-xs text-stone-600">
                            {[item.variantNameSnapshot, ...item.addons.map((a) => `+ ${a.name}`)]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                        {item.specialInstructions && (
                          <p className="mt-1 rounded bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900">
                            Note: {item.specialInstructions}
                          </p>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>

              {order.specialInstructions && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
                  Order Note: {order.specialInstructions}
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-1">{actionsFor(order)}</div>
            </article>
          ))}
        </div>
      )}
    </section>
  );

  return (
    <StaffShell
      title="Kitchen Display"
      allowedRoles={[StaffRole.KITCHEN, StaffRole.WAITER, StaffRole.MANAGER, StaffRole.OWNER]}
      realtimeConnected={connected}
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <ChefHat className="h-6 w-6 text-[#C2410C]" />
            <div>
              <h1 className="font-display text-2xl font-semibold text-stone-900">
                Kitchen Display System
              </h1>
              <p className="text-xs text-stone-600">
                Live preparation board · Customer phone &amp; billing data hidden by role policy
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleSound}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                soundEnabled
                  ? 'border-[#C2410C] bg-orange-50 text-[#9A3412]'
                  : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-50'
              }`}
            >
              {soundEnabled ? <Volume2 className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
              {soundEnabled ? 'Chime On' : 'Chime Off'}
            </button>
            <button
              type="button"
              onClick={() => void loadOrders()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>

        {soundBlockedBanner && (
          <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <Bell className="h-4 w-4 shrink-0" />
            <span>
              Browser autoplay blocked audio alerts. In-app visual notifications remain active.
            </span>
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-64 animate-pulse rounded-xl bg-white border border-[#E5E2DC]" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
            {renderColumn('New Tickets', newOrders, 'No new incoming orders.', (order) => (
              <>
                <button
                  type="button"
                  disabled={busyId === order.id}
                  onClick={() => void handleTransition(order.id, OrderStatus.ACCEPTED)}
                  className="flex-1 min-h-[42px] rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-100"
                >
                  Accept
                </button>
                <button
                  type="button"
                  disabled={busyId === order.id}
                  onClick={() => void handleTransition(order.id, OrderStatus.PREPARING)}
                  className="flex-1 min-h-[42px] rounded-lg bg-[#C2410C] px-3 py-2 text-xs font-semibold text-white hover:bg-[#9A3412]"
                >
                  Start Preparing
                </button>
              </>
            ))}

            {renderColumn('Accepted & Preparing', preparingOrders, 'No dishes currently cooking.', (order) => (
              <>
                {order.status === OrderStatus.ACCEPTED && (
                  <button
                    type="button"
                    disabled={busyId === order.id}
                    onClick={() => void handleTransition(order.id, OrderStatus.PREPARING)}
                    className="flex-1 min-h-[42px] rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-100"
                  >
                    Start Preparing
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyId === order.id}
                  onClick={() => void handleTransition(order.id, OrderStatus.READY)}
                  className="flex-1 min-h-[42px] rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  Mark Ready for Pickup
                </button>
              </>
            ))}

            {renderColumn('Ready for Service', readyOrders, 'No orders awaiting pickup.', (order) =>
              staff && staff.role !== StaffRole.KITCHEN ? (
                <button
                  type="button"
                  disabled={busyId === order.id}
                  onClick={() => void handleTransition(order.id, OrderStatus.SERVED)}
                  className="w-full min-h-[42px] rounded-lg bg-stone-900 px-3 py-2 text-xs font-semibold text-white hover:bg-stone-800"
                >
                  Mark Served to Table
                </button>
              ) : (
                <p className="text-xs text-emerald-700 font-medium">
                  Ready at pass · Waiter notified
                </p>
              ),
            )}
          </div>
        )}
      </div>
    </StaffShell>
  );
}
