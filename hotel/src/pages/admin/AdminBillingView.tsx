import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  CreditCard,
  Eye,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
  XCircle,
  Bell,
} from 'lucide-react';
import { apiFetch, useRealtimeStream, useStaffAuth } from '../../lib/api';
import { calculateBillTotals, formatPaiseToINRFixed } from '../../shared/billing';
import {
  BillRecord,
  BillRequest,
  BillRequestStatus,
  BillStatus,
  CustomerRecord,
  OrderRecord,
  OrderStatus,
  PaymentMethod,
  PaymentRecord,
  PaymentStatus,
  Restaurant,
  StaffRole,
  TableSession,
  TableSessionStatus,
  StaffAssistanceRequest,
  StaffAssistanceStatus,
} from '../../shared/types';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { BillPrintModal } from '../../components/BillPrintModal';
import { useToast } from '../../components/ui/ToastProvider';
import { AdminLayout } from './AdminLayout';

type BillingTab = 'ORDERS' | 'ACTIVE_BILLS' | 'BILLS' | 'PAYMENTS' | 'CUSTOMERS';

interface OverviewPayload {
  sessions: TableSession[];
  billRequests: BillRequest[];
  staffAssistanceRequests: StaffAssistanceRequest[];
  bills: BillRecord[];
  payments: PaymentRecord[];
  orders: OrderRecord[];
  restaurant?: Restaurant;
}

