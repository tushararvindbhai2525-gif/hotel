import { useCallback, useEffect, useState } from 'react';
import { Download, Printer, RefreshCw } from 'lucide-react';
import { apiFetch, getStaffToken, useStaffAuth } from '../../lib/api';
import { formatPaiseToINRFixed } from '../../shared/billing';
import { ReportSummary } from '../../shared/types';
import { useToast } from '../../components/ui/ToastProvider';
import { AdminLayout } from './AdminLayout';

export function AdminReportsView() {
  const { staff } = useStaffAuth();
  const { showToast } = useToast();

  const todayStr = new Date().toISOString().slice(0, 10);
  const thirtyDaysAgoStr = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);

  const [fromDate, setFromDate] = useState(thirtyDaysAgoStr);
  const [toDate, setToDate] = useState(todayStr);
  const [report, setReport] = useState<ReportSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const fromIso = new Date(`${fromDate}T00:00:00`).toISOString();
      const toIso = new Date(`${toDate}T23:59:59`).toISOString();
      const res = await apiFetch<{ report: ReportSummary }>(
        `/api/admin/reports?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}`,
      );
      setReport(res.report);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to generate report.', 'error');
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate, showToast]);

  useEffect(() => {
    if (staff) void loadReport();
  }, [staff, loadReport]);

  const applyPreset = (days: number) => {
    const end = new Date();
    const start = days === 0 ? end : new Date(end.getTime() - days * 86400_000);
    setFromDate(start.toISOString().slice(0, 10));
    setToDate(end.toISOString().slice(0, 10));
  };

  const handleDownloadCsv = async () => {
    try {
      const fromIso = new Date(`${fromDate}T00:00:00`).toISOString();
      const toIso = new Date(`${toDate}T23:59:59`).toISOString();
      const token = getStaffToken();
      const res = await fetch(
        `/api/admin/reports?format=csv&from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}`,
        {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          credentials: 'include',
        },
      );
      if (!res.ok) throw new Error('Unable to export CSV report.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `sales-report-${fromDate}-to-${toDate}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      showToast('CSV report downloaded.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Export failed.', 'error');
    }
  };

  return (
    <AdminLayout title="Reports & Export">
      <div className="space-y-6">
        {/* Controls */}
        <div className="no-print flex flex-wrap items-end justify-between gap-4 rounded-xl border border-[#E5E2DC] bg-white p-4">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-[11px] font-medium text-stone-500 mb-1">From</label>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-stone-500 mb-1">To</label>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-mono-tabular"
              />
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => applyPreset(0)}
                className="rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => applyPreset(7)}
                className="rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
              >
                7 Days
              </button>
              <button
                type="button"
                onClick={() => applyPreset(30)}
                className="rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
              >
                30 Days
              </button>
              <button
                type="button"
                onClick={() => void loadReport()}
                aria-label="Refresh report"
                className="rounded-lg border border-stone-200 p-1.5 text-stone-700 hover:bg-stone-100"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleDownloadCsv()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-100"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#C2410C] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#9A3412]"
            >
              <Printer className="h-3.5 w-3.5" />
              Print / Save PDF
            </button>
          </div>
        </div>

        {loading || !report ? (
          <div className="h-72 animate-pulse rounded-xl border border-[#E5E2DC] bg-white" />
        ) : (
          <div className="space-y-6">
            {/* Summary Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-xl border border-[#E5E2DC] bg-white p-4">
                <p className="text-xs text-stone-500">Total Collected Income (Live)</p>
                <p className="mt-1 font-mono-tabular text-2xl font-bold text-stone-900">
                  {formatPaiseToINRFixed(report.totalCollectedIncomePaise)}
                </p>
                <p className="mt-1 text-[11px] text-stone-500">
                  Cash {formatPaiseToINRFixed(report.cashCollectedPaise)} · UPI/Card{' '}
                  {formatPaiseToINRFixed(report.digitalCollectedPaise)}
                </p>
              </div>
              <div className="rounded-xl border border-[#E5E2DC] bg-white p-4">
                <p className="text-xs text-stone-500">Gross Bill Value</p>
                <p className="mt-1 font-mono-tabular text-2xl font-bold text-stone-900">
                  {formatPaiseToINRFixed(report.grossBillValuePaise)}
                </p>
                <p className="mt-1 text-[11px] text-stone-500">
                  {report.billsIssuedCount} issued · {report.billsPaidCount} paid
                </p>
              </div>
              <div className="rounded-xl border border-[#E5E2DC] bg-white p-4">
                <p className="text-xs text-stone-500">Net Collections (After Refunds)</p>
                <p className="mt-1 font-mono-tabular text-2xl font-bold text-emerald-800">
                  {formatPaiseToINRFixed(report.netCollectionsPaise)}
                </p>
                <p className="mt-1 text-[11px] text-stone-500">
                  Refunds: {formatPaiseToINRFixed(report.refundsPaise)} · Discounts:{' '}
                  {formatPaiseToINRFixed(report.discountsPaise)}
                </p>
              </div>
              <div className="rounded-xl border border-[#E5E2DC] bg-white p-4">
                <p className="text-xs text-stone-500">Pending Settlement</p>
                <p className="mt-1 font-mono-tabular text-2xl font-bold text-amber-800">
                  {formatPaiseToINRFixed(report.pendingBillAmountPaise)}
                </p>
                <p className="mt-1 text-[11px] text-stone-500">
                  Avg Bill {formatPaiseToINRFixed(report.averageBillValuePaise)}
                </p>
              </div>
            </div>

            {/* Tax Breakdown & Top Items */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <section className="rounded-xl border border-[#E5E2DC] bg-white overflow-hidden">
                <div className="border-b border-stone-200 px-5 py-3.5">
                  <h2 className="text-sm font-semibold text-stone-900">Tax & Charge Summary</h2>
                </div>
                <div className="p-5 space-y-2.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-stone-600">Service Charges</span>
                    <span className="font-mono-tabular font-semibold">
                      {formatPaiseToINRFixed(report.serviceChargesPaise)}
                    </span>
                  </div>
                  {report.taxBreakdown.length === 0 ? (
                    <p className="text-stone-500">No taxes recorded in this period.</p>
                  ) : (
                    report.taxBreakdown.map((tax) => (
                      <div key={tax.name} className="flex justify-between">
                        <span className="text-stone-600">{tax.name}</span>
                        <span className="font-mono-tabular font-semibold">
                          {formatPaiseToINRFixed(tax.amountPaise)}
                        </span>
                      </div>
                    ))
                  )}
                  <div className="flex justify-between border-t border-stone-200 pt-2.5 font-semibold text-stone-900">
                    <span>Total Tax Collected / Billed</span>
                    <span className="font-mono-tabular">
                      {formatPaiseToINRFixed(report.taxTotalPaise)}
                    </span>
                  </div>
                </div>
              </section>

              <section className="rounded-xl border border-[#E5E2DC] bg-white overflow-hidden">
                <div className="border-b border-stone-200 px-5 py-3.5">
                  <h2 className="text-sm font-semibold text-stone-900">Top Selling Dishes</h2>
                </div>
                {report.topItems.length === 0 ? (
                  <div className="p-6 text-center text-xs text-stone-500">No items sold yet.</div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-stone-200 bg-stone-50 text-stone-500">
                      <tr>
                        <th className="px-5 py-2 font-medium">Item</th>
                        <th className="px-5 py-2 text-right font-medium">Qty</th>
                        <th className="px-5 py-2 text-right font-medium">Sales</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {report.topItems.map((it) => (
                        <tr key={it.name}>
                          <td className="px-5 py-2.5 font-medium text-stone-900">{it.name}</td>
                          <td className="px-5 py-2.5 text-right font-mono-tabular">{it.quantity}</td>
                          <td className="px-5 py-2.5 text-right font-mono-tabular font-semibold">
                            {formatPaiseToINRFixed(it.revenuePaise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            </div>

            {/* Daily Series */}
            <section className="rounded-xl border border-[#E5E2DC] bg-white overflow-hidden">
              <div className="border-b border-stone-200 px-5 py-3.5">
                <h2 className="text-sm font-semibold text-stone-900">Daily Breakdown</h2>
              </div>
              {report.dailySeries.length === 0 ? (
                <div className="p-8 text-center text-xs text-stone-500">
                  No activity recorded in this date window.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-stone-200 bg-stone-50 text-stone-500">
                      <tr>
                        <th className="px-5 py-2.5 font-medium">Date</th>
                        <th className="px-5 py-2.5 text-right font-medium">Orders</th>
                        <th className="px-5 py-2.5 text-right font-medium">Gross Bill Value</th>
                        <th className="px-5 py-2.5 text-right font-medium">Collected Income</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {report.dailySeries.map((day) => (
                        <tr key={day.date}>
                          <td className="px-5 py-2.5 font-mono-tabular font-medium text-stone-900">
                            {day.date}
                          </td>
                          <td className="px-5 py-2.5 text-right font-mono-tabular">
                            {day.ordersCount}
                          </td>
                          <td className="px-5 py-2.5 text-right font-mono-tabular">
                            {formatPaiseToINRFixed(day.grossPaise)}
                          </td>
                          <td className="px-5 py-2.5 text-right font-mono-tabular font-semibold text-emerald-800">
                            {formatPaiseToINRFixed(day.collectedPaise)}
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
      </div>
    </AdminLayout>
  );
}
