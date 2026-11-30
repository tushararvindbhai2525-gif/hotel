import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Edit2, Plus, Trash2, UserPlus, X } from 'lucide-react';
import { apiFetch, useStaffAuth } from '../../lib/api';
import {
  AuditLogRecord,
  PublicStaffUser,
  Restaurant,
  StaffPermissions,
  StaffRole,
  TaxRule,
} from '../../shared/types';
import { useToast } from '../../components/ui/ToastProvider';
import { AdminLayout } from './AdminLayout';

type SettingsTab = 'STAFF' | 'SETTINGS' | 'AUDIT';

export function AdminStaffSettingsView({ initialTab }: { initialTab: SettingsTab }) {
  const { staff, refreshMe } = useStaffAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [members, setMembers] = useState<PublicStaffUser[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [restaurantForm, setRestaurantForm] = useState<Restaurant | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [showNewStaff, setShowNewStaff] = useState(false);
  const [newMember, setNewMember] = useState({
    displayName: '',
    email: '',
    phone: '',
    role: StaffRole.WAITER,
    password: '',
  });
  const [editingMember, setEditingMember] = useState<{
    id: string;
    displayName: string;
    email: string;
    phone: string;
    role: StaffRole;
    password: string;
    active: boolean;
    originalRole: StaffRole;
  } | null>(null);
  const [editStaffError, setEditStaffError] = useState<string | null>(null);
  const [deleteMemberTarget, setDeleteMemberTarget] = useState<PublicStaffUser | null>(null);
  const [deleteStaffError, setDeleteStaffError] = useState<string | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [staffRes, dashRes, auditRes] = await Promise.all([
        apiFetch<{ staff: PublicStaffUser[] }>('/api/admin/staff'),
        apiFetch<{ restaurant: Restaurant }>('/api/admin/dashboard'),
        apiFetch<{ logs: AuditLogRecord[] }>('/api/admin/audit-logs'),
      ]);
      setMembers(staffRes.staff);
      setRestaurantForm(dashRes.restaurant);
      setAuditLogs(auditRes.logs);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load settings.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (staff) void loadData();
  }, [staff, loadData]);

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/admin/staff', {
        method: 'POST',
        body: JSON.stringify(newMember),
      });
      showToast(`Added ${newMember.displayName} (${newMember.role}).`, 'success');
      setShowNewStaff(false);
      setNewMember({
        displayName: '',
        email: '',
        phone: '',
        role: StaffRole.WAITER,
        password: '',
      });
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to add staff member.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleMemberActive = async (member: PublicStaffUser) => {
    try {
      await apiFetch(`/api/admin/staff/${member.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !member.active }),
      });
      showToast(`${member.displayName} ${member.active ? 'deactivated' : 'activated'}.`, 'info');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update staff status.', 'error');
    }
  };

  const handleTogglePermission = async (
    member: PublicStaffUser,
    key: keyof StaffPermissions,
  ) => {
    try {
      await apiFetch(`/api/admin/staff/${member.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          permissions: {
            [key]: !member.permissions[key],
          },
        }),
      });
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update permission.', 'error');
    }
  };

  const canManageMember = (member: PublicStaffUser) =>
    staff?.role === StaffRole.OWNER ||
    (staff?.role === StaffRole.MANAGER && member.role !== StaffRole.OWNER);

  const openEditMember = (member: PublicStaffUser) => {
    setEditStaffError(null);
    setEditingMember({
      id: member.id,
      displayName: member.displayName,
      email: member.email,
      phone: member.phone || '',
      role: member.role,
      password: '',
      active: member.active,
      originalRole: member.role,
    });
  };

  const handleSaveEditMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMember) return;
    setSaving(true);
    setEditStaffError(null);
    try {
      const payload: Record<string, unknown> = {
        displayName: editingMember.displayName.trim(),
        email: editingMember.email.trim(),
        phone: editingMember.phone.trim(),
        role: editingMember.role,
        active: editingMember.active,
      };
      if (editingMember.password.trim()) {
        payload.password = editingMember.password.trim();
      }
      await apiFetch(`/api/admin/staff/${editingMember.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      if (editingMember.id === staff?.id) {
        await refreshMe();
      }
      showToast(`Updated ${editingMember.displayName}.`, 'success');
      setEditingMember(null);
      await loadData();
    } catch (err) {
      setEditStaffError(err instanceof Error ? err.message : 'Unable to update staff member.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteMember = async () => {
    if (!deleteMemberTarget) return;
    setSaving(true);
    setDeleteStaffError(null);
    try {
      await apiFetch(`/api/admin/staff/${deleteMemberTarget.id}`, {
        method: 'DELETE',
      });
      showToast(`Deleted staff account for ${deleteMemberTarget.displayName}.`, 'info');
      setDeleteMemberTarget(null);
      await loadData();
    } catch (err) {
      setDeleteStaffError(err instanceof Error ? err.message : 'Unable to delete staff member.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantForm) return;
    setSaving(true);
    try {
      await apiFetch('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          name: restaurantForm.name,
          tagline: restaurantForm.tagline,
          address: restaurantForm.address,
          phone: restaurantForm.phone,
          email: restaurantForm.email,
          gstin: restaurantForm.gstin,
          isOpen: restaurantForm.isOpen,
          acceptingOrders: restaurantForm.acceptingOrders,
          settings: restaurantForm.settings,
        }),
      });
      await refreshMe();
      showToast('Restaurant settings, tax rules, and geofence saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const updateTaxRule = (idx: number, patch: Partial<TaxRule>) => {
    if (!restaurantForm) return;
    const next = [...restaurantForm.settings.taxRules];
    next[idx] = { ...next[idx], ...patch };
    setRestaurantForm({
      ...restaurantForm,
      settings: { ...restaurantForm.settings, taxRules: next },
    });
  };

  const addTaxRule = () => {
    if (!restaurantForm) return;
    const newRule: TaxRule = {
      id: `tax_${Date.now().toString(36)}`,
      name: 'New Tax',
      rateBasisPoints: 500,
      taxCode: 'STANDARD',
      inclusive: false,
      active: true,
    };
    setRestaurantForm({
      ...restaurantForm,
      settings: {
        ...restaurantForm.settings,
        taxRules: [...restaurantForm.settings.taxRules, newRule],
      },
    });
  };

  const titleMap: Record<SettingsTab, string> = {
    STAFF: 'Staff & Roles',
    SETTINGS: 'Restaurant Settings & Tax Rules',
    AUDIT: 'Security & Financial Audit Logs',
  };

  return (
    <AdminLayout title={titleMap[tab]}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[#E5E2DC] bg-white p-1 w-fit">
          {(
            [
              { id: 'STAFF', label: 'Staff & Permissions' },
              ...(staff?.role === StaffRole.OWNER
                ? [{ id: 'SETTINGS' as const, label: 'Restaurant, Taxes & Geofence' }]
                : []),
              { id: 'AUDIT', label: 'Audit Logs' },
            ] satisfies Array<{ id: SettingsTab; label: string }>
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

        {loading ? (
          <div className="h-64 animate-pulse rounded-xl border border-[#E5E2DC] bg-white" />
        ) : (
          <>
            {tab === 'STAFF' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-stone-600">
                    Manage Waiter, Kitchen, Cashier, and Manager logins. Kitchen logins cannot view guest phones or financial reports.
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowNewStaff(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#C2410C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#9A3412]"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    Add Staff Member
                  </button>
                </div>

                <div className="rounded-xl border border-[#E5E2DC] bg-white overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-stone-200 bg-stone-50 text-stone-500">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Staff Member</th>
                        <th className="px-4 py-2.5 font-medium">Role</th>
                        <th className="px-4 py-2.5 font-medium">Cash</th>
                        <th className="px-4 py-2.5 font-medium">Discount</th>
                        <th className="px-4 py-2.5 font-medium">Void Bill</th>
                        <th className="px-4 py-2.5 font-medium">Refund</th>
                        <th className="px-4 py-2.5 font-medium">Status</th>
                        <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {members.map((m) => {
                        const manageable = canManageMember(m);
                        const isSelf = m.id === staff?.id;
                        return (
                          <tr key={m.id}>
                            <td className="px-4 py-3">
                              <div className="font-semibold text-stone-900">
                                {m.displayName}
                                {isSelf && (
                                  <span className="ml-1.5 rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-stone-600">
                                    You
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-stone-500">
                                {m.email}
                                {m.phone ? ` · ${m.phone}` : ''}
                              </div>
                            </td>
                            <td className="px-4 py-3 font-semibold">{m.role}</td>
                            {(
                              ['canRecordCash', 'canApplyDiscount', 'canVoidBill', 'canRefund'] as const
                            ).map((perm) => (
                              <td key={perm} className="px-4 py-3">
                                <input
                                  type="checkbox"
                                  checked={m.permissions[perm]}
                                  disabled={staff?.role !== StaffRole.OWNER || m.role === StaffRole.OWNER}
                                  onChange={() => void handleTogglePermission(m, perm)}
                                  aria-label={`${m.displayName} ${perm}`}
                                  className="h-4 w-4 accent-[#C2410C]"
                                />
                              </td>
                            ))}
                            <td className="px-4 py-3">
                              {manageable && !isSelf ? (
                                <button
                                  type="button"
                                  onClick={() => void handleToggleMemberActive(m)}
                                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                                    m.active
                                      ? 'border-stone-300 text-stone-700 hover:bg-stone-100'
                                      : 'border-emerald-300 text-emerald-700 hover:bg-emerald-50'
                                  }`}
                                >
                                  {m.active ? 'Active' : 'Inactive'}
                                </button>
                              ) : (
                                <span className="text-stone-500">{m.active ? 'Active' : 'Inactive'}</span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={!manageable}
                                  onClick={() => openEditMember(m)}
                                  aria-label={`Edit ${m.displayName}`}
                                  className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:opacity-40"
                                >
                                  <Edit2 className="h-3.5 w-3.5" />
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  disabled={!manageable || isSelf}
                                  onClick={() => {
                                    setDeleteStaffError(null);
                                    setDeleteMemberTarget(m);
                                  }}
                                  aria-label={`Delete ${m.displayName}`}
                                  className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50/70 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-40"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  Delete
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {tab === 'SETTINGS' && restaurantForm && (
              <form onSubmit={handleSaveSettings} className="space-y-6">
                {/* Direct Settlement Configuration */}
                <section className="rounded-xl border border-[#E5E2DC] bg-white p-5 space-y-3">
                  <div>
                    <h2 className="text-sm font-semibold text-stone-900">
                      Direct Table Settlement (No Payment Gateway)
                    </h2>
                    <p className="text-xs text-stone-500">
                      Waiters and cashiers confirm Cash, Direct UPI, and Card POS settlements directly. Optionally enter your restaurant&apos;s UPI ID below to show a scannable direct UPI QR on bills.
                    </p>
                  </div>
                  <div className="max-w-md text-xs">
                    <label htmlFor="direct-upi-vpa" className="block font-medium text-stone-700 mb-1">
                      Direct Restaurant UPI ID / VPA (optional)
                    </label>
                    <input
                      id="direct-upi-vpa"
                      type="text"
                      value={restaurantForm.settings.directUpiVpa || ''}
                      onChange={(e) =>
                        setRestaurantForm({
                          ...restaurantForm,
                          settings: {
                            ...restaurantForm.settings,
                            directUpiVpa: e.target.value,
                          },
                        })
                      }
                      placeholder="e.g. saffronember@okicici (leave blank for counter/cash)"
                      className="w-full rounded-lg border border-stone-300 px-3 py-2 font-mono"
                    />
                  </div>
                </section>

                {/* Profile & Availability */}
                <section className="rounded-xl border border-[#E5E2DC] bg-white p-5 space-y-4">
                  <h2 className="text-sm font-semibold text-stone-900">
                    Restaurant Profile & Ordering Status
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div>
                      <label className="block font-medium text-stone-700 mb-1">
                        Restaurant Name
                      </label>
                      <input
                        type="text"
                        required
                        value={restaurantForm.name}
                        onChange={(e) =>
                          setRestaurantForm({ ...restaurantForm, name: e.target.value })
                        }
                        className="w-full rounded-lg border border-stone-300 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-stone-700 mb-1">GSTIN</label>
                      <input
                        type="text"
                        value={restaurantForm.gstin || ''}
                        onChange={(e) =>
                          setRestaurantForm({ ...restaurantForm, gstin: e.target.value })
                        }
                        className="w-full rounded-lg border border-stone-300 px-3 py-2 font-mono-tabular"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block font-medium text-stone-700 mb-1">Address</label>
                      <input
                        type="text"
                        value={restaurantForm.address}
                        onChange={(e) =>
                          setRestaurantForm({ ...restaurantForm, address: e.target.value })
                        }
                        className="w-full rounded-lg border border-stone-300 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-stone-700 mb-1">Phone</label>
                      <input
                        type="text"
                        value={restaurantForm.phone}
                        onChange={(e) =>
                          setRestaurantForm({ ...restaurantForm, phone: e.target.value })
                        }
                        className="w-full rounded-lg border border-stone-300 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-stone-700 mb-1">
                        Invoice Prefix
                      </label>
                      <input
                        type="text"
                        value={restaurantForm.settings.invoicePrefix}
                        onChange={(e) =>
                          setRestaurantForm({
                            ...restaurantForm,
                            settings: {
                              ...restaurantForm.settings,
                              invoicePrefix: e.target.value,
                            },
                          })
                        }
                        className="w-full rounded-lg border border-stone-300 px-3 py-2 font-mono-tabular"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-6 pt-2 text-xs">
                    <label className="flex items-center gap-2 font-medium text-stone-800">
                      <input
                        type="checkbox"
                        checked={restaurantForm.isOpen}
                        onChange={(e) =>
                          setRestaurantForm({ ...restaurantForm, isOpen: e.target.checked })
                        }
                        className="h-4 w-4 accent-[#C2410C]"
                      />
                      Restaurant Open
                    </label>
                    <label className="flex items-center gap-2 font-medium text-stone-800">
                      <input
                        type="checkbox"
                        checked={restaurantForm.acceptingOrders}
                        onChange={(e) =>
                          setRestaurantForm({
                            ...restaurantForm,
                            acceptingOrders: e.target.checked,
                          })
                        }
                        className="h-4 w-4 accent-[#C2410C]"
                      />
                      Accepting QR Orders
                    </label>
                    <label className="flex items-center gap-2 font-medium text-stone-800">
                      <input
                        type="checkbox"
                        checked={restaurantForm.settings.allowOrdersDuringBillRequest}
                        onChange={(e) =>
                          setRestaurantForm({
                            ...restaurantForm,
                            settings: {
                              ...restaurantForm.settings,
                              allowOrdersDuringBillRequest: e.target.checked,
                            },
                          })
                        }
                        className="h-4 w-4 accent-[#C2410C]"
                      />
                      Allow add-on orders before final bill is issued
                    </label>
                  </div>
                </section>

                {/* Configurable Tax Rules & Service Charge */}
                <section className="rounded-xl border border-[#E5E2DC] bg-white p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-sm font-semibold text-stone-900">
                        Configurable Tax Rules & Service Charge
                      </h2>
                      <p className="text-xs text-stone-500">
                        Rates apply when waiters generate new bills; already-issued bills remain immutable.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={addTaxRule}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-100"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Tax Rule
                    </button>
                  </div>

                  <div className="space-y-2">
                    {restaurantForm.settings.taxRules.map((rule, idx) => (
                      <div
                        key={rule.id}
                        className="grid grid-cols-1 sm:grid-cols-6 gap-2 items-center rounded-lg border border-stone-200 p-3 text-xs"
                      >
                        <input
                          type="text"
                          value={rule.name}
                          onChange={(e) => updateTaxRule(idx, { name: e.target.value })}
                          placeholder="Tax Name"
                          className="rounded border border-stone-300 px-2.5 py-1.5"
                        />
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            step="0.01"
                            value={(rule.rateBasisPoints / 100).toFixed(2)}
                            onChange={(e) =>
                              updateTaxRule(idx, {
                                rateBasisPoints: Math.round(Number(e.target.value || 0) * 100),
                              })
                            }
                            className="w-20 rounded border border-stone-300 px-2 py-1.5 font-mono-tabular"
                          />
                          <span className="text-stone-500">%</span>
                        </div>
                        <input
                          type="text"
                          value={rule.taxCode}
                          onChange={(e) => updateTaxRule(idx, { taxCode: e.target.value })}
                          placeholder="Tax Code"
                          className="rounded border border-stone-300 px-2.5 py-1.5"
                        />
                        <label className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={rule.inclusive}
                            onChange={(e) => updateTaxRule(idx, { inclusive: e.target.checked })}
                            className="h-4 w-4 accent-[#C2410C]"
                          />
                          Inclusive
                        </label>
                        <label className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={rule.active}
                            onChange={(e) => updateTaxRule(idx, { active: e.target.checked })}
                            className="h-4 w-4 accent-[#C2410C]"
                          />
                          Active
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const next = restaurantForm.settings.taxRules.filter(
                              (_, i) => i !== idx,
                            );
                            setRestaurantForm({
                              ...restaurantForm,
                              settings: { ...restaurantForm.settings, taxRules: next },
                            });
                          }}
                          aria-label={`Remove ${rule.name}`}
                          className="justify-self-end rounded p-1.5 text-stone-400 hover:text-red-700"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-stone-200 pt-4 text-xs">
                    <label className="flex items-center gap-2 font-medium text-stone-800">
                      <input
                        type="checkbox"
                        checked={restaurantForm.settings.serviceCharge.enabled}
                        onChange={(e) =>
                          setRestaurantForm({
                            ...restaurantForm,
                            settings: {
                              ...restaurantForm.settings,
                              serviceCharge: {
                                ...restaurantForm.settings.serviceCharge,
                                enabled: e.target.checked,
                              },
                            },
                          })
                        }
                        className="h-4 w-4 accent-[#C2410C]"
                      />
                      Enable Service Charge
                    </label>
                    <input
                      type="text"
                      value={restaurantForm.settings.serviceCharge.label}
                      onChange={(e) =>
                        setRestaurantForm({
                          ...restaurantForm,
                          settings: {
                            ...restaurantForm.settings,
                            serviceCharge: {
                              ...restaurantForm.settings.serviceCharge,
                              label: e.target.value,
                            },
                          },
                        })
                      }
                      placeholder="Label (e.g., Service Charge)"
                      className="rounded-lg border border-stone-300 px-3 py-1.5"
                    />
                    <div className="flex items-center gap-2">
                      <span className="text-stone-600">Rate %</span>
                      <input
                        type="number"
                        step="0.5"
                        value={(restaurantForm.settings.serviceCharge.rateBasisPoints / 100).toFixed(
                          2,
                        )}
                        onChange={(e) =>
                          setRestaurantForm({
                            ...restaurantForm,
                            settings: {
                              ...restaurantForm.settings,
                              serviceCharge: {
                                ...restaurantForm.settings.serviceCharge,
                                rateBasisPoints: Math.round(Number(e.target.value || 0) * 100),
                              },
                            },
                          })
                        }
                        className="w-24 rounded-lg border border-stone-300 px-3 py-1.5 font-mono-tabular"
                      />
                    </div>
                  </div>
                </section>

                {/* Geofence Configuration */}
                <section className="rounded-xl border border-[#E5E2DC] bg-white p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-sm font-semibold text-stone-900">
                        On-Premises Geofence Verification
                      </h2>
                      <p className="text-xs text-stone-500">
                        Checked only when placing an order. Staff can issue 5-minute 1-time override codes if indoor GPS fails.
                      </p>
                    </div>
                    <label className="flex items-center gap-2 text-xs font-medium text-stone-800">
                      <input
                        type="checkbox"
                        checked={restaurantForm.settings.geofence.enforceGeofence}
                        onChange={(e) =>
                          setRestaurantForm({
                            ...restaurantForm,
                            settings: {
                              ...restaurantForm.settings,
                              geofence: {
                                ...restaurantForm.settings.geofence,
                                enforceGeofence: e.target.checked,
                              },
                            },
                          })
                        }
                        className="h-4 w-4 accent-[#C2410C]"
                      />
                      Enforce Geofence
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                    <div>
                      <label className="block font-medium text-stone-700 mb-1">Center Lat</label>
                      <input
                        type="number"
                        step="0.000001"
                        value={restaurantForm.settings.geofence.centerLat}
                        onChange={(e) =>
                          setRestaurantForm({
                            ...restaurantForm,
                            settings: {
                              ...restaurantForm.settings,
                              geofence: {
                                ...restaurantForm.settings.geofence,
                                centerLat: Number(e.target.value),
                              },
                            },
                          })
                        }
                        className="w-full rounded-lg border border-stone-300 px-3 py-1.5 font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-stone-700 mb-1">Center Lng</label>
                      <input
                        type="number"
                        step="0.000001"
                        value={restaurantForm.settings.geofence.centerLng}
                        onChange={(e) =>
                          setRestaurantForm({
                            ...restaurantForm,
                            settings: {
                              ...restaurantForm.settings,
                              geofence: {
                                ...restaurantForm.settings.geofence,
                                centerLng: Number(e.target.value),
                              },
                            },
                          })
                        }
                        className="w-full rounded-lg border border-stone-300 px-3 py-1.5 font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-stone-700 mb-1">Radius (m)</label>
                      <input
                        type="number"
                        value={restaurantForm.settings.geofence.radiusMeters}
                        onChange={(e) =>
                          setRestaurantForm({
                            ...restaurantForm,
                            settings: {
                              ...restaurantForm.settings,
                              geofence: {
                                ...restaurantForm.settings.geofence,
                                radiusMeters: Number(e.target.value),
                              },
                            },
                          })
                        }
                        className="w-full rounded-lg border border-stone-300 px-3 py-1.5 font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-stone-700 mb-1">
                        Max GPS Accuracy (m)
                      </label>
                      <input
                        type="number"
                        value={restaurantForm.settings.geofence.maxAccuracyMeters}
                        onChange={(e) =>
                          setRestaurantForm({
                            ...restaurantForm,
                            settings: {
                              ...restaurantForm.settings,
                              geofence: {
                                ...restaurantForm.settings.geofence,
                                maxAccuracyMeters: Number(e.target.value),
                              },
                            },
                          })
                        }
                        className="w-full rounded-lg border border-stone-300 px-3 py-1.5 font-mono-tabular"
                      />
                    </div>
                  </div>
                </section>

                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-[#C2410C] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#9A3412] disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Configuration'}
                </button>
              </form>
            )}

            {tab === 'AUDIT' && (
              <section className="rounded-xl border border-[#E5E2DC] bg-white overflow-hidden">
                <div className="border-b border-stone-200 px-5 py-3.5">
                  <h2 className="text-sm font-semibold text-stone-900">
                    Financial & Operational Audit Trail
                  </h2>
                  <p className="text-xs text-stone-500">
                    Records menu price edits, bill issuance, cash confirmation, voids, refunds, and QR rotations.
                  </p>
                </div>
                {auditLogs.length === 0 ? (
                  <div className="p-8 text-center text-xs text-stone-500">
                    No audit log entries recorded yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-stone-200 bg-stone-50 text-stone-500">
                        <tr>
                          <th className="px-4 py-2.5 font-medium">Timestamp</th>
                          <th className="px-4 py-2.5 font-medium">Actor</th>
                          <th className="px-4 py-2.5 font-medium">Action</th>
                          <th className="px-4 py-2.5 font-medium">Details</th>
                          <th className="px-4 py-2.5 font-medium">Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {auditLogs.map((log) => (
                          <tr key={log.id} className="hover:bg-stone-50">
                            <td className="px-4 py-2.5 font-mono-tabular text-[11px] text-stone-500 whitespace-nowrap">
                              {new Date(log.createdAt).toLocaleString('en-IN', {
                                timeZone: 'Asia/Kolkata',
                                dateStyle: 'short',
                                timeStyle: 'short',
                              })}
                            </td>
                            <td className="px-4 py-2.5">
                              <span className="font-semibold text-stone-900">{log.actorName}</span>{' '}
                              <span className="text-[11px] text-stone-500">({log.actorRole})</span>
                            </td>
                            <td className="px-4 py-2.5 font-mono text-[11px] font-semibold text-stone-800">
                              {log.action}
                            </td>
                            <td className="px-4 py-2.5 text-stone-600">
                              {log.afterSummary || log.beforeSummary || log.entityId}
                            </td>
                            <td className="px-4 py-2.5 text-stone-500">{log.reason || '—'}</td>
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

      {/* Add Staff Modal */}
      {showNewStaff && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleCreateStaff}
            className="w-full max-w-md rounded-2xl bg-white p-6 space-y-3 shadow-xl text-xs"
          >
            <h3 className="font-display text-lg font-semibold text-stone-900">
              Add Staff Account
            </h3>
            <input
              type="text"
              required
              placeholder="Full Name (e.g., Arjun Nair)"
              value={newMember.displayName}
              onChange={(e) => setNewMember({ ...newMember, displayName: e.target.value })}
              className="w-full rounded-lg border border-stone-300 px-3 py-2"
            />
            <input
              type="email"
              required
              placeholder="Email address"
              value={newMember.email}
              onChange={(e) => setNewMember({ ...newMember, email: e.target.value })}
              className="w-full rounded-lg border border-stone-300 px-3 py-2"
            />
            <input
              type="tel"
              placeholder="Phone number (optional)"
              value={newMember.phone}
              onChange={(e) => setNewMember({ ...newMember, phone: e.target.value })}
              className="w-full rounded-lg border border-stone-300 px-3 py-2"
            />
            <select
              value={newMember.role}
              onChange={(e) =>
                setNewMember({ ...newMember, role: e.target.value as StaffRole })
              }
              aria-label="Staff role"
              className="w-full rounded-lg border border-stone-300 px-3 py-2"
            >
              <option value={StaffRole.WAITER}>WAITER</option>
              <option value={StaffRole.KITCHEN}>KITCHEN</option>
              <option value={StaffRole.CASHIER}>CASHIER</option>
              <option value={StaffRole.MANAGER}>MANAGER</option>
              {staff?.role === StaffRole.OWNER && (
                <option value={StaffRole.OWNER}>OWNER</option>
              )}
            </select>
            <input
              type="password"
              required
              minLength={6}
              placeholder="Password (min 6 chars)"
              value={newMember.password}
              onChange={(e) => setNewMember({ ...newMember, password: e.target.value })}
              className="w-full rounded-lg border border-stone-300 px-3 py-2"
            />
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewStaff(false)}
                className="flex-1 rounded-lg border border-stone-300 py-2 font-semibold text-stone-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 rounded-lg bg-[#C2410C] py-2 font-semibold text-white hover:bg-[#9A3412] disabled:opacity-60"
              >
                {saving ? 'Adding...' : 'Create Account'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Staff Modal */}
      {editingMember && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit staff account"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <form
            onSubmit={handleSaveEditMember}
            className="w-full max-w-md rounded-2xl bg-white p-6 space-y-3 shadow-xl text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-stone-900">
                Edit Staff Account
              </h3>
              <button
                type="button"
                onClick={() => {
                  setEditingMember(null);
                  setEditStaffError(null);
                }}
                aria-label="Close edit staff modal"
                className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {editStaffError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800"
              >
                {editStaffError}
              </div>
            )}

            <div>
              <label className="block font-medium text-stone-700 mb-1">Full Name *</label>
              <input
                type="text"
                required
                minLength={2}
                value={editingMember.displayName}
                onChange={(e) =>
                  setEditingMember({ ...editingMember, displayName: e.target.value })
                }
                className="w-full rounded-lg border border-stone-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-medium text-stone-700 mb-1">Email *</label>
              <input
                type="email"
                required
                value={editingMember.email}
                onChange={(e) => setEditingMember({ ...editingMember, email: e.target.value })}
                className="w-full rounded-lg border border-stone-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-medium text-stone-700 mb-1">Phone</label>
              <input
                type="tel"
                placeholder="Phone number (optional)"
                value={editingMember.phone}
                onChange={(e) => setEditingMember({ ...editingMember, phone: e.target.value })}
                className="w-full rounded-lg border border-stone-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-medium text-stone-700 mb-1">Role</label>
              <select
                value={editingMember.role}
                disabled={editingMember.id === staff?.id}
                onChange={(e) =>
                  setEditingMember({ ...editingMember, role: e.target.value as StaffRole })
                }
                aria-label="Edit staff role"
                className="w-full rounded-lg border border-stone-300 px-3 py-2 disabled:bg-stone-100"
              >
                <option value={StaffRole.WAITER}>WAITER</option>
                <option value={StaffRole.KITCHEN}>KITCHEN</option>
                <option value={StaffRole.CASHIER}>CASHIER</option>
                <option value={StaffRole.MANAGER}>MANAGER</option>
                {(staff?.role === StaffRole.OWNER ||
                  editingMember.originalRole === StaffRole.OWNER) && (
                  <option value={StaffRole.OWNER}>OWNER</option>
                )}
              </select>
            </div>
            <div>
              <label className="block font-medium text-stone-700 mb-1">
                New Password (leave blank to keep current)
              </label>
              <input
                type="password"
                minLength={6}
                placeholder="Optional new password (min 6 chars)"
                value={editingMember.password}
                onChange={(e) => setEditingMember({ ...editingMember, password: e.target.value })}
                className="w-full rounded-lg border border-stone-300 px-3 py-2"
              />
            </div>
            {editingMember.id !== staff?.id && (
              <label className="flex items-center gap-2 font-medium text-stone-800 pt-1">
                <input
                  type="checkbox"
                  checked={editingMember.active}
                  onChange={(e) =>
                    setEditingMember({ ...editingMember, active: e.target.checked })
                  }
                  className="h-4 w-4 accent-[#C2410C]"
                />
                Account Active
              </label>
            )}
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setEditingMember(null);
                  setEditStaffError(null);
                }}
                className="flex-1 rounded-lg border border-stone-300 py-2 font-semibold text-stone-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 rounded-lg bg-[#C2410C] py-2 font-semibold text-white hover:bg-[#9A3412] disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Staff Confirmation Modal */}
      {deleteMemberTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Delete staff account"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-red-50 p-2.5 text-red-700">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h3 className="font-display text-lg font-semibold text-stone-900">
                  Delete "{deleteMemberTarget.displayName}"?
                </h3>
                <p className="text-xs text-stone-600 leading-relaxed">
                  This removes {deleteMemberTarget.email} ({deleteMemberTarget.role}) and revokes their staff login access immediately.
                </p>
              </div>
            </div>

            {deleteStaffError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800"
              >
                {deleteStaffError}
              </div>
            )}

            <div className="flex gap-2 pt-1 text-xs">
              <button
                type="button"
                onClick={() => {
                  setDeleteMemberTarget(null);
                  setDeleteStaffError(null);
                }}
                disabled={saving}
                className="flex-1 rounded-lg border border-stone-300 py-2 font-semibold text-stone-700 hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteMember()}
                disabled={saving}
                className="flex-1 rounded-lg bg-red-600 py-2 font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {saving ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
