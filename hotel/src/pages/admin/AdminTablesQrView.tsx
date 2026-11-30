import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Edit2,
  ExternalLink,
  KeyRound,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { apiFetch, useRealtimeStream, useStaffAuth } from '../../lib/api';
import {
  Restaurant,
  StaffOverrideCode,
  TableRecord,
  TableSession,
  TableSessionStatus,
} from '../../shared/types';
import { useToast } from '../../components/ui/ToastProvider';
import { AdminLayout } from './AdminLayout';

export function AdminTablesQrView() {
  const { staff } = useStaffAuth();
  const { showToast } = useToast();

  const [tables, setTables] = useState<TableRecord[]>([]);
  const [sessions, setSessions] = useState<TableSession[]>([]);
  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);

  const [loading, setLoading] = useState(true);
  const [selectedSection, setSelectedSection] = useState<string>('ALL');

  const [showNew, setShowNew] = useState(false);
  const [newTable, setNewTable] = useState({
    tableNumber: '',
    displayName: '',
    capacity: 4,
    section: 'Main Hall',
  });
  const [creatingTable, setCreatingTable] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [editTarget, setEditTarget] = useState<TableRecord | null>(null);
  const [editForm, setEditForm] = useState({
    displayName: '',
    capacity: 4,
    section: 'Main Hall',
    active: true,
  });
  const [savingEdit, setSavingEdit] = useState(false);

  const [overrideCode, setOverrideCode] = useState<StaffOverrideCode | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TableRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [closingSessionId, setClosingSessionId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const res = await apiFetch<{
        tables: TableRecord[];
        sessions: TableSession[];
        restaurant: Restaurant;
      }>('/api/staff/tables-overview');
      setTables(res.tables);
      setSessions(res.sessions);
      setRestaurant(res.restaurant);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load tables.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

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

  const sections = useMemo(() => Array.from(new Set(tables.map((t) => t.section))), [tables]);

  const filteredTables = useMemo(() => {
    if (selectedSection === 'ALL') return tables;
    return tables.filter((t) => t.section === selectedSection);
  }, [tables, selectedSection]);

  const occupiedIds = useMemo(() => new Set(sessions.map((s) => s.tableId)), [sessions]);
  const sessionByTableId = useMemo(
    () => new Map(sessions.map((s) => [s.tableId, s])),
    [sessions],
  );

  const getRelativeTablePath = (table: TableRecord) => {
    const slug = restaurant?.slug || 'saffron-ember';
    return `/r/${encodeURIComponent(slug)}/t/${encodeURIComponent(table.tableNumber)}?k=${encodeURIComponent(
      table.qrPreviewToken,
    )}`;
  };

  const handleCreateTable = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = newTable.tableNumber.trim();
    if (!cleanCode) {
      setCreateError('Table code is required.');
      return;
    }
    setCreatingTable(true);
    setCreateError(null);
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
      setShowNew(false);
      setNewTable({ tableNumber: '', displayName: '', capacity: 4, section: 'Main Hall' });
      await loadData();
      showToast('Table created successfully.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create table.';
      setCreateError(msg);
      showToast(msg, 'error');
    } finally {
      setCreatingTable(false);
    }
  };

  const openEditModal = (table: TableRecord) => {
    setEditTarget(table);
    setEditForm({
      displayName: table.displayName,
      capacity: table.capacity,
      section: table.section,
      active: table.active,
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setSavingEdit(true);
    try {
      await apiFetch(`/api/admin/tables/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify(editForm),
      });
      const updatedNum = editTarget.tableNumber;
      setEditTarget(null);
      await loadData();
      showToast(`Table ${updatedNum} details updated.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update table.', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleActive = async (table: TableRecord) => {
    try {
      await apiFetch(`/api/admin/tables/${table.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !table.active }),
      });
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update table.', 'error');
    }
  };

  const handleCloseTableSession = async (session: TableSession, tableNumber: string) => {
    setClosingSessionId(session.id);
    try {
      const res = await apiFetch<{ deletedOrdersCount?: number }>(
        `/api/staff/sessions/${session.id}/close`,
        {
          method: 'POST',
          body: JSON.stringify({}),
        },
      );
      await loadData();
      const deletedCount = res.deletedOrdersCount ?? 0;
      showToast(
        deletedCount > 0
          ? `Table ${tableNumber} closed and cleared ${deletedCount} customer order(s).`
          : `Table ${tableNumber} closed and marked available.`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to close table.', 'error');
    } finally {
      setClosingSessionId(null);
    }
  };

  const handleIssueOverride = async (tableId: string) => {
    try {
      const res = await apiFetch<{ overrideCode: StaffOverrideCode }>(
        `/api/staff/tables/${tableId}/location-override`,
        { method: 'POST' },
      );
      setOverrideCode(res.overrideCode);
      showToast(`1-time GPS override code issued for ${res.overrideCode.tableNumberSnapshot}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not issue override code.', 'error');
    }
  };

  const handleDeleteTable = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await apiFetch(`/api/admin/tables/${deleteTarget.id}`, { method: 'DELETE' });
      const num = deleteTarget.tableNumber;
      setDeleteTarget(null);
      await loadData();
      showToast(`Table ${num} deleted.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cannot delete table with active session.';
      setDeleteError(msg);
      showToast(msg, 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AdminLayout title="Table Management" realtimeConnected={connected}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold text-stone-900">
              Table Management
            </h1>
            <p className="text-xs text-stone-600">
              Add, edit, activate, or delete restaurant dining tables and monitor active table visits.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadData()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => {
                setCreateError(null);
                setShowNew(true);
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#C2410C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#9A3412] shadow-sm"
            >
              <Plus className="h-4 w-4" />
              Add Table
            </button>
          </div>
        </div>

        {/* Table Metrics Summary */}
        {!loading && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="rounded-xl border border-[#E5E2DC] bg-white p-3.5">
              <p className="text-[11px] font-medium text-stone-500">Total Tables</p>
              <p className="font-mono-tabular text-xl font-bold text-stone-900">{tables.length}</p>
            </div>
            <div className="rounded-xl border border-[#E5E2DC] bg-white p-3.5">
              <p className="text-[11px] font-medium text-stone-500">Active Tables</p>
              <p className="font-mono-tabular text-xl font-bold text-emerald-700">
                {tables.filter((t) => t.active).length}
              </p>
            </div>
            <div className="rounded-xl border border-[#E5E2DC] bg-white p-3.5">
              <p className="text-[11px] font-medium text-stone-500">Occupied Now</p>
              <p className="font-mono-tabular text-xl font-bold text-amber-700">
                {tables.filter((t) => occupiedIds.has(t.id)).length}
              </p>
            </div>
            <div className="rounded-xl border border-[#E5E2DC] bg-white p-3.5">
              <p className="text-[11px] font-medium text-stone-500">Available</p>
              <p className="font-mono-tabular text-xl font-bold text-emerald-700">
                {tables.filter((t) => t.active && !occupiedIds.has(t.id)).length}
              </p>
            </div>
          </div>
        )}

        {/* Section Filter Tabs */}
        {!loading && sections.length > 1 && (
          <div className="no-print flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedSection('ALL')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                selectedSection === 'ALL'
                  ? 'bg-stone-900 text-white'
                  : 'border border-[#E5E2DC] bg-white text-stone-700 hover:bg-stone-50'
              }`}
            >
              All Sections ({tables.length})
            </button>
            {sections.map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => setSelectedSection(sec)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  selectedSection === sec
                    ? 'bg-[#C2410C] text-white'
                    : 'border border-[#E5E2DC] bg-white text-stone-700 hover:bg-stone-50'
                }`}
              >
                {sec} ({tables.filter((t) => t.section === sec).length})
              </button>
            ))}
          </div>
        )}

        {overrideCode && (
          <div className="no-print rounded-xl border border-stone-300 bg-white p-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <KeyRound className="h-5 w-5 text-[#C2410C]" />
              <div>
                <p className="text-xs text-stone-600">
                  1-Time GPS Override Code for {overrideCode.tableNumberSnapshot} (valid 5 min):
                </p>
                <p className="font-mono-tabular text-xl font-bold tracking-widest">
                  {overrideCode.code}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOverrideCode(null)}
              className="text-xs font-medium text-stone-500 underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {loading ? (
          <div className="h-56 animate-pulse rounded-xl bg-white border border-[#E5E2DC]" />
        ) : tables.length === 0 ? (
          <div className="rounded-2xl border border-[#E5E2DC] bg-white p-10 text-center space-y-3">
            <p className="text-sm font-medium text-stone-700">
              No dining tables configured yet.
            </p>
            <p className="text-xs text-stone-500">
              Add a table to manage dine-in seating.
            </p>
            <button
              type="button"
              onClick={() => {
                setCreateError(null);
                setShowNew(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#C2410C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#9A3412]"
            >
              <Plus className="h-4 w-4" />
              Add Table
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredTables.map((table) => {
              const relativePath = getRelativeTablePath(table);
              const activeSession = sessionByTableId.get(table.id);
              const isOccupied = occupiedIds.has(table.id);
              const isPaidReadyToClose =
                activeSession?.status === TableSessionStatus.PAID_AWAITING_CLOSE;
              return (
                <div
                  key={table.id}
                  className="rounded-2xl border border-[#E5E2DC] bg-white p-5 flex flex-col justify-between space-y-4 break-inside-avoid"
                >
                  <div className="space-y-2 text-left">
                    <div className="no-print flex items-center justify-between text-[11px]">
                      <span className="font-medium text-stone-500">{table.section}</span>
                      <span
                        className={`rounded px-2 py-0.5 font-semibold border ${
                          isPaidReadyToClose
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                            : isOccupied
                              ? 'border-amber-200 bg-amber-50 text-amber-800'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        }`}
                      >
                        {isPaidReadyToClose
                          ? 'Paid · Ready to Close'
                          : isOccupied
                            ? 'In Session'
                            : 'Available'}
                      </span>
                    </div>
                    <div>
                      <p className="font-display text-lg font-bold text-stone-900">
                        {restaurant?.name || 'Restaurant'}
                      </p>
                      <p className="font-mono-tabular text-sm font-semibold text-[#C2410C]">
                        Table {table.tableNumber}
                      </p>
                      <p className="text-xs text-stone-500">
                        {table.displayName} · Seats {table.capacity}
                      </p>
                    </div>
                  </div>

                  <div className="no-print w-full space-y-2 pt-2 border-t border-stone-100">
                    {isPaidReadyToClose && activeSession && (
                      <button
                        type="button"
                        disabled={closingSessionId === activeSession.id}
                        onClick={() => void handleCloseTableSession(activeSession, table.tableNumber)}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-stone-900 px-3 py-2 text-xs font-semibold text-white hover:bg-stone-800 transition-colors disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {closingSessionId === activeSession.id
                          ? 'Closing Table...'
                          : 'Close Table & Clear Orders'}
                      </button>
                    )}
                    <div className="flex items-center gap-2">
                      <Link
                        to={relativePath}
                        className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-800 hover:bg-stone-50"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Open Menu
                      </Link>
                      <button
                        type="button"
                        aria-label={`Edit Table ${table.tableNumber}`}
                        onClick={() => openEditModal(table)}
                        className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-medium text-stone-800 hover:bg-stone-100"
                      >
                        <Edit2 className="h-3.5 w-3.5" />
                        Edit
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleToggleActive(table)}
                        className={`flex-1 rounded-lg px-2.5 py-1.5 text-xs font-medium border ${
                          table.active
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : 'border-red-200 bg-red-50 text-red-700'
                        }`}
                      >
                        {table.active ? 'Active' : 'Inactive'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleIssueOverride(table.id)}
                        className="flex-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
                      >
                        GPS Code
                      </button>
                    </div>
                    <button
                      type="button"
                      aria-label={`Delete Table ${table.tableNumber}`}
                      onClick={() => {
                        setDeleteError(null);
                        setDeleteTarget(table);
                      }}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50/70 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete Table
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {showNew && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add restaurant table"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <form
            onSubmit={handleCreateTable}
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
            {createError && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800"
              >
                {createError}
              </div>
            )}
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={creatingTable}
                className="flex-1 min-h-[42px] rounded-xl bg-[#C2410C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#9A3412] disabled:opacity-50"
              >
                {creatingTable ? 'Creating...' : 'Create Table'}
              </button>
              <button
                type="button"
                disabled={creatingTable}
                onClick={() => {
                  setShowNew(false);
                  setCreateError(null);
                }}
                className="min-h-[42px] rounded-xl border border-stone-300 px-4 py-2 text-xs font-semibold text-stone-700"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {editTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Edit Table ${editTarget.tableNumber}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 space-y-4 shadow-2xl"
          >
            <h2 className="font-display text-lg font-semibold text-stone-900">
              Edit Table {editTarget.tableNumber}
            </h2>
            <div>
              <label htmlFor="edit-table-name" className="block text-xs font-medium text-stone-700 mb-1">
                Display Name *
              </label>
              <input
                id="edit-table-name"
                type="text"
                required
                value={editForm.displayName}
                onChange={(e) => setEditForm({ ...editForm, displayName: e.target.value })}
                className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="edit-table-section" className="block text-xs font-medium text-stone-700 mb-1">
                  Section *
                </label>
                <input
                  id="edit-table-section"
                  type="text"
                  required
                  value={editForm.section}
                  onChange={(e) => setEditForm({ ...editForm, section: e.target.value })}
                  className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="edit-table-seats" className="block text-xs font-medium text-stone-700 mb-1">Seats *</label>
                <input
                  id="edit-table-seats"
                  type="number"
                  required
                  min="1"
                  max="50"
                  value={editForm.capacity}
                  onChange={(e) =>
                    setEditForm({ ...editForm, capacity: Number(e.target.value) || 4 })
                  }
                  className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="flex items-center gap-2 pt-2">
              <input
                id="edit-table-active"
                type="checkbox"
                checked={editForm.active}
                onChange={(e) => setEditForm({ ...editForm, active: e.target.checked })}
                className="h-4 w-4 rounded border-stone-300 text-[#C2410C]"
              />
              <label htmlFor="edit-table-active" className="text-xs font-medium text-stone-700">
                Table active for ordering
              </label>
            </div>
            <div className="flex items-center gap-2 pt-2">
              <button
                type="submit"
                disabled={savingEdit}
                className="flex-1 min-h-[42px] rounded-xl bg-[#C2410C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#9A3412]"
              >
                {savingEdit ? 'Saving...' : 'Save Changes'}
              </button>
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => setEditTarget(null)}
                className="min-h-[42px] rounded-xl border border-stone-300 px-4 py-2 text-xs font-semibold text-stone-700"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Delete table confirmation"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-sm rounded-2xl border border-stone-200 bg-white p-6 space-y-4 shadow-2xl text-center">
            <AlertTriangle className="mx-auto h-10 w-10 text-red-600" />
            <h2 className="font-display text-lg font-semibold text-stone-900">
              Delete Table {deleteTarget.tableNumber}?
            </h2>
            <p className="text-xs text-stone-600">
              This will remove Table {deleteTarget.tableNumber} from table management.
            </p>
            {deleteError && (
              <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                {deleteError}
              </div>
            )}
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleDeleteTable()}
                className="flex-1 min-h-[40px] rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deleting ? 'Deleting...' : 'Delete Table'}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteError(null);
                }}
                className="min-h-[40px] rounded-xl border border-stone-300 px-4 py-2 text-xs font-semibold text-stone-700"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
