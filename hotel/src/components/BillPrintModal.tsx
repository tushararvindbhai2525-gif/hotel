import { useState } from 'react';
import { Printer, X } from 'lucide-react';
import { formatPaiseToINRFixed } from '../shared/billing';
import { BillRecord, PaymentRecord } from '../shared/types';

export function BillPrintModal({
  bill,
  payments = [],
  onClose,
}: {
  bill: BillRecord;
  payments?: PaymentRecord[];
  onClose: () => void;
}) {
  const [format, setFormat] = useState<'A4' | '80MM'>('A4');
  const settledPayment = payments.find(
    (p) => p.status === 'SUCCEEDED' || p.status === 'CASH_RECORDED',
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Print bill ${bill.billNumber}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-stone-200 bg-white shadow-2xl overflow-hidden">
        {/* Controls (hidden when printing) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 bg-stone-50 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-stone-900">Print Preview</span>
            <div className="flex items-center gap-1 rounded-lg bg-stone-200/70 p-0.5">
              <button
                type="button"
                onClick={() => setFormat('A4')}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                  format === 'A4'
                    ? 'bg-white text-stone-900 shadow-sm'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                A4 Tax Invoice
              </button>
              <button
                type="button"
                onClick={() => setFormat('80MM')}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                  format === '80MM'
                    ? 'bg-white text-stone-900 shadow-sm'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                80mm Thermal
              </button>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#C2410C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#9A3412]"
            >
              <Printer className="h-4 w-4" />
              Print / Save PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close print preview"
              className="rounded-lg border border-stone-200 bg-white p-2 text-stone-600 hover:bg-stone-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Printable Invoice Body */}
        <div className="max-h-[75vh] overflow-y-auto bg-stone-100 p-6 print:max-h-none print:bg-white print:p-0">
          <div
            className={`mx-auto bg-white border border-stone-200 p-6 text-stone-900 ${
              format === '80MM'
                ? 'print-container-80mm max-w-[300px] text-xs font-mono'
                : 'print-container-a4 max-w-xl text-sm'
            }`}
          >
            <div className="text-center border-b border-dashed border-stone-300 pb-4">
              <h2 className="font-display text-lg font-bold text-stone-900">
                {bill.restaurantSnapshot.name}
              </h2>
              <p className="mt-1 text-xs text-stone-600">{bill.restaurantSnapshot.address}</p>
              <p className="text-xs text-stone-600">Tel: {bill.restaurantSnapshot.phone}</p>
              {bill.restaurantSnapshot.gstin && (
                <p className="mt-0.5 text-xs font-medium text-stone-700">
                  GSTIN: {bill.restaurantSnapshot.gstin}
                </p>
              )}
              <p className="mt-2 text-xs font-semibold tracking-wide text-stone-900">
                {bill.status === 'PAID' ? 'TAX INVOICE & RECEIPT' : 'TAX INVOICE'}
              </p>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-y-1 text-xs border-b border-dashed border-stone-300 pb-3">
              <div>
                <span className="text-stone-500">Bill No:</span>{' '}
                <span className="font-mono-tabular font-semibold">{bill.billNumber}</span>
              </div>
              <div className="text-right">
                <span className="text-stone-500">Table:</span>{' '}
                <span className="font-semibold">{bill.tableNumberSnapshot}</span>
              </div>
              <div>
                <span className="text-stone-500">Date:</span>{' '}
                <span>
                  {new Date(bill.issuedAt).toLocaleString('en-IN', {
                    timeZone: 'Asia/Kolkata',
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </span>
              </div>
              <div className="text-right">
                <span className="text-stone-500">Guest:</span>{' '}
                <span>{bill.customerNameSnapshot || 'Dine-in Guest'}</span>
              </div>
            </div>

            <table className="mt-3 w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-stone-200 text-xs text-stone-500">
                  <th className="py-1.5 font-medium">Item</th>
                  <th className="py-1.5 text-right font-medium">Qty</th>
                  <th className="py-1.5 text-right font-medium">Rate</th>
                  <th className="py-1.5 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {bill.lineItems.map((line, idx) => (
                  <tr key={`${line.orderId}-${idx}`}>
                    <td className="py-2 pr-2">
                      <div className="font-medium text-stone-900">{line.name}</div>
                      {(line.variantName || line.addonsSummary) && (
                        <div className="text-[11px] text-stone-500">
                          {[line.variantName, line.addonsSummary].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </td>
                    <td className="py-2 text-right font-mono-tabular">{line.quantity}</td>
                    <td className="py-2 text-right font-mono-tabular">
                      {formatPaiseToINRFixed(line.unitPricePaise)}
                    </td>
                    <td className="py-2 text-right font-mono-tabular font-medium">
                      {formatPaiseToINRFixed(line.lineTotalPaise)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="mt-3 space-y-1 border-t border-dashed border-stone-300 pt-3 text-xs">
              <div className="flex justify-between">
                <span className="text-stone-600">Subtotal</span>
                <span className="font-mono-tabular">{formatPaiseToINRFixed(bill.subtotalPaise)}</span>
              </div>
              {bill.discountPaise > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Discount {bill.discountReason ? `(${bill.discountReason})` : ''}</span>
                  <span className="font-mono-tabular">
                    -{formatPaiseToINRFixed(bill.discountPaise)}
                  </span>
                </div>
              )}
              {bill.serviceChargePaise > 0 && (
                <div className="flex justify-between">
                  <span className="text-stone-600">
                    {bill.serviceChargeLabel || 'Service Charge'}
                  </span>
                  <span className="font-mono-tabular">
                    {formatPaiseToINRFixed(bill.serviceChargePaise)}
                  </span>
                </div>
              )}
              {bill.taxLines.map((t) => (
                <div key={t.taxRuleId} className="flex justify-between text-stone-600">
                  <span>
                    {t.name} ({(t.rateBasisPoints / 100).toFixed(2)}%
                    {t.inclusive ? ' Incl.' : ''})
                  </span>
                  <span className="font-mono-tabular">{formatPaiseToINRFixed(t.taxAmountPaise)}</span>
                </div>
              ))}
              <div className="flex justify-between border-t border-stone-300 pt-2 text-base font-bold text-stone-900">
                <span>Grand Total</span>
                <span className="font-mono-tabular">{formatPaiseToINRFixed(bill.grandTotalPaise)}</span>
              </div>
            </div>

            <div className="mt-4 border-t border-dashed border-stone-300 pt-3 text-center text-xs text-stone-600">
              {settledPayment ? (
                <p className="font-semibold text-emerald-800">
                  PAID via{' '}
                  {settledPayment.method === 'CASH'
                    ? 'CASH'
                    : settledPayment.method === 'UPI_QR'
                      ? 'DIRECT UPI'
                      : 'CARD / POS'}{' '}
                  · Ref: {settledPayment.referenceNote || settledPayment.id}
                </p>
              ) : (
                <p className="font-medium text-amber-800">Status: {bill.status} · Payment Pending</p>
              )}
              <p className="mt-2">{bill.restaurantSnapshot.invoiceFooter}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
