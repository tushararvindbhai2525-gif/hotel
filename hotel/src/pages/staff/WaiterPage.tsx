import { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  KeyRound,
  RefreshCw,
  Utensils,
} from 'lucide-react';
import { apiFetch, useRealtimeStream, useStaffAuth } from '../../lib/api';
import { calculateBillTotals, formatPaiseToINRFixed } from '../../shared/billing';
import {
  BillRecord,
  OrderRecord,
  OrderStatus,
  PaymentRecord,
  Restaurant,
  StaffAssistanceRequest,
  StaffAssistanceStatus,
  StaffOverrideCode,
  StaffRole,
  TableRecord,
  TableSession,
  TableSessionStatus,
} from '../../shared/types';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useToast } from '../../components/ui/ToastProvider';
import { StaffShell } from './StaffShell';

interface TablesOverviewData {
  tables: TableRecord[];
  sessions: TableSession[];
  bills: BillRecord[];
  payments: PaymentRecord[];
  orders: OrderRecord[];
  restaurant: Restaurant;
  staffAssistanceRequests?: StaffAssistanceRequest[];
}

export function WaiterPage() {
  const { staff } = useStaffAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<'TABLES' | 'READY'>('TABLES');
  const [data, setData] = useState<TablesOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [reviewSessionId, setReviewSessionId] = useState<string | null>(null);
  const [discountRupees, setDiscountRupees] = useState('0');
  const [discountReason, setDiscountReason] = useState('');

  const [overrideResult, setOverrideResult] = useState<StaffOverrideCode | null>(null);

  const loadData = useCallback(async () => {
    try {
      const res = await apiFetch<TablesOverviewData>('/api/staff/tables-overview');
      setData(res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load waiter overview.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (staff) void loadData();
  }, [staff, loadData]);

  const handleRealtime = useCallback(
    (ev: { type: string }) => {
      void loadData();
      if (ev.type === 'PAYMENT_UPDATED') {
        showToast('Payment status updated.', 'info');
      }
    },
    [loadData, showToast],
  );

  const { connected } = useRealtimeStream({
    enabled: Boolean(staff),
    scope: 'staff',
    onEvent: handleRealtime,
  });

  const handleGenerateBill = async (sessionId: string) => {
    const discountPaise = Math.max(0, Math.round(Number(discountRupees || 0) * 100));
    setBusy(true);
    try {
      const res = await apiFetch<{ bill: BillRecord }>(
        `/api/staff/sessions/${sessionId}/generate-bill`,
        {
          method: 'POST',
          body: JSON.stringify({
            discountPaise,
            discountReason: discountReason.trim() || undefined,
          }),
        },
      );
      setReviewSessionId(null);
      setDiscountRupees('0');
      setDiscountReason('');
      await loadData();
      showToast(
        `Final bill ${res.bill.billNumber} generated! Settle it in Orders & Bills.`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to generate bill.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCloseSession = async (sessionId: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/staff/sessions/${sessionId}/close`, { method: 'POST' });
      await loadData();
      showToast('Table session closed, orders cleared, and table marked available.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not close session.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateOverrideCode = async (tableId: string) => {
    setBusy(true);
    try {
      const res = await apiFetch<{ overrideCode: StaffOverrideCode }>(
        `/api/staff/tables/${tableId}/location-override`,
        { method: 'POST' },
      );
      setOverrideResult(res.overrideCode);
      showToast(`1-time code generated for ${res.overrideCode.tableNumberSnapshot}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not issue code.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleMarkServed = async (orderId: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/staff/orders/${orderId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: OrderStatus.SERVED }),
      });
      await loadData();
      showToast('Marked order as Served.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not mark served.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const reviewSession = data?.sessions.find((s) => s.id === reviewSessionId) || null;
  const reviewOrders = reviewSession
    ? data?.orders.filter((o) => o.tableSessionId === reviewSession.id) ?? []
    : [];
  const reviewCalc =
    reviewSession && data?.restaurant
      ? calculateBillTotals({
          orders: reviewOrders,
          taxRules: data.restaurant.settings.taxRules,
          serviceCharge: data.restaurant.settings.serviceCharge,
          discountPaise: Math.max(0, Math.round(Number(discountRupees || 0) * 100)),
        })
      : null;

  const readyToServeOrders = data?.orders.filter((o) => o.status === OrderStatus.READY) ?? [];
  const activeWaiterCalls = (data?.staffAssistanceRequests ?? []).filter(
    (ar) => ar.status !== StaffAssistanceStatus.RESOLVED,
  );

  const handleAcknowledgeCall = async (callId: string) => {
    try {
      await apiFetch(`/api/staff/waiter-calls/${callId}/acknowledge`, { method: 'POST' });
      showToast('Assistance acknowledged. Please visit table.', 'success');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to acknowledge.', 'error');
    }
  };

  const handleResolveCall = async (callId: string) => {
    try {
      await apiFetch(`/api/staff/waiter-calls/${callId}/resolve`, { method: 'POST' });
      showToast('Call marked resolved.', 'success');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to resolve.', 'error');
    }
  };

  return (
    <StaffShell
      title="Waiter & Tables"
      allowedRoles={[StaffRole.WAITER, StaffRole.CASHIER, StaffRole.MANAGER, StaffRole.OWNER]}
      realtimeConnected={connected}
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold text-stone-900">
              Waiter &amp; Tables Desk
            </h1>
            <p className="text-xs text-stone-600">
              Serve ready dishes, monitor table occupancy, issue 1-time GPS override codes, and close settled tables.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>

        {/* Customer Waiter Calls Alert Banner */}
        {activeWaiterCalls.length > 0 && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bell className="h-5 w-5 text-amber-600 animate-bounce" />
                <h2 className="text-sm font-bold text-amber-900">
                  Customer Waiter Calls ({activeWaiterCalls.length})
                </h2>
              </div>
              <span className="text-xs text-amber-700">Immediate table assistance needed</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {activeWaiterCalls.map((call) => (
                <div key={call.id} className="rounded-xl border border-amber-200 bg-white p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-stone-900">Table {call.tableNumberSnapshot}</span>
                    <span className="text-[10px] rounded-md bg-amber-100 text-amber-800 font-semibold px-2 py-0.5">
                      {call.status}
                    </span>
                  </div>
                  <p className="text-xs text-stone-700">
                    <span className="font-semibold">Customer:</span> {call.customerNameSnapshot || 'Guest'}
                    {call.customerPhoneSnapshot ? ` (${call.customerPhoneSnapshot})` : ''}
                  </p>
                  <p className="text-[11px] text-stone-500">
                    {new Date(call.requestedAt).toLocaleTimeString('en-IN', {
                      timeZone: 'Asia/Kolkata',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                    {call.assignedWaiterName ? ` · Attending: ${call.assignedWaiterName}` : ''}
                  </p>
                  <div className="flex items-center gap-2 pt-1 border-t border-stone-100">
                    {call.status === StaffAssistanceStatus.PENDING && (
                      <button
                        type="button"
                        onClick={() => void handleAcknowledgeCall(call.id)}
                        className="flex-1 rounded-lg bg-amber-600 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 transition-colors"
                      >
                        Attend
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleResolveCall(call.id)}
                      className="flex-1 rounded-lg bg-stone-900 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 transition-colors"
                    >
                      Resolve
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* One-Time GPS Override Code Banner */}
        {overrideResult && (
          <div className="rounded-xl border border-stone-300 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <KeyRound className="h-5 w-5 text-[#C2410C]" />
              <div>
                <p className="text-xs font-medium text-stone-600">
                  1-Time GPS Override Code for {overrideResult.tableNumberSnapshot} (expires in 5 min)
                </p>
                <p className="font-mono-tabular text-xl font-bold tracking-widest text-stone-900">
                  {overrideResult.code}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOverrideResult(null)}
              className="text-xs font-medium text-stone-500 underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Touch-Friendly Segmented Navigation */}
        <div className="flex items-center gap-1.5 overflow-x-auto rounded-xl border border-[#E5E2DC] bg-white p-1.5">
          <button
            type="button"
            onClick={() => setTab('TABLES')}
            className={`min-h-[42px] rounded-lg px-4 text-xs font-semibold whitespace-nowrap transition-colors ${
              tab === 'TABLES' ? 'bg-[#C2410C] text-white' : 'text-stone-700 hover:bg-stone-100'
            }`}
          >
            Tables ({data?.tables.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setTab('READY')}
            className={`min-h-[42px] rounded-lg px-4 text-xs font-semibold whitespace-nowrap transition-colors ${
              tab === 'READY' ? 'bg-[#C2410C] text-white' : 'text-stone-700 hover:bg-stone-100'
            }`}
          >
            Ready to Serve ({readyToServeOrders.length})
          </button>
        </div>

        {loading || !data ? (
          <div className="h-56 animate-pulse rounded-xl bg-white border border-[#E5E2DC]" />
        ) : tab === 'TABLES' ? (
          data.tables.length === 0 ? (
            <div className="rounded-2xl border border-[#E5E2DC] bg-white p-10 text-center text-sm text-stone-500">
              No dining tables configured yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {data.tables.map((table) => {
                const session = data.sessions.find((s) => s.tableId === table.id);
                const tableOrders = session
                  ? data.orders.filter(
                      (o) =>
                        o.tableSessionId === session.id &&
                        o.status !== OrderStatus.CANCELLED &&
                        o.status !== OrderStatus.VOIDED,
                    )
                  : [];
                const estTotal = tableOrders.reduce((a, o) => a + o.subtotalPaise, 0);

                return (
                  <div
                    key={table.id}
                    className="rounded-2xl border border-[#E5E2DC] bg-white p-5 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-mono-tabular text-base font-bold text-stone-900">
                          {table.tableNumber}
                        </p>
                        <p className="text-xs text-stone-500">
                          {table.displayName} · {table.section}
                        </p>
                      </div>
                      {session ? (
                        <StatusBadge status={session.status} />
                      ) : (
                        <span className="text-xs font-medium text-emerald-700">Available</span>
                      )}
                    </div>

                    {session ? (
                      <div className="text-xs text-stone-600 space-y-1 border-t border-stone-100 pt-2">
                        <p>
                          {tableOrders.length} orders · Items Subtotal{' '}
                          <span className="font-mono-tabular font-semibold text-stone-900">
                            {formatPaiseToINRFixed(estTotal)}
                          </span>
                        </p>
                        <div className="flex flex-wrap gap-2 pt-2">
                          {!session.currentBillId && tableOrders.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setReviewSessionId(session.id)}
                              className="flex-1 min-h-[40px] rounded-lg bg-[#C2410C] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#9A3412]"
                            >
                              Prepare Final Bill
                            </button>
                          )}
                          {session.status === TableSessionStatus.PAID_AWAITING_CLOSE && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleCloseSession(session.id)}
                              className="flex-1 min-h-[40px] rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white"
                            >
                              Close Table
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-stone-500 border-t border-stone-100 pt-2">
                        No active diners seated.
                      </p>
                    )}

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleGenerateOverrideCode(table.id)}
                      className="w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-stone-200 bg-stone-50 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      Issue 1-Time GPS Override Code
                    </button>
                  </div>
                );
              })}
            </div>
          )
        ) : readyToServeOrders.length === 0 ? (
          <div className="rounded-2xl border border-[#E5E2DC] bg-white p-10 text-center text-sm text-stone-500">
            No dishes currently waiting at the kitchen pass.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {readyToServeOrders.map((order) => (
              <div
                key={order.id}
                className="rounded-2xl border border-[#E5E2DC] bg-white p-5 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-mono-tabular text-base font-bold text-stone-900">
                      Table {order.tableNumberSnapshot} · {order.orderNumber}
                    </p>
                    <p className="text-xs text-stone-500">{order.customerNameSnapshot}</p>
                  </div>
                  <StatusBadge status={order.status} />
                </div>
                <ul className="text-xs text-stone-700 space-y-1 border-t border-stone-100 pt-2">
                  {order.items.map((li) => (
                    <li key={li.id}>
                      {li.quantity} × {li.nameSnapshot}
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleMarkServed(order.id)}
                  className="w-full min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800"
                >
                  <Utensils className="h-3.5 w-3.5" />
                  Confirm Served to Table
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Review Orders & Generate Final Bill Modal */}
      {reviewSession && reviewCalc && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Generate final bill for ${reviewSession.tableNumberSnapshot}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
        >
          <div className="w-full max-w-lg rounded-2xl border border-stone-200 bg-white p-6 space-y-4 shadow-2xl">
            <h2 className="font-display text-xl font-semibold text-stone-900">
              Generate Final Bill · Table {reviewSession.tableNumberSnapshot}
            </h2>
            <div className="max-h-56 overflow-y-auto divide-y divide-stone-100 border-y border-stone-200 py-2 text-xs">
              {reviewCalc.lineItems.map((line, i) => (
                <div key={`${line.orderId}-${i}`} className="flex justify-between py-1.5">
                  <span className="text-stone-800">
                    {line.quantity} × {line.name}{' '}
                    <span className="text-stone-400">({line.orderNumber})</span>
                  </span>
                  <span className="font-mono-tabular font-medium">
                    {formatPaiseToINRFixed(line.lineTotalPaise)}
                  </span>
                </div>
              ))}
            </div>

            {staff?.permissions.canApplyDiscount && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="disc-amt" className="block text-xs font-medium text-stone-700 mb-1">
                    Discount (₹)
                  </label>
                  <input
                    id="disc-amt"
                    type="number"
                    min="0"
                    step="1"
                    value={discountRupees}
                    onChange={(e) => setDiscountRupees(e.target.value)}
                    className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label htmlFor="disc-reason" className="block text-xs font-medium text-stone-700 mb-1">
                    Discount Reason
                  </label>
                  <input
                    id="disc-reason"
                    type="text"
                    value={discountReason}
                    onChange={(e) => setDiscountReason(e.target.value)}
                    placeholder="e.g. Hospitality comp"
                    className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
            )}

            <div className="rounded-xl bg-stone-50 p-3 space-y-1 text-xs">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="font-mono-tabular">{formatPaiseToINRFixed(reviewCalc.subtotalPaise)}</span>
              </div>
              {reviewCalc.discountPaise > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Discount</span>
                  <span className="font-mono-tabular">-{formatPaiseToINRFixed(reviewCalc.discountPaise)}</span>
                </div>
              )}
              {reviewCalc.serviceChargePaise > 0 && (
                <div className="flex justify-between">
                  <span>Service Charge</span>
                  <span className="font-mono-tabular">{formatPaiseToINRFixed(reviewCalc.serviceChargePaise)}</span>
                </div>
              )}
              {reviewCalc.taxLines.map((t) => (
                <div key={t.taxRuleId} className="flex justify-between">
                  <span>
                    {t.name} ({(t.rateBasisPoints / 100).toFixed(2)}%)
                  </span>
                  <span className="font-mono-tabular">{formatPaiseToINRFixed(t.taxAmountPaise)}</span>
                </div>
              ))}
              <div className="flex justify-between border-t border-stone-200 pt-2 text-sm font-bold text-stone-900">
                <span>Grand Total</span>
                <span className="font-mono-tabular">{formatPaiseToINRFixed(reviewCalc.grandTotalPaise)}</span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleGenerateBill(reviewSession.id)}
                className="flex-1 min-h-[44px] rounded-xl bg-[#C2410C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#9A3412]"
              >
                {busy ? 'Issuing Bill...' : 'Issue Immutable Final Bill'}
              </button>
              <button
                type="button"
                onClick={() => setReviewSessionId(null)}
                className="min-h-[44px] rounded-xl border border-stone-300 px-4 py-2 text-xs font-semibold text-stone-700"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </StaffShell>
  );
}
