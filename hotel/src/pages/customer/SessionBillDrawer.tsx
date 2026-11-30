import { useEffect, useState } from 'react';
import {
  Banknote,
  Bell,
  CheckCircle2,
  CreditCard,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  X,
} from 'lucide-react';
import { apiFetch, notifyAutoSync } from '../../lib/api';
import { formatPaiseToINRFixed } from '../../shared/billing';
import {
  BillRecord,
  BillRequestStatus,
  BillStatus,
  PaymentMethod,
  PaymentRecord,
  PaymentStatus,
  SafeCustomerOrderView,
  TableSessionStatus,
} from '../../shared/types';
import { BillCalculationResult } from '../../shared/billing';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { BillPrintModal } from '../../components/BillPrintModal';
import { useToast } from '../../components/ui/ToastProvider';

export interface TableSessionSummaryData {
  session: {
    id: string;
    tableId: string;
    tableNumberSnapshot: string;
    status: TableSessionStatus;
    openedAt: string;
    billRequestedAt?: string;
    billIssuedAt?: string;
    paidAt?: string;
    orderCount: number;
    assignedWaiterName?: string | null;
  } | null;
  orders: SafeCustomerOrderView[];
  estimatedTotals: BillCalculationResult | null;
  activeBillRequest: {
    id: string;
    status: BillRequestStatus;
    requestedAt: string;
    acceptedAt?: string;
    assignedWaiterName?: string | null;
    estimatedTotalPaise: number;
  } | null;
  issuedBill: BillRecord | null;
  directUpiConfigured?: boolean;
  directUpiVpa?: string;
  payments: Array<{
    id: string;
    provider: string;
    method: PaymentMethod;
    amountPaise: number;
    status: PaymentStatus;
    qrPayload?: string;
    qrImageDataUrl?: string;
    referenceNote?: string;
    expiresAt?: string;
    paidAt?: string;
  }>;
}