export function AdminBillingView({ initialTab }: { initialTab: BillingTab }) {
  const { staff } = useStaffAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<BillingTab>(initialTab);
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [customerQuery, setCustomerQuery] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [printBill, setPrintBill] = useState<BillRecord | null>(null);
  const [cancelOrderTarget, setCancelOrderTarget] = useState<OrderRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const [cashModalBill, setCashModalBill] = useState<BillRecord | null>(null);
  const [cashRupeesInput, setCashRupeesInput] = useState('');

  const [directPayModalBill, setDirectPayModalBill] = useState<BillRecord | null>(null);
  const [directPayMethod, setDirectPayMethod] = useState<PaymentMethod.UPI_QR | PaymentMethod.OTHER_ONLINE>(
    PaymentMethod.UPI_QR,
  );
  const [directPayRef, setDirectPayRef] = useState('');

  const [voidBillTarget, setVoidBillTarget] = useState<BillRecord | null>(null);
  const [voidReason, setVoidReason] = useState('');

  const [refundPaymentTarget, setRefundPaymentTarget] = useState<PaymentRecord | null>(null);
  const [refundRupees, setRefundRupees] = useState('');
  const [refundReason, setRefundReason] = useState('');

  const [clearingOrders, setClearingOrders] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);

  const [deletingBillId, setDeletingBillId] = useState<string | null>(null);
  const [clearingBills, setClearingBills] = useState(false);
  const [showClearBillsConfirm, setShowClearBillsConfirm] = useState(false);

  const [reviewSessionId, setReviewSessionId] = useState<string | null>(null);
  const [discountRupees, setDiscountRupees] = useState('0');
  const [discountReason, setDiscountReason] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerRecord | null>(null);

  const handleDeleteAllOrders = async () => {
    setClearingOrders(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/staff/orders/clear-all', {
        method: 'POST',
      });
      showToast(res.message || 'All orders deleted.', 'success');
      setShowClearConfirm(false);
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to delete orders.', 'error');
    } finally {
      setClearingOrders(false);
    }
  };

  const handleDeleteSingleBill = async (bill: BillRecord) => {
    setDeletingBillId(bill.id);
    try {
      await apiFetch(`/api/admin/bills/${bill.id}`, { method: 'DELETE' });
      showToast(
        `Bill ${bill.billNumber} removed from Bills & Invoices. Customer details remain saved.`,
        'success',
      );
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to delete bill.', 'error');
    } finally {
      setDeletingBillId(null);
    }
  };

  const handleDeleteAllBills = async () => {
    setClearingBills(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/admin/bills/clear-all', {
        method: 'POST',
      });
      showToast(res.message || 'All bills deleted while preserving customer records.', 'success');
      setShowClearBillsConfirm(false);
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to delete bills.', 'error');
    } finally {
      setClearingBills(false);
    }
  };

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadData = useCallback(async () => {
    try {
      const [overviewRes, custRes] = await Promise.all([
        apiFetch<OverviewPayload>('/api/staff/tables-overview'),
        apiFetch<{ customers: CustomerRecord[] }>(
          `/api/admin/customers?q=${encodeURIComponent(customerQuery.trim())}`,
        ),
      ]);
      setData(overviewRes);
      setCustomers(custRes.customers);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load operations data.', 'error');
    } finally {
      setLoading(false);
    }
  }, [customerQuery, showToast]);

  useEffect(() => {
    if (staff) void loadData();
  }, [staff, loadData]);

  const handleRealtime = useCallback(() => {
    void loadData();
  }, [loadData]);

  const { connected } = useRealtimeStream({
    enabled: Boolean(staff),
    scope: 'staff',
    onEvent: handleRealtime,
  });

  const handleCancelOrVoidOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelOrderTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/api/staff/orders/${cancelOrderTarget.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status:
            cancelOrderTarget.status === OrderStatus.NEW
              ? OrderStatus.CANCELLED
              : OrderStatus.VOIDED,
          reason: cancelReason.trim(),
        }),
      });
      showToast(`Order ${cancelOrderTarget.orderNumber} updated.`, 'success');
      setCancelOrderTarget(null);
      setCancelReason('');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to cancel/void order.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePaymentQr = async (billId: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/staff/bills/${billId}/create-payment-qr`, { method: 'POST' });
      await loadData();
      showToast('Direct UPI QR ready to show at the table.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not prepare UPI QR.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordCashSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cashModalBill) return;
    const amountPaise = Math.round(Number(cashRupeesInput) * 100);
    setBusy(true);
    try {
      await apiFetch(`/api/staff/bills/${cashModalBill.id}/record-cash`, {
        method: 'POST',
        body: JSON.stringify({ amountPaise }),
      });
      showToast(`Cash confirmed for ${cashModalBill.billNumber}.`, 'success');
      setCashModalBill(null);
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to record cash.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordDirectPaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!directPayModalBill) return;
    setBusy(true);
    try {
      await apiFetch(`/api/staff/bills/${directPayModalBill.id}/record-payment`, {
        method: 'POST',
        body: JSON.stringify({
          method: directPayMethod,
          amountPaise: directPayModalBill.grandTotalPaise,
          referenceNote: directPayRef.trim() || undefined,
        }),
      });
      showToast(
        `${directPayMethod === PaymentMethod.UPI_QR ? 'Direct UPI' : 'Card / POS'} confirmed for ${directPayModalBill.billNumber}.`,
        'success',
      );
      setDirectPayModalBill(null);
      setDirectPayRef('');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to confirm payment.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleVoidBill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidBillTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/api/staff/bills/${voidBillTarget.id}/void`, {
        method: 'POST',
        body: JSON.stringify({ reason: voidReason.trim(), reopenSession: true }),
      });
      showToast(`Bill ${voidBillTarget.billNumber} voided and session reopened.`, 'info');
      setVoidBillTarget(null);
      setVoidReason('');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to void bill.', 'error');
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

  const handleRecordCashQuick = async (bill: BillRecord) => {
    setBusy(true);
    try {
      await apiFetch(`/api/staff/bills/${bill.id}/record-cash`, {
        method: 'POST',
        body: JSON.stringify({ amountPaise: bill.grandTotalPaise }),
      });
      showToast(`Cash confirmed for ${bill.billNumber}.`, 'success');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to record cash.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordDirectUpiQuick = async (bill: BillRecord) => {
    setBusy(true);
    try {
      await apiFetch(`/api/staff/bills/${bill.id}/record-payment`, {
        method: 'POST',
        body: JSON.stringify({
          method: PaymentMethod.UPI_QR,
          amountPaise: bill.grandTotalPaise,
        }),
      });
      showToast(`Direct UPI/Card confirmed for ${bill.billNumber}.`, 'success');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to confirm settlement.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundPaymentTarget) return;
    const amountPaise = Math.round(Number(refundRupees) * 100);
    if (!Number.isFinite(amountPaise) || amountPaise <= 0) {
      showToast('Enter a valid refund amount in INR.', 'error');
      return;
    }
    setBusy(true);
    try {
      await apiFetch(`/api/staff/payments/${refundPaymentTarget.id}/refund`, {
        method: 'POST',
        body: JSON.stringify({ amountPaise, reason: refundReason.trim() }),
      });
      showToast('Refund recorded and audited.', 'success');
      setRefundPaymentTarget(null);
      setRefundRupees('');
      setRefundReason('');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to process refund.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptBillRequest = async (requestId: string, sessionId: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/staff/bill-requests/${requestId}/accept`, { method: 'POST' });
      await loadData();
      setReviewSessionId(sessionId);
      showToast('Bill request accepted.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to accept bill request.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateBillFromReview = async (sessionId: string) => {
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
      showToast(`Final bill ${res.bill.billNumber} generated and ready for settlement.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to generate final bill.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const filteredOrders = (data?.orders ?? [])
    .filter((o) => orderStatusFilter === 'ALL' || o.status === orderStatusFilter)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const bills = data?.bills ?? [];
  const activeBillRequests = (data?.billRequests ?? []).filter(
    (r) => r.status !== BillRequestStatus.BILL_ISSUED,
  );
  const issuedOrPaidOpenBills = bills.filter((b) =>
    Boolean(data?.sessions.find((s) => s.id === b.tableSessionId)),
  );
  const payments = [...(data?.payments ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const reviewSession = data?.sessions.find((s) => s.id === reviewSessionId) || null;
  const reviewOrders = reviewSession
    ? (data?.orders ?? []).filter((o) => o.tableSessionId === reviewSession.id)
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

  const activeWaiterCalls = (data?.staffAssistanceRequests ?? []).filter(
    (ar) => ar.status !== StaffAssistanceStatus.RESOLVED,
  );

  const handleAcknowledgeWaiterCall = async (callId: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/staff/waiter-calls/${callId}/acknowledge`, { method: 'POST' });
      showToast('Waiter call acknowledged.', 'success');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to acknowledge waiter call.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleResolveWaiterCall = async (callId: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/staff/waiter-calls/${callId}/resolve`, { method: 'POST' });
      showToast('Waiter call resolved and dismissed.', 'success');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to resolve waiter call.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const titleMap: Record<BillingTab, string> = {
    ORDERS: 'Orders & Bills',
    ACTIVE_BILLS: 'Active Bills & Settlement',
    BILLS: 'Bills & Invoices',
    PAYMENTS: 'Payments & Reconciliation',
    CUSTOMERS: 'Customers Directory',
  };

  const renderActiveBillsSettlementSection = () => (
    <section
      aria-label="Active Bills & Settlement"
      className="rounded-xl border border-[#E5E2DC] bg-white overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 px-5 py-3.5">
        <div>
          <h2 className="text-sm font-semibold text-stone-900">
            Active Bills &amp; Settlement ({issuedOrPaidOpenBills.length})
          </h2>
          <p className="text-xs text-stone-500">
            Accept incoming guest bill requests, issue final bills, collect cash/UPI/Card settlement, and close table sessions.
          </p>
        </div>
      </div>

      {/* Customer Waiter Calls / Assistance Requests */}
      <div className="border-b border-stone-200 bg-amber-50/60 px-5 py-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-amber-600 animate-bounce" />
            <h3 className="text-xs font-semibold uppercase tracking-wide text-amber-900">
              Waiter Calls ({activeWaiterCalls.length})
            </h3>
          </div>
          <span className="text-[11px] text-amber-700">
            Customers requesting immediate waiter assistance appear here live
          </span>
        </div>

        {activeWaiterCalls.length === 0 ? (
          <div className="rounded-xl border border-dashed border-amber-200 bg-white px-4 py-3 text-center text-xs text-stone-500">
            No active waiter calls right now.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {activeWaiterCalls.map((call) => (
              <div
                key={call.id}
                className="rounded-xl border border-amber-300 bg-white p-4 space-y-3 shadow-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono-tabular text-sm font-bold text-stone-900 flex items-center gap-2">
                      <span>Table {call.tableNumberSnapshot}</span>
                      <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                        {call.status}
                      </span>
                    </p>
                    <p className="text-xs text-stone-700 mt-1">
                      <span className="font-semibold">Customer:</span> {call.customerNameSnapshot || 'Guest'}
                      {call.customerPhoneSnapshot ? ` (${call.customerPhoneSnapshot})` : ''}
                    </p>
                    <p className="text-[11px] text-stone-500 mt-0.5">
                      Requested at {new Date(call.requestedAt).toLocaleTimeString('en-IN', {
                        timeZone: 'Asia/Kolkata',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                      {call.assignedWaiterName ? ` · Assigned to ${call.assignedWaiterName}` : ''}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-stone-100">
                  {call.status === StaffAssistanceStatus.PENDING && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleAcknowledgeWaiterCall(call.id)}
                      className="flex-1 min-h-[36px] rounded-xl bg-amber-600 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-700 transition-colors"
                    >
                      Acknowledge &amp; Attend
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleResolveWaiterCall(call.id)}
                    className="flex-1 min-h-[36px] rounded-xl bg-stone-900 px-3 py-1 text-xs font-semibold text-white hover:bg-stone-800 transition-colors"
                  >
                    Resolve &amp; Dismiss
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Incoming Bill Requests inside Active Bills & Settlement */}
      <div className="border-b border-stone-200 bg-[#F8F7F4]/70 px-5 py-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Receipt className="h-4 w-4 text-[#C2410C]" />
            <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-800">
              Bill Requests ({activeBillRequests.length})
            </h3>
          </div>
          <span className="text-[11px] text-stone-500">
            Guests requesting their final table bill appear here live
          </span>
        </div>

        {activeBillRequests.length === 0 ? (
          <div className="rounded-xl border border-dashed border-stone-300 bg-white px-4 py-4 text-center text-xs text-stone-500">
            No active guest bill requests right now.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {activeBillRequests.map((req) => (
              <div
                key={req.id}
                className="rounded-xl border border-[#E5E2DC] bg-white p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono-tabular text-sm font-bold text-stone-900">
                      Table {req.tableNumberSnapshot}
                    </p>
                    <p className="text-[11px] text-stone-500">
                      {req.customerNameSnapshot || 'Guest'} · {req.orderCountSnapshot} orders · Requested{' '}
                      {new Date(req.requestedAt).toLocaleTimeString('en-IN', {
                        timeZone: 'Asia/Kolkata',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </p>
                  </div>
                  <StatusBadge status={req.status} />
                </div>

                <div className="flex items-center justify-between border-t border-stone-100 pt-2.5 text-xs">
                  <span className="text-stone-600">Estimated Total</span>
                  <span className="font-mono-tabular font-bold text-stone-900">
                    {formatPaiseToINRFixed(req.estimatedTotalPaise)}
                  </span>
                </div>

                <div className="flex flex-wrap gap-2">
                  {req.status === BillRequestStatus.REQUESTED ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleAcceptBillRequest(req.id, req.tableSessionId)}
                      className="flex-1 min-h-[38px] rounded-xl bg-[#C2410C] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#9A3412]"
                    >
                      Accept &amp; Review Orders
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setReviewSessionId(req.tableSessionId)}
                      className="flex-1 min-h-[38px] rounded-xl bg-stone-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-stone-800"
                    >
                      Review &amp; Generate Final Bill
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {issuedOrPaidOpenBills.length === 0 ? (
        <div className="p-8 text-center text-xs text-stone-500">
          No active issued bills awaiting settlement or table closure.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4">
          {issuedOrPaidOpenBills.map((bill) => {
            const session = data?.sessions.find((s) => s.id === bill.tableSessionId);
            const billPayments = data?.payments.filter((p) => p.billId === bill.id) ?? [];
            const pendingQr = billPayments.find(
              (p) => p.method === PaymentMethod.UPI_QR && p.status === PaymentStatus.PENDING,
            );
            return (
              <div
                key={bill.id}
                className="rounded-2xl border border-[#E5E2DC] bg-[#F8F7F4] p-5 space-y-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono-tabular text-base font-bold text-stone-900">
                      {bill.billNumber} · Table {bill.tableNumberSnapshot}
                    </p>
                    <p className="text-xs text-stone-500">
                      {bill.customerNameSnapshot || 'Guest'} · {bill.lineItems.length} line items
                    </p>
                  </div>
                  <StatusBadge status={bill.status} />
                </div>

                <div className="flex items-center justify-between border-y border-stone-200 py-3">
                  <span className="text-xs text-stone-600">Grand Total</span>
                  <span className="font-mono-tabular text-xl font-bold text-stone-900">
                    {formatPaiseToINRFixed(bill.grandTotalPaise)}
                  </span>
                </div>

                {pendingQr && bill.status === BillStatus.ISSUED && (
                  <div className="rounded-xl border border-stone-200 bg-white p-3 text-center space-y-2">
                    <p className="text-[11px] font-medium text-stone-700">
                      Direct Restaurant UPI QR ({data?.restaurant?.settings.directUpiVpa})
                    </p>
                    {pendingQr.qrImageDataUrl && (
                      <img
                        src={pendingQr.qrImageDataUrl}
                        alt={`Direct UPI QR ${bill.billNumber}`}
                        className="mx-auto h-36 w-36 rounded-lg border border-stone-200 bg-white p-1"
                      />
                    )}
                    <p className="text-[11px] text-stone-500">
                      Verify payment in your UPI app/soundbox, then tap Record UPI / Card below.
                    </p>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setPrintBill(bill)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-50"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    Print
                  </button>

                  {bill.status === BillStatus.ISSUED && (
                    <>
                      {Boolean(data?.restaurant?.settings.directUpiVpa?.trim()) && !pendingQr && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleCreatePaymentQr(bill.id)}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#C2410C] bg-white px-3.5 py-2 text-xs font-semibold text-[#C2410C] hover:bg-orange-50"
                        >
                          <QrCode className="h-3.5 w-3.5" />
                          Show Direct UPI QR
                        </button>
                      )}
                      {(staff?.permissions.canRecordCash ||
                        staff?.role === StaffRole.OWNER ||
                        staff?.role === StaffRole.MANAGER) && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setCashModalBill(bill);
                              setCashRupeesInput((bill.grandTotalPaise / 100).toFixed(2));
                            }}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                          >
                            <Banknote className="h-3.5 w-3.5" />
                            Record Cash
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDirectPayModalBill(bill);
                              setDirectPayMethod(PaymentMethod.UPI_QR);
                              setDirectPayRef('');
                            }}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-xs font-semibold text-stone-900 hover:bg-stone-100"
                          >
                            <CreditCard className="h-3.5 w-3.5" />
                            Record UPI / Card
                          </button>
                        </>
                      )}
                      {(staff?.permissions.canVoidBill ||
                        staff?.role === StaffRole.OWNER ||
                        staff?.role === StaffRole.MANAGER) && (
                        <button
                          type="button"
                          onClick={() => {
                            setVoidBillTarget(bill);
                            setVoidReason('');
                          }}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Void / Reopen
                        </button>
                      )}
                    </>
                  )}

                  {bill.status === BillStatus.PAID &&
                    session &&
                    session.status === TableSessionStatus.PAID_AWAITING_CLOSE && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleCloseSession(session.id)}
                        className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        Close Table Session
                      </button>
                    )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );

  return (
    <AdminLayout title={titleMap[tab]} realtimeConnected={connected}>
      <div className="space-y-6">
        <div
          className={`flex flex-wrap items-center gap-3 ${
            tab === 'PAYMENTS' || tab === 'CUSTOMERS' ? 'justify-end' : 'justify-between'
          }`}
        >
          {tab !== 'PAYMENTS' && tab !== 'CUSTOMERS' && (
            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[#E5E2DC] bg-white p-1">
              {(
                [
                  { id: 'ORDERS', label: `Orders (${data?.orders.length ?? 0})` },
                  {
                    id: 'ACTIVE_BILLS',
                    label: `Active Bills & Settlement (${issuedOrPaidOpenBills.length + activeBillRequests.length})`,
                  },
                  { id: 'BILLS', label: `Bills (${bills.length})` },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                    tab === item.id
                      ? 'bg-stone-900 text-white'
                      : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => void loadData()}
            aria-label="Refresh billing records"
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-100"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>

        {loading ? (
          <div className="h-64 animate-pulse rounded-xl border border-[#E5E2DC] bg-white" />
        ) : (
          <>
            {tab === 'ORDERS' && (
              <div className="space-y-6">
                <section className="rounded-xl border border-[#E5E2DC] bg-white overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 px-5 py-3.5">
                    <div>
                      <h2 className="text-sm font-semibold text-stone-900">All Dine-In Orders</h2>
                      <p className="text-xs text-stone-500">
                        Customer orders are linked to active table sessions without payment upfront.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={clearingOrders || (data?.orders.length ?? 0) === 0}
                        onClick={() => setShowClearConfirm(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete All Orders
                      </button>
                      <select
                        value={orderStatusFilter}
                        onChange={(e) => setOrderStatusFilter(e.target.value)}
                        aria-label="Filter orders by status"
                        className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700"
                      >
                        <option value="ALL">All Statuses</option>
                        {Object.values(OrderStatus).map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {filteredOrders.length === 0 ? (
                    <div className="p-8 text-center text-xs text-stone-500">
                      No orders match the selected filter.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-stone-200 bg-stone-50 text-stone-500">
                          <tr>
                            <th className="px-4 py-2.5 font-medium">Order</th>
                            <th className="px-4 py-2.5 font-medium">Table</th>
                            <th className="px-4 py-2.5 font-medium">Guest</th>
                            <th className="px-4 py-2.5 font-medium">Items</th>
                            <th className="px-4 py-2.5 text-right font-medium">Subtotal</th>
                            <th className="px-4 py-2.5 font-medium">Status</th>
                            <th className="px-4 py-2.5 text-right font-medium">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-100">
                          {filteredOrders.map((ord) => (
                            <tr key={ord.id} className="hover:bg-stone-50">
                              <td className="px-4 py-3">
                                <div className="font-mono-tabular font-semibold text-stone-900">
                                  {ord.orderNumber}
                                </div>
                                <div className="text-[11px] text-stone-500">
                                  {new Date(ord.createdAt).toLocaleTimeString('en-IN', {
                                    timeZone: 'Asia/Kolkata',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </div>
                              </td>
                              <td className="px-4 py-3 font-semibold text-stone-900">
                                {ord.tableNumberSnapshot}
                              </td>
                              <td className="px-4 py-3">
                                <div className="font-medium text-stone-900">
                                  {ord.customerNameSnapshot}
                                </div>
                                <div className="font-mono-tabular text-[11px] text-stone-500">
                                  {ord.customerPhoneSnapshot}
                                </div>
                              </td>
                              <td className="px-4 py-3 max-w-xs text-stone-600">
                                {ord.items.map((li) => `${li.quantity}x ${li.nameSnapshot}`).join(', ')}
                              </td>
                              <td className="px-4 py-3 text-right font-mono-tabular font-semibold">
                                {formatPaiseToINRFixed(ord.subtotalPaise)}
                              </td>
                              <td className="px-4 py-3">
                                <StatusBadge status={ord.status} />
                              </td>
                              <td className="px-4 py-3 text-right">
                                {ord.status !== OrderStatus.CANCELLED &&
                                  ord.status !== OrderStatus.VOIDED &&
                                  ord.status !== OrderStatus.COMPLETED && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setCancelOrderTarget(ord);
                                        setCancelReason('');
                                      }}
                                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                                    >
                                      <XCircle className="h-3 w-3" />
                                      {ord.status === OrderStatus.NEW ? 'Cancel' : 'Void'}
                                    </button>
                                  )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                {renderActiveBillsSettlementSection()}
              </div>
            )}

            {tab === 'ACTIVE_BILLS' && renderActiveBillsSettlementSection()}

            {tab === 'BILLS' && (
              <div className="space-y-6">
                {renderActiveBillsSettlementSection()}

                <section className="rounded-xl border border-[#E5E2DC] bg-white overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 px-5 py-3.5">
                    <div>
                      <h2 className="text-sm font-semibold text-stone-900">Issued &amp; Settled Bills</h2>
                      <p className="text-xs text-stone-500">
                        Bills are immutable snapshots generated at bill closeout. Deleting bills here preserves all customer records.
                      </p>
                    </div>
                    {(staff?.role === StaffRole.OWNER || staff?.role === StaffRole.MANAGER) && (
                      <button
                        type="button"
                        disabled={clearingBills || bills.length === 0}
                        onClick={() => setShowClearBillsConfirm(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete Bills
                      </button>
                    )}
                  </div>
                  {bills.length === 0 ? (
                    <div className="p-8 text-center text-xs text-stone-500">
                      No bills issued yet.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-stone-200 bg-stone-50 text-stone-500">
                          <tr>
                            <th className="px-4 py-2.5 font-medium">Bill No</th>
                            <th className="px-4 py-2.5 font-medium">Table</th>
                            <th className="px-4 py-2.5 font-medium">Issued By</th>
                            <th className="px-4 py-2.5 text-right font-medium">Total</th>
                            <th className="px-4 py-2.5 font-medium">Status</th>
                            <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-100">
                          {bills.map((bill) => (
                            <tr key={bill.id} className="hover:bg-stone-50">
                              <td className="px-4 py-3 font-mono-tabular font-semibold text-stone-900">
                                {bill.billNumber}
                              </td>
                              <td className="px-4 py-3">{bill.tableNumberSnapshot}</td>
                              <td className="px-4 py-3 text-stone-600">{bill.issuedByName}</td>
                              <td className="px-4 py-3 text-right font-mono-tabular font-semibold">
                                {formatPaiseToINRFixed(bill.grandTotalPaise)}
                              </td>
                              <td className="px-4 py-3">
                                <StatusBadge status={bill.status} />
                              </td>
                              <td className="px-4 py-3">
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setPrintBill(bill)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-stone-300 px-2.5 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-100"
                                  >
                                    <Printer className="h-3 w-3" />
                                    Print
                                  </button>
                                  {bill.status === BillStatus.ISSUED && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void handleRecordCashQuick(bill)}
                                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
                                      >
                                        <Banknote className="h-3 w-3" />
                                        Confirm Cash
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void handleRecordDirectUpiQuick(bill)}
                                        className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-stone-800 hover:bg-stone-100 disabled:opacity-60"
                                      >
                                        <CreditCard className="h-3 w-3" />
                                        Confirm UPI/Card
                                      </button>
                                      {(staff?.role === StaffRole.OWNER ||
                                        staff?.role === StaffRole.MANAGER) && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setVoidBillTarget(bill);
                                            setVoidReason('');
                                          }}
                                          className="rounded-lg border border-red-200 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                                        >
                                          Void
                                        </button>
                                      )}
                                    </>
                                  )}
                                  {(staff?.role === StaffRole.OWNER ||
                                    staff?.role === StaffRole.MANAGER) && (
                                    <button
                                      type="button"
                                      disabled={deletingBillId === bill.id}
                                      onClick={() => void handleDeleteSingleBill(bill)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                      Delete
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </div>
            )}

            {tab === 'PAYMENTS' && (
              <section className="rounded-xl border border-[#E5E2DC] bg-white overflow-hidden">
                <div className="border-b border-stone-200 px-5 py-3.5">
                  <h2 className="text-sm font-semibold text-stone-900">
                    Payments &amp; Settlement Ledger
                  </h2>
                  <p className="text-xs text-stone-500">
                    All settlements are verified directly by staff (Cash, Counter/Direct UPI, or Card POS).
                  </p>
                </div>
                {payments.length === 0 ? (
                  <div className="p-8 text-center text-xs text-stone-500">
                    No payment transactions recorded yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-stone-200 bg-stone-50 text-stone-500">
                        <tr>
                          <th className="px-4 py-2.5 font-medium">Bill / Table</th>
                          <th className="px-4 py-2.5 font-medium">Method</th>
                          <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                          <th className="px-4 py-2.5 font-medium">Verification</th>
                          <th className="px-4 py-2.5 font-medium">Status</th>
                          <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {payments.map((pay) => (
                          <tr key={pay.id} className="hover:bg-stone-50">
                            <td className="px-4 py-3">
                              <div className="font-mono-tabular font-semibold text-stone-900">
                                {pay.billNumber}
                              </div>
                              <div className="text-[11px] text-stone-500">
                                Table {pay.tableNumberSnapshot}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="font-medium text-stone-900">
                                {pay.method === 'CASH'
                                  ? 'Cash'
                                  : pay.method === 'UPI_QR'
                                    ? 'Direct UPI'
                                    : 'Card / POS'}
                              </div>
                              {pay.referenceNote && (
                                <div className="text-[11px] text-stone-500">
                                  Ref: {pay.referenceNote}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right font-mono-tabular font-semibold">
                              <div>{formatPaiseToINRFixed(pay.amountPaise)}</div>
                              {pay.refundAmountPaise > 0 && (
                                <div className="text-[11px] text-red-700">
                                  Refunded {formatPaiseToINRFixed(pay.refundAmountPaise)}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-stone-600">
                              {pay.verifiedBy || 'Awaiting staff confirmation'}
                              {pay.cashReceivedByName ? ` (${pay.cashReceivedByName})` : ''}
                            </td>
                            <td className="px-4 py-3">
                              <StatusBadge status={pay.status} />
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex items-center justify-end gap-2">
                                {(pay.status === PaymentStatus.SUCCEEDED ||
                                  pay.status === PaymentStatus.CASH_RECORDED) &&
                                  (staff?.role === StaffRole.OWNER ||
                                    staff?.permissions.canRefund) && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setRefundPaymentTarget(pay);
                                        setRefundRupees(
                                          ((pay.amountPaise - pay.refundAmountPaise) / 100).toFixed(2),
                                        );
                                        setRefundReason('');
                                      }}
                                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                                    >
                                      <RotateCcw className="h-3 w-3" />
                                      Refund
                                    </button>
                                  )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}

            {tab === 'CUSTOMERS' && (
              <section className="rounded-xl border border-[#E5E2DC] bg-white overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 px-5 py-3.5">
                  <div>
                    <h2 className="text-sm font-semibold text-stone-900">Customers Directory</h2>
                    <p className="text-xs text-stone-500">
                      Deduplicated by normalized phone number; only visible to authorized billing &amp; owner roles.
                    </p>
                  </div>
                  <div className="relative w-full sm:w-64">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
                    <input
                      type="search"
                      value={customerQuery}
                      onChange={(e) => setCustomerQuery(e.target.value)}
                      placeholder="Search name or phone..."
                      className="w-full rounded-lg border border-stone-300 bg-white pl-8 pr-3 py-1.5 text-xs focus:border-[#C2410C] focus:outline-none"
                    />
                  </div>
                </div>
                {customers.length === 0 ? (
                  <div className="p-8 text-center text-xs text-stone-500">
                    No customer records match your search.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-stone-200 bg-stone-50 text-stone-500">
                        <tr>
                          <th className="px-5 py-2.5 font-medium">Customer Name</th>
                          <th className="px-5 py-2.5 font-medium">Phone</th>
                          <th className="px-5 py-2.5 font-medium">Saved Bills</th>
                          <th className="px-5 py-2.5 text-right font-medium">Total Orders</th>
                          <th className="px-5 py-2.5 text-right font-medium">Settled Spend</th>
                          <th className="px-5 py-2.5 text-right font-medium">Last Visit</th>
                          <th className="px-5 py-2.5 text-right font-medium">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {customers.map((c) => (
                          <tr key={c.id} className="hover:bg-stone-50 align-top">
                            <td className="px-5 py-3">
                              <div className="font-semibold text-stone-900">{c.name}</div>
                              {c.email && (
                                <div className="text-[11px] text-stone-500">{c.email}</div>
                              )}
                            </td>
                            <td className="px-5 py-3 font-mono-tabular text-stone-600">{c.phone}</td>
                            <td className="px-5 py-3">
                              {c.savedBills && c.savedBills.length > 0 ? (
                                <div className="space-y-1 max-w-xs">
                                  {c.savedBills.map((sb) => (
                                    <button
                                      type="button"
                                      key={sb.billId}
                                      onClick={() => setSelectedCustomer(c)}
                                      className="w-full text-left rounded-lg border border-stone-200 bg-[#F8F7F4] px-2.5 py-1.5 text-[11px] hover:border-[#C2410C] transition-colors"
                                    >
                                      <div className="flex items-center justify-between gap-2 font-mono-tabular font-semibold text-stone-900">
                                        <span>
                                          {sb.billNumber} · {sb.tableNumber}
                                        </span>
                                        <span>{formatPaiseToINRFixed(sb.grandTotalPaise)}</span>
                                      </div>
                                      <div className="text-[10px] text-stone-500 truncate">
                                        {sb.status} · {sb.itemsSummary}
                                      </div>
                                    </button>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-[11px] text-stone-400">No bills saved yet</span>
                              )}
                            </td>
                            <td className="px-5 py-3 text-right font-mono-tabular">{c.totalOrders}</td>
                            <td className="px-5 py-3 text-right font-mono-tabular font-semibold">
                              {formatPaiseToINRFixed(c.totalSettledPaise)}
                            </td>
                            <td className="px-5 py-3 text-right text-stone-500">
                              {new Date(c.lastVisitAt).toLocaleDateString('en-IN', {
                                timeZone: 'Asia/Kolkata',
                                dateStyle: 'medium',
                              })}
                            </td>
                            <td className="px-5 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => setSelectedCustomer(c)}
                                className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-stone-800 hover:bg-stone-100"
                              >
                                <Eye className="h-3 w-3" />
                                View
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>

      {/* Cash Confirmation Modal */}
      {cashModalBill && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm cash received"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <form
            onSubmit={handleRecordCashSubmit}
            className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 space-y-4 shadow-2xl"
          >
            <h2 className="font-display text-lg font-semibold text-stone-900">
              Confirm Cash Payment · {cashModalBill.billNumber}
            </h2>
            <p className="text-xs text-stone-600">
              Bill Total:{' '}
              <span className="font-mono-tabular font-bold text-stone-900">
                {formatPaiseToINRFixed(cashModalBill.grandTotalPaise)}
              </span>
              . Full settlement in cash is required before marking paid.
            </p>
            <div>
              <label htmlFor="cash-amt" className="block text-xs font-medium text-stone-700 mb-1">
                Exact Cash Received (₹)
              </label>
              <input
                id="cash-amt"
                type="number"
                step="0.01"
                required
                value={cashRupeesInput}
                onChange={(e) => setCashRupeesInput(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-stone-300 px-3 py-2 text-sm font-mono-tabular"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={busy}
                className="flex-1 min-h-[44px] rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                Confirm Cash Received
              </button>
              <button
                type="button"
                onClick={() => setCashModalBill(null)}
                className="min-h-[44px] rounded-xl border border-stone-300 px-4 py-2 text-xs font-semibold text-stone-700"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Direct UPI / Card POS Confirmation Modal */}
      {directPayModalBill && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm direct UPI or card payment"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <form
            onSubmit={handleRecordDirectPaymentSubmit}
            className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 space-y-4 shadow-2xl"
          >
            <h2 className="font-display text-lg font-semibold text-stone-900">
              Confirm UPI / Card Receipt · {directPayModalBill.billNumber}
            </h2>
            <p className="text-xs text-stone-600">
              Verify{' '}
              <span className="font-mono-tabular font-bold text-stone-900">
                {formatPaiseToINRFixed(directPayModalBill.grandTotalPaise)}
              </span>{' '}
              was received on your counter UPI soundbox or card machine before marking this bill Paid.
            </p>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <button
                type="button"
                onClick={() => setDirectPayMethod(PaymentMethod.UPI_QR)}
                className={`min-h-[42px] rounded-xl border font-semibold ${
                  directPayMethod === PaymentMethod.UPI_QR
                    ? 'border-[#C2410C] bg-orange-50 text-[#9A3412]'
                    : 'border-stone-300 text-stone-700'
                }`}
              >
                Direct UPI
              </button>
              <button
                type="button"
                onClick={() => setDirectPayMethod(PaymentMethod.OTHER_ONLINE)}
                className={`min-h-[42px] rounded-xl border font-semibold ${
                  directPayMethod === PaymentMethod.OTHER_ONLINE
                    ? 'border-[#C2410C] bg-orange-50 text-[#9A3412]'
                    : 'border-stone-300 text-stone-700'
                }`}
              >
                Card / POS Machine
              </button>
            </div>
            <div>
              <label htmlFor="direct-ref" className="block text-xs font-medium text-stone-700 mb-1">
                UPI UTR / POS Slip Ref (optional)
              </label>
              <input
                id="direct-ref"
                type="text"
                value={directPayRef}
                onChange={(e) => setDirectPayRef(e.target.value)}
                placeholder="e.g. UTR 4321... or Visa *8812"
                className="w-full min-h-[44px] rounded-xl border border-stone-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={busy}
                className="flex-1 min-h-[44px] rounded-xl bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800"
              >
                Confirm Payment Received
              </button>
              <button
                type="button"
                onClick={() => setDirectPayModalBill(null)}
                className="min-h-[44px] rounded-xl border border-stone-300 px-4 py-2 text-xs font-semibold text-stone-700"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Cancel/Void Order Modal */}
      {cancelOrderTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleCancelOrVoidOrder}
            className="w-full max-w-md rounded-2xl bg-white p-6 space-y-4 shadow-xl"
          >
            <h3 className="font-display text-lg font-semibold text-stone-900">
              {cancelOrderTarget.status === OrderStatus.NEW ? 'Cancel' : 'Void'} Order{' '}
              {cancelOrderTarget.orderNumber}
            </h3>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">
                Mandatory Audit Reason *
              </label>
              <textarea
                required
                minLength={3}
                rows={3}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g., Guest requested item change before preparation"
                className="w-full rounded-lg border border-stone-300 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setCancelOrderTarget(null)}
                className="flex-1 rounded-lg border border-stone-300 py-2 text-xs font-semibold text-stone-700"
              >
                Keep Order
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex-1 rounded-lg bg-red-700 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-60"
              >
                Confirm
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Void Bill Modal */}
      {voidBillTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Void bill and reopen session"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <form
            onSubmit={handleVoidBill}
            className="w-full max-w-md rounded-2xl bg-white p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center gap-2 text-red-700">
              <AlertTriangle className="h-5 w-5" />
              <h3 className="font-display text-lg font-semibold">
                Void Bill {voidBillTarget.billNumber}
              </h3>
            </div>
            <p className="text-xs text-stone-600">
              Voiding reopens Table {voidBillTarget.tableNumberSnapshot} so additional orders or discounts can be applied before issuing a fresh bill.
            </p>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">
                Mandatory Void Reason *
              </label>
              <textarea
                required
                minLength={4}
                rows={3}
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="e.g., Guest added dessert after bill generation"
                className="w-full rounded-lg border border-stone-300 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setVoidBillTarget(null)}
                className="flex-1 rounded-lg border border-stone-300 py-2 text-xs font-semibold text-stone-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex-1 rounded-lg bg-red-700 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-60"
              >
                Void &amp; Reopen Table
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Refund Payment Modal */}
      {refundPaymentTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleRefund}
            className="w-full max-w-md rounded-2xl bg-white p-6 space-y-4 shadow-xl"
          >
            <h3 className="font-display text-lg font-semibold text-stone-900">
              Refund Payment · {refundPaymentTarget.billNumber}
            </h3>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">
                Refund Amount (INR)
              </label>
              <input
                type="number"
                step="0.01"
                required
                value={refundRupees}
                onChange={(e) => setRefundRupees(e.target.value)}
                className="w-full rounded-lg border border-stone-300 px-3 py-2 font-mono-tabular text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">
                Refund Reason *
              </label>
              <textarea
                required
                minLength={4}
                rows={3}
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder="e.g., Duplicate UPI payment or item quality adjustment"
                className="w-full rounded-lg border border-stone-300 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setRefundPaymentTarget(null)}
                className="flex-1 rounded-lg border border-stone-300 py-2 text-xs font-semibold text-stone-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex-1 rounded-lg bg-red-700 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-60"
              >
                Process Refund
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete All Orders Confirmation Modal */}
      {showClearConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm delete all orders"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-100 text-red-600">
                <Trash2 className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-stone-900">
                  Delete All Orders &amp; Reset Tables?
                </h3>
                <p className="text-xs text-stone-600 leading-relaxed">
                  This will permanently clear all orders, table visits, bill requests, and bills, and mark all tables available. Saved customer names, phone numbers, and bill history remain preserved in Customers.
                </p>
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowClearConfirm(false)}
                className="flex-1 rounded-xl border border-stone-300 py-2.5 text-xs font-semibold text-stone-700 hover:bg-stone-50"
              >
                Keep Orders
              </button>
              <button
                type="button"
                disabled={clearingOrders}
                onClick={handleDeleteAllOrders}
                className="flex-1 rounded-xl bg-red-600 py-2.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60 flex items-center justify-center gap-1.5"
              >
                {clearingOrders ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                <span>{clearingOrders ? 'Deleting...' : 'Yes, Delete All'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete All Bills Confirmation Modal (Bills & Invoices only, preserves customer data) */}
      {showClearBillsConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm delete all bills"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-100 text-red-600">
                <Trash2 className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-stone-900">
                  Delete All Bills from Bills &amp; Invoices?
                </h3>
                <p className="text-xs text-stone-600 leading-relaxed">
                  This removes all {bills.length} bills from Bills &amp; Invoices. All customer records (names, phone numbers, total spend, and saved bill history) remain permanently saved in Customers.
                </p>
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowClearBillsConfirm(false)}
                className="flex-1 rounded-xl border border-stone-300 py-2.5 text-xs font-semibold text-stone-700 hover:bg-stone-50"
              >
                Keep Bills
              </button>
              <button
                type="button"
                disabled={clearingBills}
                onClick={handleDeleteAllBills}
                className="flex-1 rounded-xl bg-red-600 py-2.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60 flex items-center justify-center gap-1.5"
              >
                {clearingBills ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                <span>{clearingBills ? 'Deleting...' : 'Yes, Delete Bills'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {printBill && (
        <BillPrintModal
          bill={printBill}
          payments={payments.filter((p) => p.billId === printBill.id)}
          onClose={() => setPrintBill(null)}
        />
      )}

      {/* Review Orders & Generate Final Bill Modal (inside Active Bills & Settlement) */}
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
                  <label htmlFor="admin-disc-amt" className="block text-xs font-medium text-stone-700 mb-1">
                    Discount (₹)
                  </label>
                  <input
                    id="admin-disc-amt"
                    type="number"
                    min="0"
                    step="1"
                    value={discountRupees}
                    onChange={(e) => setDiscountRupees(e.target.value)}
                    className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm font-mono-tabular"
                  />
                </div>
                <div>
                  <label htmlFor="admin-disc-reason" className="block text-xs font-medium text-stone-700 mb-1">
                    Discount Reason
                  </label>
                  <input
                    id="admin-disc-reason"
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
                onClick={() => void handleGenerateBillFromReview(reviewSession.id)}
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

      {/* Customer Saved Data & Bill History Modal */}
      {selectedCustomer && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Saved data for ${selectedCustomer.name}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
        >
          <div className="w-full max-w-lg rounded-2xl border border-stone-200 bg-white p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-semibold text-stone-900">
                  {selectedCustomer.name}
                </h2>
                <p className="font-mono-tabular text-xs text-stone-600">
                  {selectedCustomer.phone}
                  {selectedCustomer.email ? ` · ${selectedCustomer.email}` : ''}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close customer details"
                onClick={() => setSelectedCustomer(null)}
                className="rounded-lg border border-stone-200 p-1.5 text-stone-600 hover:bg-stone-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3 rounded-xl border border-stone-200 bg-[#F8F7F4] p-3 text-xs">
              <div>
                <p className="text-stone-500">Total Orders</p>
                <p className="font-mono-tabular font-bold text-stone-900">
                  {selectedCustomer.totalOrders}
                </p>
              </div>
              <div>
                <p className="text-stone-500">Settled Spend</p>
                <p className="font-mono-tabular font-bold text-stone-900">
                  {formatPaiseToINRFixed(selectedCustomer.totalSettledPaise)}
                </p>
              </div>
              <div>
                <p className="text-stone-500">Last Visit</p>
                <p className="font-semibold text-stone-900">
                  {new Date(selectedCustomer.lastVisitAt).toLocaleDateString('en-IN', {
                    timeZone: 'Asia/Kolkata',
                    dateStyle: 'medium',
                  })}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-600">
                Saved Bills History ({selectedCustomer.savedBills?.length ?? 0})
              </h3>
              {selectedCustomer.savedBills && selectedCustomer.savedBills.length > 0 ? (
                <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
                  {selectedCustomer.savedBills.map((sb) => (
                    <div
                      key={sb.billId}
                      className="rounded-xl border border-stone-200 bg-white p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 font-mono-tabular font-semibold text-stone-900">
                        <span>
                          {sb.billNumber} · Table {sb.tableNumber}
                        </span>
                        <span>{formatPaiseToINRFixed(sb.grandTotalPaise)}</span>
                      </div>
                      <p className="text-[11px] text-stone-600">{sb.itemsSummary}</p>
                      <div className="flex items-center justify-between text-[11px] text-stone-500">
                        <span>Status: {sb.status}</span>
                        <span>
                          {new Date(sb.paidAt || sb.issuedAt).toLocaleString('en-IN', {
                            timeZone: 'Asia/Kolkata',
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-stone-300 p-4 text-center text-xs text-stone-500">
                  No issued bills archived for this customer yet.
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedCustomer(null)}
                className="min-h-[40px] rounded-xl bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
