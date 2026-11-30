import { useState } from 'react';
import { Minus, Plus, Utensils, X } from 'lucide-react';
import { calculateOrderLineTotalPaise, formatPaiseToINR } from '../../shared/billing';
import { MenuItem } from '../../shared/types';
import { FoodTypeMark } from '../../components/ui/FoodTypeMark';

export interface CartDraftItem {
  cartItemId: string;
  menuItem: MenuItem;
  variantId?: string;
  variantName?: string;
  variantDeltaPaise: number;
  addonIds: string[];
  addons: Array<{ id: string; name: string; pricePaise: number }>;
  quantity: number;
  specialInstructions: string;
}

export function DishModal({
  item,
  onClose,
  onAddToCart,
}: {
  item: MenuItem;
  onClose: () => void;
  onAddToCart: (draft: CartDraftItem) => void;
}) {
  const availableVariants = item.variants.filter((v) => v.available);
  const [selectedVariantId, setSelectedVariantId] = useState<string | undefined>(
    availableVariants[0]?.id,
  );
  const [selectedAddonIds, setSelectedAddonIds] = useState<string[]>([]);
  const [quantity, setQuantity] = useState(1);
  const [notes, setNotes] = useState('');

  const selectedVariant = availableVariants.find((v) => v.id === selectedVariantId);
  const selectedAddons = item.addons.filter((a) => selectedAddonIds.includes(a.id) && a.available);

  const calc = calculateOrderLineTotalPaise({
    baseUnitPricePaise: item.pricePaise,
    variantDeltaPaise: selectedVariant?.priceDeltaPaise ?? 0,
    addons: selectedAddons,
    quantity,
  });

  const toggleAddon = (id: string) => {
    setSelectedAddonIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleSubmit = () => {
    onAddToCart({
      cartItemId: `${item.id}_${selectedVariantId || 'base'}_${selectedAddonIds.slice().sort().join(',')}_${notes.trim()}`,
      menuItem: item,
      variantId: selectedVariant?.id,
      variantName: selectedVariant?.name,
      variantDeltaPaise: selectedVariant?.priceDeltaPaise ?? 0,
      addonIds: selectedAddons.map((a) => a.id),
      addons: selectedAddons.map((a) => ({ id: a.id, name: a.name, pricePaise: a.pricePaise })),
      quantity,
      specialInstructions: notes.trim(),
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Customize ${item.name}`}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm p-0 sm:p-4"
    >
      <div className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl border border-[#E5E2DC] bg-white shadow-2xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Image or Fallback Header */}
        <div className="relative h-44 w-full shrink-0 bg-stone-100">
          {item.imageUrl ? (
            <img
              src={item.imageUrl}
              alt={item.name}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-stone-100 to-stone-200 text-stone-500">
              <Utensils className="h-8 w-8 mb-1.5 text-stone-400" />
              <span className="text-xs font-medium">{item.name}</span>
            </div>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dish details"
            className="absolute top-3 right-3 flex h-10 w-10 items-center justify-center rounded-full bg-white/95 text-stone-800 shadow-md hover:bg-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <div>
            <div className="flex items-center gap-2">
              <FoodTypeMark foodType={item.foodType} />
              <span className="text-xs text-stone-500">
                {item.preparationTimeMinutes} min prep
                {item.allergens.length > 0 ? ` · Contains ${item.allergens.join(', ')}` : ''}
              </span>
            </div>
            <h2 className="mt-1.5 font-display text-xl font-semibold text-stone-900">
              {item.name}
            </h2>
            <p className="mt-1 text-sm text-stone-600 leading-relaxed">{item.description}</p>
            <p className="mt-2 font-mono-tabular text-base font-semibold text-stone-900">
              {formatPaiseToINR(item.pricePaise)}
            </p>
          </div>

          {/* Variants */}
          {availableVariants.length > 0 && (
            <div className="space-y-2 border-t border-stone-200 pt-4">
              <h3 className="text-sm font-semibold text-stone-900">Choose Portion</h3>
              <div className="space-y-2">
                {availableVariants.map((variant) => {
                  const checked = selectedVariantId === variant.id;
                  return (
                    <label
                      key={variant.id}
                      className={`flex min-h-[44px] cursor-pointer items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm transition-colors ${
                        checked
                          ? 'border-[#C2410C] bg-orange-50/50 text-stone-900'
                          : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <input
                          type="radio"
                          name="dish-variant"
                          checked={checked}
                          onChange={() => setSelectedVariantId(variant.id)}
                          className="accent-[#C2410C]"
                        />
                        <span className="font-medium">{variant.name}</span>
                      </span>
                      <span className="font-mono-tabular text-xs font-medium text-stone-600">
                        {variant.priceDeltaPaise === 0
                          ? 'Included'
                          : `+${formatPaiseToINR(variant.priceDeltaPaise)}`}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* Add-ons */}
          {item.addons.filter((a) => a.available).length > 0 && (
            <div className="space-y-2 border-t border-stone-200 pt-4">
              <h3 className="text-sm font-semibold text-stone-900">Optional Add-ons</h3>
              <div className="space-y-2">
                {item.addons
                  .filter((a) => a.available)
                  .map((addon) => {
                    const checked = selectedAddonIds.includes(addon.id);
                    return (
                      <label
                        key={addon.id}
                        className={`flex min-h-[44px] cursor-pointer items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm transition-colors ${
                          checked
                            ? 'border-[#C2410C] bg-orange-50/50 text-stone-900'
                            : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50'
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleAddon(addon.id)}
                            className="h-4 w-4 rounded accent-[#C2410C]"
                          />
                          <span>{addon.name}</span>
                        </span>
                        <span className="font-mono-tabular text-xs font-medium text-stone-600">
                          +{formatPaiseToINR(addon.pricePaise)}
                        </span>
                      </label>
                    );
                  })}
              </div>
            </div>
          )}

          {/* Special Kitchen Instructions */}
          <div className="space-y-1.5 border-t border-stone-200 pt-4">
            <label htmlFor="dish-notes" className="block text-sm font-semibold text-stone-900">
              Kitchen Instructions (optional)
            </label>
            <textarea
              id="dish-notes"
              rows={2}
              maxLength={200}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Less spicy, no onion, serve hot..."
              className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm text-stone-900 placeholder:text-stone-400 focus:border-[#C2410C] focus:outline-none"
            />
          </div>
        </div>

        {/* Footer CTA */}
        <div className="flex items-center justify-between gap-3 border-t border-stone-200 bg-white px-5 py-4 pb-safe">
          <div className="flex items-center rounded-xl border border-stone-300 bg-stone-50">
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              aria-label="Decrease quantity"
              className="flex h-11 w-11 items-center justify-center text-stone-700 hover:bg-stone-200/60 rounded-l-xl"
            >
              <Minus className="h-4 w-4" />
            </button>
            <span className="w-8 text-center font-mono-tabular text-sm font-semibold">
              {quantity}
            </span>
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.min(25, q + 1))}
              aria-label="Increase quantity"
              className="flex h-11 w-11 items-center justify-center text-stone-700 hover:bg-stone-200/60 rounded-r-xl"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={handleSubmit}
            className="flex-1 min-h-[44px] rounded-xl bg-[#C2410C] px-4 py-3 text-sm font-semibold text-white hover:bg-[#9A3412] transition-colors"
          >
            Add to Order · {formatPaiseToINR(calc.lineSubtotalPaise)}
          </button>
        </div>
      </div>
    </div>
  );
}