export function SessionBillDrawer({
  data,
  onRefresh,
  onClose,
}: {
  data: TableSessionSummaryData | null;
  onRefresh: () => Promise<void>;
  onClose: () => void;
}) {
  const { showToast } = useToast();
  const [confirmRequestBill, setConfirmRequestBill] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [initialLoading, setInitialLoading] = useState(!data);
  const [selectedPayChoice, setSelectedPayChoice] = useState<'UPI' | 'CASH' | null>(null);
  const [showPrint, setShowPrint] = useState(false);

  useEffect(() => {
    let active = true;
    void onRefresh().finally(() => {
      if (active) setInitialLoading(false);
    });
    return () => {
      active = false;
    };
  }, [onRefresh]);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const session = data?.session;
  const bill = data?.issuedBill;
  const activeReq = data?.activeBillRequest;
  const latestQrPayment = data?.payments.find(
    (p) => p.method === PaymentMethod.UPI_QR && p.status === PaymentStatus.PENDING,
  );

  const handleRequestBill = async () => {
    if (!session) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ message: string }>(
        `/api/customer/sessions/${session.id}/request-bill`,
        {
          method: 'POST',
          body: JSON.stringify({ idempotencyKey: `breq_${session.id}` }),
        },
      );
      showToast('Staff has been notified! A waiter is coming to your table with the bill.', 'success');
      setConfirmRequestBill(false);
      notifyAutoSync('BILL_REQUEST_CREATED');
      await onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not request bill.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCallStaff = () => {
    notifyAutoSync('STAFF_ASSISTANCE_REQUESTED');
    showToast(
      `Staff notified! A waiter is on their way to Table ${session?.tableNumberSnapshot || ''}.`,
      'success',
    );
  };

  const handleCancelRequest = async () => {
    if (!activeReq) return;
    setBusy(true);
    try {
      await apiFetch(`/api/customer/bill-requests/${activeReq.id}/cancel`, { method: 'POST' });
      showToast('Bill request cancelled.', 'info');
      notifyAutoSync('BILL_REQUEST_UPDATED');
      await onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to cancel request.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateUpiIntent = async () => {
    if (!bill) return;
    setSelectedPayChoice('UPI');
    if (!data?.directUpiConfigured) {
      return;
    }
    setBusy(true);
    try {
      await apiFetch(`/api/customer/bills/${bill.id}/payment-intent`, { method: 'POST' });
      await onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not prepare direct UPI QR.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Table orders and bill settlement"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm p-0 sm:p-4"
    >
      <div className="w-full max-w-xl rounded-t-3xl sm:rounded-2xl border border-[#E5E2DC] bg-white shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b border-stone-200 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-100 text-[#C2410C]">
              <Receipt className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-display text-lg font-bold text-stone-900 leading-none">
                  My Bill
                </h2>
                {session && <StatusBadge status={session.status} />}
              </div>
              <p className="text-xs text-stone-500 mt-1">
                {session
                  ? `Table ${session.tableNumberSnapshot} · ${session.orderCount} ${session.orderCount === 1 ? 'order' : 'orders'} placed`
                  : 'Table Bill & Orders'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void handleManualRefresh()}
              aria-label="Refresh table status"
              className="flex h-10 w-10 items-center justify-center rounded-full text-stone-600 hover:bg-stone-100 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close table bill view"
              className="flex h-10 w-10 items-center justify-center rounded-full text-stone-600 hover:bg-stone-100"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {initialLoading && !data ? (
            <div className="py-16 text-center space-y-3">
              <RefreshCw className="mx-auto h-8 w-8 text-[#C2410C] animate-spin" />
              <p className="text-sm font-semibold text-stone-900">Loading your table bill...</p>
              <p className="text-xs text-stone-500">Retrieving ordered dishes and bill status</p>
            </div>
          ) : !session || (!bill && data.orders.length === 0) ? (
            <div className="py-12 text-center space-y-3">
              <Receipt className="mx-auto h-9 w-9 text-stone-400" />
              <p className="text-base font-semibold text-stone-800">No orders placed yet for this table</p>
              <p className="text-xs text-stone-500 max-w-sm mx-auto">
                Add dishes from the menu to place an order. Any items you order will instantly appear here in your bill.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="mt-2 inline-flex items-center justify-center rounded-xl bg-[#C2410C] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#9A3412]"
              >
                Browse Menu &amp; Order
              </button>
            </div>
          ) : (
            <>
              {/* Final Issued Bill View */}
              {bill ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-stone-200 bg-stone-50 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-xs text-stone-500">Final Bill · {bill.billNumber}</p>
                        <p className="font-display text-xl font-bold text-stone-900 font-mono-tabular">
                          {formatPaiseToINRFixed(bill.grandTotalPaise)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusBadge status={bill.status} />
                        <button
                          type="button"
                          onClick={() => setShowPrint(true)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-800 hover:bg-stone-100"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          Receipt
                        </button>
                      </div>
                    </div>

                    <div className="divide-y divide-stone-200/80 border-t border-stone-200 pt-2 text-xs">
                      {bill.lineItems.map((line, idx) => (
                        <div key={`${line.orderId}-${idx}`} className="flex justify-between py-1.5">
                          <span className="text-stone-700">
                            {line.quantity} × {line.name}
                            {line.variantName ? ` (${line.variantName})` : ''}
                          </span>
                          <span className="font-mono-tabular font-medium text-stone-900">
                            {formatPaiseToINRFixed(line.lineTotalPaise)}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="space-y-1 border-t border-stone-200 pt-2 text-xs">
                      <div className="flex justify-between text-stone-600">
                        <span>Subtotal</span>
                        <span className="font-mono-tabular">{formatPaiseToINRFixed(bill.subtotalPaise)}</span>
                      </div>
                      {bill.discountPaise > 0 && (
                        <div className="flex justify-between text-emerald-700">
                          <span>Discount</span>
                          <span className="font-mono-tabular">-{formatPaiseToINRFixed(bill.discountPaise)}</span>
                        </div>
                      )}
                      {bill.serviceChargePaise > 0 && (
                        <div className="flex justify-between text-stone-600">
                          <span>{bill.serviceChargeLabel || 'Service Charge'}</span>
                          <span className="font-mono-tabular">{formatPaiseToINRFixed(bill.serviceChargePaise)}</span>
                        </div>
                      )}
                      {bill.taxLines.map((t) => (
                        <div key={t.taxRuleId} className="flex justify-between text-stone-600">
                          <span>
                            {t.name} ({(t.rateBasisPoints / 100).toFixed(2)}%{t.inclusive ? ' Incl.' : ''})
                          </span>
                          <span className="font-mono-tabular">{formatPaiseToINRFixed(t.taxAmountPaise)}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {bill.status === BillStatus.PAID ? (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex items-start gap-3">
                      <CheckCircle2 className="mt-0.5 h-5 w-5 text-emerald-700 shrink-0" />
                      <div>
                        <p className="text-sm font-semibold text-emerald-900">
                          Payment Confirmed — Thank You!
                        </p>
                        <p className="mt-0.5 text-xs text-emerald-800">
                          Your bill {bill.billNumber} is fully settled. Our team will clear your table shortly.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <h3 className="text-sm font-semibold text-stone-900">
                        Settle Bill at Table or Counter
                      </h3>
                      <div className="grid grid-cols-2 gap-3">
                        <button
                          type="button"
                          onClick={handleCreateUpiIntent}
                          disabled={busy}
                          className={`flex min-h-[52px] items-center justify-center gap-2 rounded-xl border px-3 py-3 text-sm font-semibold transition-colors ${
                            selectedPayChoice === 'UPI' || latestQrPayment
                              ? 'border-[#C2410C] bg-orange-50 text-[#9A3412]'
                              : 'border-stone-300 bg-white text-stone-900 hover:bg-stone-50'
                          }`}
                        >
                          {data?.directUpiConfigured ? (
                            <QrCode className="h-4 w-4" />
                          ) : (
                            <CreditCard className="h-4 w-4" />
                          )}
                          {data?.directUpiConfigured ? 'Direct UPI QR' : 'UPI / Card (POS)'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedPayChoice('CASH')}
                          className={`flex min-h-[52px] items-center justify-center gap-2 rounded-xl border px-3 py-3 text-sm font-semibold transition-colors ${
                            selectedPayChoice === 'CASH'
                              ? 'border-[#C2410C] bg-orange-50 text-[#9A3412]'
                              : 'border-stone-300 bg-white text-stone-900 hover:bg-stone-50'
                          }`}
                        >
                          <Banknote className="h-4 w-4" />
                          Pay Cash to Staff
                        </button>
                      </div>

                      {selectedPayChoice === 'CASH' && (
                        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 space-y-1">
                          <p className="font-semibold">Cash Payment Instructions</p>
                          <p>
                            Please hand {formatPaiseToINRFixed(bill.grandTotalPaise)} to your waiter or cashier.
                            Your bill updates to Paid as soon as staff confirms receipt.
                          </p>
                        </div>
                      )}

                      {selectedPayChoice === 'UPI' && !data?.directUpiConfigured && (
                        <div className="rounded-xl border border-stone-200 bg-stone-50 p-4 text-xs text-stone-800 space-y-1">
                          <p className="font-semibold">Pay via Counter UPI or Card Machine</p>
                          <p>
                            Please ask your waiter for the table card terminal / counter UPI QR to pay{' '}
                            <span className="font-mono-tabular font-bold">
                              {formatPaiseToINRFixed(bill.grandTotalPaise)}
                            </span>
                            . Staff will mark your bill Paid immediately upon confirmation.
                          </p>
                        </div>
                      )}

                      {latestQrPayment && (
                        <div className="rounded-xl border border-stone-200 bg-white p-4 text-center space-y-3">
                          <p className="text-xs font-medium text-stone-700">
                            Direct Restaurant UPI · Bill {bill.billNumber} ·{' '}
                            <span className="font-mono-tabular font-bold text-stone-900">
                              {formatPaiseToINRFixed(latestQrPayment.amountPaise)}
                            </span>
                          </p>
                          {data?.directUpiVpa && (
                            <p className="font-mono text-xs text-stone-500">
                              UPI ID: {data.directUpiVpa}
                            </p>
                          )}
                          {latestQrPayment.qrImageDataUrl && (
                            <img
                              src={latestQrPayment.qrImageDataUrl}
                              alt={`Direct UPI QR for ${bill.billNumber}`}
                              className="mx-auto h-48 w-48 rounded-xl border border-stone-200 p-2"
                            />
                          )}
                          <p className="text-xs text-stone-600">
                            Scan with any UPI app and show your payment confirmation screen to your waiter so they can mark this bill Paid.
                          </p>
                        </div>
                      )}

                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={handleCallStaff}
                          className="w-full min-h-[44px] rounded-xl border border-stone-300 bg-white px-4 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-50 transition-colors flex items-center justify-center gap-2 shadow-sm"
                        >
                          <Bell className="h-4 w-4 text-[#C2410C]" />
                          <span>Call Staff to Table {bill.tableNumberSnapshot} for Payment</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                /* Open / Bill Requested Session View */
                <div className="space-y-4">
                  {/* Bill Request Status Banner */}
                  {(activeReq || session.status === TableSessionStatus.BILL_REQUESTED) && (
                    <div className="rounded-2xl border-2 border-orange-300 bg-orange-50 p-4 space-y-3 shadow-sm">
                      <div className="flex items-start gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#C2410C] text-white shadow-sm">
                          <Bell className="h-5 w-5 animate-bounce" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-bold text-[#9A3412]">
                              Staff is Coming with Your Bill!
                            </p>
                            <span className="inline-flex items-center rounded-full bg-orange-200/80 px-2.5 py-0.5 text-[11px] font-bold text-[#9A3412]">
                              Staff Alerted
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-stone-700 leading-relaxed">
                            {activeReq?.status === BillRequestStatus.ACCEPTED
                              ? `Waiter ${activeReq.assignedWaiterName || 'Staff'} has accepted your request and is bringing the final bill to Table ${session.tableNumberSnapshot}.`
                              : `A waiter has been alerted and will arrive at Table ${session.tableNumberSnapshot} shortly to give you the printed bill and assist with payment.`}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between border-t border-orange-200/80 pt-2.5 text-xs text-stone-600">
                        <span className="flex items-center gap-1.5 font-medium text-stone-800">
                          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                          Payment options: Cash to staff or Scan UPI QR
                        </span>
                        {activeReq?.status === BillRequestStatus.REQUESTED && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={handleCancelRequest}
                            className="font-medium text-stone-500 hover:text-stone-800 underline text-[11px]"
                          >
                            Cancel request
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Orders List */}
                  <div className="space-y-3">
                    <h3 className="text-sm font-semibold text-stone-900">
                      Orders in This Visit ({data.orders.length})
                    </h3>
                    {data.orders.map((order) => (
                      <div
                        key={order.id}
                        className="rounded-xl border border-stone-200 bg-white p-3.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-xs text-stone-500">
                            <span className="font-mono-tabular font-semibold text-stone-900">
                              {order.orderNumber}
                            </span>{' '}
                            · {order.isOwnDevice ? 'You' : order.customerFirstName} ·{' '}
                            {new Date(order.createdAt).toLocaleTimeString('en-IN', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </div>
                          <StatusBadge status={order.status} />
                        </div>
                        <div className="space-y-1.5 text-xs text-stone-700">
                          {order.items.map((li) => (
                            <div key={li.id} className="space-y-0.5">
                              <div className="flex justify-between font-medium">
                                <span className="text-stone-900">
                                  {li.quantity} × {li.nameSnapshot}
                                  {li.variantNameSnapshot ? ` (${li.variantNameSnapshot})` : ''}
                                </span>
                                <span className="font-mono-tabular font-bold text-stone-900">
                                  {formatPaiseToINRFixed(li.lineSubtotalPaise)}
                                </span>
                              </div>
                              {li.addons && li.addons.length > 0 && (
                                <p className="text-[11px] text-stone-500 pl-4">
                                  + {li.addons.map((a) => a.name).join(', ')}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Estimated Running Total */}
                  {data.estimatedTotals && (
                    <div className="rounded-xl border border-stone-200 bg-stone-50 p-4 space-y-1.5 text-xs">
                      <div className="flex justify-between text-stone-600">
                        <span>Estimated Subtotal</span>
                        <span className="font-mono-tabular">
                          {formatPaiseToINRFixed(data.estimatedTotals.subtotalPaise)}
                        </span>
                      </div>
                      {data.estimatedTotals.taxLines.map((t) => (
                        <div key={t.taxRuleId} className="flex justify-between text-stone-600">
                          <span>
                            Est. {t.name} ({(t.rateBasisPoints / 100).toFixed(2)}%)
                          </span>
                          <span className="font-mono-tabular">
                            {formatPaiseToINRFixed(t.taxAmountPaise)}
                          </span>
                        </div>
                      ))}
                      <div className="flex justify-between border-t border-stone-200 pt-2 text-sm font-bold text-stone-900">
                        <span>Estimated Total</span>
                        <span className="font-mono-tabular">
                          {formatPaiseToINRFixed(data.estimatedTotals.grandTotalPaise)}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Get My Bill Action - Staff comes and gives bill */}
                  {!activeReq && session.status !== TableSessionStatus.BILL_REQUESTED && (
                    <div className="pt-2">
                      <button
                        type="button"
                        disabled={busy || data.orders.length === 0}
                        onClick={handleRequestBill}
                        className="w-full min-h-[56px] rounded-2xl bg-[#C2410C] px-5 py-3 text-white hover:bg-[#9A3412] shadow-lg hover:shadow-xl transition-all flex items-center justify-between gap-3 group disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <div className="flex items-center gap-3 text-left">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/20 text-white">
                            <Bell className="h-5 w-5 group-hover:scale-110 transition-transform" />
                          </div>
                          <div>
                            <p className="text-base font-bold leading-tight">
                              {busy ? 'Calling Staff...' : 'Get My Bill'}
                            </p>
                            <p className="text-xs text-orange-100 leading-tight mt-0.5">
                              Staff will come to Table {session.tableNumberSnapshot} and give you the bill
                            </p>
                          </div>
                        </div>
                        <span className="rounded-lg bg-white/20 px-3 py-1.5 text-xs font-bold text-white whitespace-nowrap">
                          Call Staff →
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {showPrint && bill && (
        <BillPrintModal
          bill={bill}
          payments={data?.payments as unknown as PaymentRecord[]}
          onClose={() => setShowPrint(false)}
        />
      )}
    </div>
  );
}
