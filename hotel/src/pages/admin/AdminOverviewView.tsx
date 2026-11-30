import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { HelpCircle, Plus, QrCode, RefreshCw } from 'lucide-react';
import { apiFetch, useRealtimeStream, useStaffAuth } from '../../lib/api';
import { formatPaiseToINRFixed } from '../../shared/billing';
import { Restaurant, StaffRole } from '../../shared/types';
import { useToast } from '../../components/ui/ToastProvider';
import { AdminLayout } from './AdminLayout';

interface DashboardTableSummary {
  id: string;
  tableNumber: string;
  displayName: string;
  capacity: number;
  section: string;
  active: boolean;
  occupied: boolean;
  sessionStatus: string | null;
}

interface DashboardResponse {
  metrics: {
    ordersCount: number;
    cancelledOrVoidedOrdersCount: number;
    openSessionsCount: number;
    billRequestsWaitingCount: number;
    billsPendingPaymentCount: number;
    grossBillValuePaise: number;
    collectedIncomePaise: number;
    digitalCollectedPaise: number;
    cashCollectedPaise: number;
    pendingCashPaise: number;
    refundsPaise: number;
  };
  bestSellers: Array<{ name: string; quantity: number; revenuePaise: number }>;
  tables: DashboardTableSummary[];
  restaurant: Restaurant;
}

