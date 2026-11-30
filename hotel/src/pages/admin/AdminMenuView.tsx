import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Edit2, Plus, Trash2, Upload, X } from 'lucide-react';
import { apiFetch, useStaffAuth } from '../../lib/api';
import { formatPaiseToINRFixed } from '../../shared/billing';
import { FoodType, MenuAddon, MenuCategory, MenuItem, MenuVariant } from '../../shared/types';
import { FoodTypeMark } from '../../components/ui/FoodTypeMark';
import { useToast } from '../../components/ui/ToastProvider';
import { AdminLayout } from './AdminLayout';

export function AdminMenuView() {
  const { staff } = useStaffAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<'ITEMS' | 'CATEGORIES'>('ITEMS');
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [editingItem, setEditingItem] = useState<Partial<MenuItem> | null>(null);
  const [priceRupees, setPriceRupees] = useState('');
  const [variantsDraft, setVariantsDraft] = useState<MenuVariant[]>([]);
  const [addonsDraft, setAddonsDraft] = useState<MenuAddon[]>([]);
  const [uploading, setUploading] = useState(false);

  const [editingCat, setEditingCat] = useState<Partial<MenuCategory> | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<
    | { type: 'ITEM'; item: MenuItem }
    | { type: 'CATEGORY'; category: MenuCategory }
    | null
  >(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [cRes, iRes] = await Promise.all([
        apiFetch<{ categories: MenuCategory[] }>('/api/admin/menu/categories'),
        apiFetch<{ items: MenuItem[] }>('/api/admin/menu/items'),
      ]);
      setCategories(cRes.categories);
      setItems(iRes.items);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load menu.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (staff) void loadAll();
  }, [staff, loadAll]);

  const openNewItem = () => {
    setEditingItem({
      categoryId: categories[0]?.id || '',
      name: '',
      description: '',
      foodType: FoodType.VEG,
      taxCode: 'STANDARD',
      allergens: [],
      preparationTimeMinutes: 15,
      available: true,
      soldOut: false,
      displayOrder: items.length + 1,
    });
    setPriceRupees('250');
    setVariantsDraft([]);
    setAddonsDraft([]);
  };

  const openEditItem = (item: MenuItem) => {
    setEditingItem(item);
    setPriceRupees((item.pricePaise / 100).toString());
    setVariantsDraft(item.variants);
    setAddonsDraft(item.addons);
  };

  const handleImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      showToast('Image must be smaller than 2 MB.', 'error');
      return;
    }
    setUploading(true);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await apiFetch<{ url: string }>('/api/admin/upload-image', {
          method: 'POST',
          body: JSON.stringify({ filename: file.name, dataUrl: String(reader.result) }),
        });
        setEditingItem((prev) => (prev ? { ...prev, imageUrl: res.url } : prev));
        showToast('Image uploaded.', 'success');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Upload failed.', 'error');
      } finally {
        setUploading(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    const pricePaise = Math.round(Number(priceRupees) * 100);
    if (!Number.isFinite(pricePaise) || pricePaise < 100) {
      showToast('Enter a valid price in INR.', 'error');
      return;
    }

    const payload = {
      ...editingItem,
      pricePaise,
      variants: variantsDraft,
      addons: addonsDraft,
    };

    try {
      if (editingItem.id) {
        await apiFetch(`/api/admin/menu/items/${editingItem.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        showToast('Menu item updated (applies to future orders only).', 'success');
      } else {
        await apiFetch('/api/admin/menu/items', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast('Menu item created.', 'success');
      }
      setEditingItem(null);
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Save failed.', 'error');
    }
  };

  const toggleSoldOut = async (item: MenuItem) => {
    try {
      await apiFetch(`/api/admin/menu/items/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ soldOut: !item.soldOut }),
      });
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed.', 'error');
    }
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCat) return;
    try {
      if (editingCat.id) {
        await apiFetch(`/api/admin/menu/categories/${editingCat.id}`, {
          method: 'PATCH',
          body: JSON.stringify(editingCat),
        });
      } else {
        await apiFetch('/api/admin/menu/categories', {
          method: 'POST',
          body: JSON.stringify(editingCat),
        });
      }
      setEditingCat(null);
      await loadAll();
      showToast('Category saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Save failed.', 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      if (deleteTarget.type === 'ITEM') {
        await apiFetch(`/api/admin/menu/items/${deleteTarget.item.id}`, {
          method: 'DELETE',
        });
        showToast(`Deleted dish "${deleteTarget.item.name}".`, 'info');
      } else {
        await apiFetch(`/api/admin/menu/categories/${deleteTarget.category.id}`, {
          method: 'DELETE',
        });
        showToast(`Deleted category "${deleteTarget.category.name}".`, 'info');
      }
      setDeleteTarget(null);
      await loadAll();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Unable to delete.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AdminLayout title="Menu & Categories">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold text-stone-900">
              Menu Catalog Management
            </h1>
            <p className="text-xs text-stone-600">
              Price and availability updates apply only to future orders. Existing order and bill snapshots remain unchanged.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-lg border border-[#E5E2DC] bg-white p-0.5">
              <button
                type="button"
                onClick={() => setTab('ITEMS')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                  tab === 'ITEMS' ? 'bg-stone-900 text-white' : 'text-stone-600'
                }`}
              >
                Dishes ({items.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('CATEGORIES')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                  tab === 'CATEGORIES' ? 'bg-stone-900 text-white' : 'text-stone-600'
                }`}
              >
                Categories ({categories.length})
              </button>
            </div>
            <button
              type="button"
              onClick={() =>
                tab === 'ITEMS'
                  ? openNewItem()
                  : setEditingCat({ name: '', description: '', displayOrder: categories.length + 1, active: true })
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#C2410C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#9A3412]"
            >
              <Plus className="h-4 w-4" />
              {tab === 'ITEMS' ? 'New Dish' : 'New Category'}
            </button>
          </div>
        </div>

        {loading ? (
          <div className="h-48 animate-pulse rounded-xl bg-white border border-[#E5E2DC]" />
        ) : tab === 'ITEMS' ? (
          <div className="rounded-xl border border-[#E5E2DC] bg-white overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-stone-200 bg-stone-50 text-stone-500">
                  <tr>
                    <th className="px-4 py-3 font-medium">Dish</th>
                    <th className="px-4 py-3 font-medium">Category</th>
                    <th className="px-4 py-3 text-right font-medium">Base Price</th>
                    <th className="px-4 py-3 font-medium">Stock State</th>
                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {items.map((item) => {
                    const cat = categories.find((c) => c.id === item.categoryId);
                    return (
                      <tr key={item.id} className="hover:bg-stone-50">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <FoodTypeMark foodType={item.foodType} />
                            <div>
                              <p className="font-semibold text-stone-900">{item.name}</p>
                              <p className="text-[11px] text-stone-500">
                                {item.variants.length} variants · {item.addons.length} add-ons
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-stone-600">{cat?.name || '—'}</td>
                        <td className="px-4 py-3 text-right font-mono-tabular font-semibold">
                          {formatPaiseToINRFixed(item.pricePaise)}
                        </td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => void toggleSoldOut(item)}
                            className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold ${
                              item.soldOut
                                ? 'border-red-200 bg-red-50 text-red-700'
                                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            }`}
                          >
                            {item.soldOut ? 'Sold Out (Tap to Restock)' : 'In Stock'}
                          </button>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditItem(item)}
                              aria-label={`Edit ${item.name}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100"
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteError(null);
                                setDeleteTarget({ type: 'ITEM', item });
                              }}
                              aria-label={`Delete ${item.name}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50/70 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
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
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {categories.map((cat) => (
              <div
                key={cat.id}
                className="rounded-xl border border-[#E5E2DC] bg-white p-4 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-stone-900">{cat.name}</p>
                    <p className="text-xs text-stone-500">{cat.description}</p>
                  </div>
                  <span className="font-mono-tabular text-xs text-stone-400">#{cat.displayOrder}</span>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-stone-100 text-xs">
                  <span className={cat.active ? 'text-emerald-700 font-medium' : 'text-stone-400'}>
                    {cat.active ? 'Active' : 'Hidden'}
                  </span>
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditingCat(cat)}
                      aria-label={`Edit category ${cat.name}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1 text-xs font-semibold text-stone-700 hover:bg-stone-100"
                    >
                      <Edit2 className="h-3 w-3" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteError(null);
                        setDeleteTarget({ type: 'CATEGORY', category: cat });
                      }}
                      aria-label={`Delete category ${cat.name}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50/70 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100"
                    >
                      <Trash2 className="h-3 w-3" />
                      Delete
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Item Editor Modal */}
      {editingItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit menu item"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
        >
          <form
            onSubmit={handleSaveItem}
            className="w-full max-w-xl rounded-2xl border border-stone-200 bg-white p-6 space-y-4 max-h-[90vh] overflow-y-auto shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-stone-900">
                {editingItem.id ? 'Edit Menu Dish' : 'Create Menu Dish'}
              </h2>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                aria-label="Close modal"
                className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Dish Name *</label>
                <input
                  type="text"
                  required
                  value={editingItem.name || ''}
                  onChange={(e) => setEditingItem({ ...editingItem, name: e.target.value })}
                  className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Category *</label>
                <select
                  value={editingItem.categoryId || ''}
                  onChange={(e) => setEditingItem({ ...editingItem, categoryId: e.target.value })}
                  className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Price (INR ₹) *</label>
                <input
                  type="number"
                  step="0.50"
                  min="1"
                  required
                  value={priceRupees}
                  onChange={(e) => setPriceRupees(e.target.value)}
                  className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Dietary Type</label>
                <select
                  value={editingItem.foodType || FoodType.VEG}
                  onChange={(e) =>
                    setEditingItem({ ...editingItem, foodType: e.target.value as FoodType })
                  }
                  className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                >
                  <option value={FoodType.VEG}>Vegetarian</option>
                  <option value={FoodType.NON_VEG}>Non-Vegetarian</option>
                  <option value={FoodType.EGG}>Egg</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">Description</label>
              <textarea
                rows={2}
                value={editingItem.description || ''}
                onChange={(e) => setEditingItem({ ...editingItem, description: e.target.value })}
                className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex-1">
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Photo URL (or upload below)
                </label>
                <input
                  type="text"
                  value={editingItem.imageUrl || ''}
                  onChange={(e) => setEditingItem({ ...editingItem, imageUrl: e.target.value })}
                  placeholder="/uploads/..."
                  className="w-full rounded-lg border border-stone-300 px-3 py-2 text-xs"
                />
              </div>
              <label className="mt-5 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-stone-300 bg-stone-50 px-3 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-100">
                <Upload className="h-3.5 w-3.5" />
                {uploading ? 'Uploading...' : 'Upload Photo'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleImageFile}
                  className="hidden"
                />
              </label>
            </div>

            {/* Variants quick builder */}
            <div className="border-t border-stone-200 pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-stone-800">Portion Variants</span>
                <button
                  type="button"
                  onClick={() =>
                    setVariantsDraft((prev) => [
                      ...prev,
                      { id: `var_${Date.now()}`, name: 'Large', priceDeltaPaise: 10000, available: true },
                    ])
                  }
                  className="text-xs font-semibold text-[#C2410C]"
                >
                  + Add Variant
                </button>
              </div>
              {variantsDraft.map((v, idx) => (
                <div key={v.id} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={v.name}
                    onChange={(e) => {
                      const next = [...variantsDraft];
                      next[idx] = { ...v, name: e.target.value };
                      setVariantsDraft(next);
                    }}
                    placeholder="Variant name"
                    className="flex-1 rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="number"
                    value={v.priceDeltaPaise / 100}
                    onChange={(e) => {
                      const next = [...variantsDraft];
                      next[idx] = { ...v, priceDeltaPaise: Math.round(Number(e.target.value) * 100) };
                      setVariantsDraft(next);
                    }}
                    placeholder="+₹"
                    className="w-24 rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs font-mono-tabular"
                  />
                  <button
                    type="button"
                    onClick={() => setVariantsDraft((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-xs text-red-600"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>

            {/* Addons quick builder */}
            <div className="border-t border-stone-200 pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-stone-800">Optional Add-ons</span>
                <button
                  type="button"
                  onClick={() =>
                    setAddonsDraft((prev) => [
                      ...prev,
                      { id: `ad_${Date.now()}`, name: 'Extra Dip', pricePaise: 3000, available: true },
                    ])
                  }
                  className="text-xs font-semibold text-[#C2410C]"
                >
                  + Add Add-on
                </button>
              </div>
              {addonsDraft.map((a, idx) => (
                <div key={a.id} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={a.name}
                    onChange={(e) => {
                      const next = [...addonsDraft];
                      next[idx] = { ...a, name: e.target.value };
                      setAddonsDraft(next);
                    }}
                    placeholder="Add-on name"
                    className="flex-1 rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="number"
                    value={a.pricePaise / 100}
                    onChange={(e) => {
                      const next = [...addonsDraft];
                      next[idx] = { ...a, pricePaise: Math.round(Number(e.target.value) * 100) };
                      setAddonsDraft(next);
                    }}
                    placeholder="₹"
                    className="w-24 rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs font-mono-tabular"
                  />
                  <button
                    type="button"
                    onClick={() => setAddonsDraft((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-xs text-red-600"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="submit"
                className="flex-1 min-h-[42px] rounded-xl bg-[#C2410C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#9A3412]"
              >
                Save Dish
              </button>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="min-h-[42px] rounded-xl border border-stone-300 px-4 py-2 text-xs font-semibold text-stone-700"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Category Modal */}
      {editingCat && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit category"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <form
            onSubmit={handleSaveCategory}
            className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 space-y-4 shadow-2xl"
          >
            <h2 className="font-display text-lg font-semibold text-stone-900">
              {editingCat.id ? 'Edit Category' : 'New Category'}
            </h2>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">Name *</label>
              <input
                type="text"
                required
                value={editingCat.name || ''}
                onChange={(e) => setEditingCat({ ...editingCat, name: e.target.value })}
                className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">Description</label>
              <input
                type="text"
                value={editingCat.description || ''}
                onChange={(e) => setEditingCat({ ...editingCat, description: e.target.value })}
                className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3 items-center">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Display Order</label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={editingCat.displayOrder ?? 1}
                  onChange={(e) =>
                    setEditingCat({
                      ...editingCat,
                      displayOrder: Math.max(1, Number(e.target.value) || 1),
                    })
                  }
                  className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm font-mono-tabular"
                />
              </div>
              <label className="mt-5 flex items-center gap-2 text-xs font-medium text-stone-800">
                <input
                  type="checkbox"
                  checked={editingCat.active !== false}
                  onChange={(e) => setEditingCat({ ...editingCat, active: e.target.checked })}
                  className="h-4 w-4 accent-[#C2410C]"
                />
                Visible on customer menu
              </label>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="flex-1 min-h-[42px] rounded-xl bg-[#C2410C] px-4 py-2 text-xs font-semibold text-white"
              >
                Save Category
              </button>
              <button
                type="button"
                onClick={() => setEditingCat(null)}
                className="min-h-[42px] rounded-xl border border-stone-300 px-4 py-2 text-xs font-semibold text-stone-700"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Menu Item / Category Confirmation Modal */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={deleteTarget.type === 'ITEM' ? 'Delete dish' : 'Delete category'}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-red-50 p-2.5 text-red-700">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h2 className="font-display text-lg font-semibold text-stone-900">
                  {deleteTarget.type === 'ITEM'
                    ? `Delete "${deleteTarget.item.name}"?`
                    : `Delete category "${deleteTarget.category.name}"?`}
                </h2>
                <p className="text-xs text-stone-600 leading-relaxed">
                  {deleteTarget.type === 'ITEM'
                    ? 'This removes the dish from your menu catalog and customer QR menu. Past order and bill records remain intact.'
                    : 'Categories can only be deleted once they have no remaining dishes inside them.'}
                </p>
              </div>
            </div>

            {deleteError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800"
              >
                {deleteError}
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteError(null);
                }}
                disabled={deleting}
                className="flex-1 min-h-[42px] rounded-xl border border-stone-300 px-4 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                disabled={deleting}
                className="flex-1 min-h-[42px] rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {deleting ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