export function AdminOverviewView() {
  const { staff } = useStaffAuth();
  const { showToast } = useToast();
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [datePreset, setDatePreset] = useState<'TODAY' | 'WEEK' | 'MONTH'>('TODAY');
  const [showAddTable, setShowAddTable] = useState(false);
  const [newTable, setNewTable] = useState({
    tableNumber: '',
    displayName: '',
    capacity: 4,
    section: 'Main Hall',
  });
  const [savingTable, setSavingTable] = useState(false);
  const [tableError, setTableError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    const now = new Date();
    let from = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
    if (datePreset === 'WEEK') {
      from = new Date(now.getTime() - 7 * 86400_000).toISOString();
    } else if (datePreset === 'MONTH') {
      from = new Date(now.getTime() - 30 * 86400_000).toISOString();
    }
    try {
      const res = await apiFetch<DashboardResponse>(
        `/api/admin/dashboard?from=${encodeURIComponent(from)}`,
      );
      setData(res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load dashboard.', 'error');
    } finally {
      setLoading(false);
    }
  }, [datePreset, showToast]);

  useEffect(() => {
    if (staff) void loadDashboard();
  }, [staff, loadDashboard]);

  const handleRealtime = useCallback(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const { connected } = useRealtimeStream({
    enabled: Boolean(staff),
    scope: 'staff',
    onEvent: handleRealtime,
  });

  const handleQuickAddTable = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = newTable.tableNumber.trim();
    if (!cleanCode) {
      setTableError('Table code is required.');
      return;
    }
    setSavingTable(true);
    setTableError(null);
    const safeCapacity =
      Number.isFinite(Number(newTable.capacity)) && Number(newTable.capacity) >= 1
        ? Math.min(50, Math.round(Number(newTable.capacity)))
        : 4;
    try {
      await apiFetch('/api/admin/tables', {
        method: 'POST',
        body: JSON.stringify({
          tableNumber: cleanCode,
          displayName: newTable.displayName.trim() || `Table ${cleanCode}`,
          capacity: safeCapacity,
          section: newTable.section.trim() || 'Main Hall',
        }),
      });
      setShowAddTable(false);
      setNewTable({ tableNumber: '', displayName: '', capacity: 4, section: 'Main Hall' });
      await loadDashboard();
      showToast('Table created with unique QR code.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create table.';
      setTableError(msg);
      showToast(msg, 'error');
    } finally {
      setSavingTable(false);
    }
  };

  const canManageTables = staff?.role === StaffRole.OWNER || staff?.role === StaffRole.MANAGER;

  const kpiCard = (label: string, value: string, helpText: string, sub?: string) => (
    <div className="rounded-xl border border-[#E5E2DC] bg-white p-4 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-stone-500">{label}</span>
        <span title={helpText} className="text-stone-400 cursor-help" aria-label={helpText}>
          <HelpCircle className="h-3.5 w-3.5" />
        </span>
      </div>
      <p className="font-mono-tabular text-2xl font-bold text-stone-900">{value}</p>
      {sub && <p className="text-[11px] text-stone-500">{sub}</p>}
    </div>
  );

  return (
    <AdminLayout title="Overview" realtimeConnected={connected}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold text-stone-900">
              Restaurant Operations Overview
            </h1>
            <p className="text-xs text-stone-600">
              Gross bill value, verified collections, and pending settlements separated for accurate accounting.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-lg border border-[#E5E2DC] bg-white p-0.5">
              {(['TODAY', 'WEEK', 'MONTH'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setDatePreset(preset)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    datePreset === preset
                      ? 'bg-stone-900 text-white'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {preset === 'TODAY' ? 'Today' : preset === 'WEEK' ? '7 Days' : '30 Days'}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void loadDashboard()}
              aria-label="Refresh overview"
              className="rounded-lg border border-stone-300 bg-white p-2 text-stone-700 hover:bg-stone-100"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        </div>

        {loading || !data ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
              <div key={n} className="h-24 animate-pulse rounded-xl bg-white border border-[#E5E2DC]" />
            ))}
          </div>
        ) : (
          <>
            {/* Financial Metrics */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {kpiCard(
                'Collected Income (Net)',
                formatPaiseToINRFixed(data.metrics.collectedIncomePaise),
                'Staff-confirmed Cash + Direct UPI / Card POS receipts minus refunds. Excludes unsettled bills.',
                `Cash ${formatPaiseToINRFixed(data.metrics.cashCollectedPaise)} · UPI/Card ${formatPaiseToINRFixed(data.metrics.digitalCollectedPaise)}`,
              )}
              {kpiCard(
                'Gross Bill Value',
                formatPaiseToINRFixed(data.metrics.grossBillValuePaise),
                'Total value of all non-voided bills issued in the selected period, before refunds or pending status.',
                `${data.metrics.billsPendingPaymentCount} bills awaiting payment`,
              )}
              {kpiCard(
                'Pending Settlement',
                formatPaiseToINRFixed(data.metrics.pendingCashPaise),
                'Issued bills not yet confirmed paid by staff. Excluded from Collected Income until settled.',
                'All pending tables',
              )}
              {kpiCard(
                'Refunds',
                formatPaiseToINRFixed(data.metrics.refundsPaise),
                'Total refunded amounts deducted from net collections.',
                `${data.metrics.cancelledOrVoidedOrdersCount} cancelled/voided orders`,
              )}
            </div>

            {/* Operational Metrics */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {kpiCard(
                'Orders in Period',
                String(data.metrics.ordersCount),
                'Total customer and staff orders placed in the selected window.',
              )}
              {kpiCard(
                'Open Table Sessions',
                String(data.metrics.openSessionsCount),
                'Currently active dine-in table visits not yet closed.',
              )}
              {kpiCard(
                'Bill Requests Waiting',
                String(data.metrics.billRequestsWaitingCount),
                'Active guest bill requests awaiting waiter issuance.',
              )}
              {kpiCard(
                'Bills Pending Payment',
                String(data.metrics.billsPendingPaymentCount),
                'Final bills issued to tables that have not yet settled.',
              )}
            </div>

            {/* Table Management Section */}
            {canManageTables && (
              <section className="rounded-xl border border-[#E5E2DC] bg-white overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 px-5 py-3.5">
                  <div>
                    <h2 className="font-sans text-sm font-semibold text-stone-900">
                      Table Management
                    </h2>
                    <p className="text-[11px] text-stone-500">
                      {data.tables.length} tables configured ·{' '}
                      {data.tables.filter((t) => t.active).length} active ·{' '}
                      {data.tables.filter((t) => t.occupied).length} in session
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setTableError(null);
                        setShowAddTable(true);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#C2410C] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#9A3412]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Table
                    </button>
                    <Link
                      to="/admin/tables"
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-stone-800 hover:bg-stone-50"
                    >
                      <QrCode className="h-3.5 w-3.5" />
                      Manage Tables &amp; QR →
                    </Link>
                  </div>
                </div>
                {data.tables.length === 0 ? (
                  <div className="p-8 text-center text-xs text-stone-500">
                    No dining tables configured yet. Click &ldquo;Add Table&rdquo; to create your first table and QR code.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 p-4">
                    {data.tables.map((t) => (
                      <Link
                        key={t.id}
                        to="/admin/tables"
                        className="rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] p-3 hover:border-[#C2410C] transition-colors space-y-1"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono-tabular text-xs font-bold text-[#C2410C]">
                            {t.tableNumber}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              !t.active
                                ? 'bg-stone-200 text-stone-600'
                                : t.occupied
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {!t.active ? 'Inactive' : t.occupied ? 'In Session' : 'Available'}
                          </span>
                        </div>
                        <p className="text-xs font-medium text-stone-900 truncate">{t.displayName}</p>
                        <p className="text-[11px] text-stone-500">
                          {t.section} · {t.capacity} seats
                        </p>
                      </Link>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* Best Sellers */}
            <section className="rounded-xl border border-[#E5E2DC] bg-white overflow-hidden">
              <div className="flex items-center justify-between border-b border-stone-200 px-5 py-3.5">
                <h2 className="font-sans text-sm font-semibold text-stone-900">
                  Best-Selling Dishes
                </h2>
                <Link
                  to="/admin/reports"
                  className="text-xs font-semibold text-[#C2410C] hover:underline"
                >
                  Full Sales Report →
                </Link>
              </div>
              {data.bestSellers.length === 0 ? (
                <div className="p-8 text-center text-xs text-stone-500">
                  No dish sales recorded in this date range yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-stone-200 bg-stone-50 text-stone-500">
                      <tr>
                        <th className="px-5 py-2.5 font-medium">Dish Name</th>
                        <th className="px-5 py-2.5 text-right font-medium">Qty Sold</th>
                        <th className="px-5 py-2.5 text-right font-medium">Gross Item Sales</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {data.bestSellers.map((row) => (
                        <tr key={row.name} className="hover:bg-stone-50">
                          <td className="px-5 py-3 font-medium text-stone-900">{row.name}</td>
                          <td className="px-5 py-3 text-right font-mono-tabular">{row.quantity}</td>
                          <td className="px-5 py-3 text-right font-mono-tabular font-semibold">
                            {formatPaiseToINRFixed(row.revenuePaise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {showAddTable && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add restaurant table"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <form
            onSubmit={handleQuickAddTable}
            className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 space-y-4 shadow-2xl"
          >
            <h2 className="font-display text-lg font-semibold text-stone-900">Add Table</h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Table Code *
                </label>
                <input
                  type="text"
                  required
                  placeholder="T07"
                  value={newTable.tableNumber}
                  onChange={(e) => setNewTable({ ...newTable, tableNumber: e.target.value })}
                  className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Seats</label>
                <input
                  type="number"
                  min="1"
                  max="50"
                  value={newTable.capacity || ''}
                  onChange={(e) =>
                    setNewTable({
                      ...newTable,
                      capacity: e.target.value === '' ? 0 : Number(e.target.value),
                    })
                  }
                  className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">Display Name</label>
              <input
                type="text"
                placeholder="Table 07 · Patio (optional)"
                value={newTable.displayName}
                onChange={(e) => setNewTable({ ...newTable, displayName: e.target.value })}
                className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">Section</label>
              <input
                type="text"
                placeholder="Main Hall"
                value={newTable.section}
                onChange={(e) => setNewTable({ ...newTable, section: e.target.value })}
                className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
              />
            </div>
            {tableError && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800"
              >
                {tableError}
              </div>
            )}
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={savingTable}
                className="flex-1 min-h-[42px] rounded-xl bg-[#C2410C] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {savingTable ? 'Creating...' : 'Create Table & QR'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAddTable(false);
                  setTableError(null);
                }}
                className="min-h-[42px] rounded-xl border border-stone-300 px-4 py-2 text-xs font-semibold text-stone-700"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}
    </AdminLayout>
  );
}
