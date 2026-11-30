import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, MapPin, QrCode, ShieldCheck, Users } from 'lucide-react';
import { apiFetch, useAutoSyncInterval } from '../lib/api';

interface PublicRestaurantResponse {
  restaurant: {
    id: string;
    name: string;
    slug: string;
    logoUrl: string;
    tagline: string;
    address: string;
    phone: string;
    isOpen: boolean;
    acceptingOrders: boolean;
  };
  demoTables: Array<{
    id: string;
    tableNumber: string;
    displayName: string;
    capacity: number;
    section: string;
    occupied?: boolean;
    previewToken: string;
  }>;
}

export function HomePage() {
  const [data, setData] = useState<PublicRestaurantResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedSection, setSelectedSection] = useState<string>('ALL');

  const loadTables = useCallback(() => {
    apiFetch<PublicRestaurantResponse>('/api/public/restaurant/saffron-ember')
      .then((res) => {
        setData(res);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load tables'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadTables();
  }, [loadTables]);

  useAutoSyncInterval({
    enabled: true,
    intervalMs: 5000,
    onSync: loadTables,
  });

  const sections = useMemo(() => {
    if (!data?.demoTables) return [];
    return Array.from(new Set(data.demoTables.map((t) => t.section)));
  }, [data]);

  const filteredTables = useMemo(() => {
    if (!data?.demoTables) return [];
    if (selectedSection === 'ALL') return data.demoTables;
    return data.demoTables.filter((t) => t.section === selectedSection);
  }, [data, selectedSection]);

  return (
    <div className="min-h-screen bg-[#F8F7F4] text-[#171717]">
      <header className="sticky top-0 z-30 border-b border-[#E5E2DC] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-6 px-6 py-3.5">
          <Link
            to="/"
            className="font-display text-lg font-bold tracking-tight text-stone-900 whitespace-nowrap shrink-0"
          >
            {data?.restaurant.name || 'Saffron & Ember'}
          </Link>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-stone-600">
            <Link to="/staff/kitchen" className="hover:text-stone-900 transition-colors whitespace-nowrap shrink-0">
              Kitchen
            </Link>
            <Link to="/staff/bill-requests" className="hover:text-stone-900 transition-colors whitespace-nowrap shrink-0">
              Waiter Desk
            </Link>
            <Link to="/admin/dashboard" className="hover:text-stone-900 transition-colors whitespace-nowrap shrink-0">
              Owner Console
            </Link>
          </nav>
          <div className="flex items-center gap-3 shrink-0">
            <Link
              to="/staff/login"
              className="rounded-lg bg-[#C2410C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#9A3412] transition-colors whitespace-nowrap shrink-0"
            >
              Staff Sign In
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-8 space-y-8">
        {/* Select Table Header */}
        <section className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#E5E2DC] pb-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#C2410C]">
              <QrCode className="h-4 w-4" aria-hidden="true" />
              <span>Dine-In Table Selection</span>
            </div>
            <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-stone-900">
              Select Your Table
            </h1>
            <p className="text-sm text-stone-600 max-w-2xl">
              Choose your table below to browse the live menu, order across courses, and settle your final bill when ready.
            </p>
          </div>

          <div className="flex flex-col items-start md:items-end gap-1.5 text-xs text-stone-600">
            <div className="inline-flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-[#C2410C]" aria-hidden="true" />
              <span>{data?.restaurant.address || '14 Pali Hill Courtyard, Bandra West, Mumbai 400050'}</span>
            </div>
            {data && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                  data.restaurant.isOpen && data.restaurant.acceptingOrders
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                }`}
              >
                {data.restaurant.isOpen && data.restaurant.acceptingOrders
                  ? 'Open · Accepting Table Orders'
                  : 'Currently Paused for New Orders'}
              </span>
            )}
          </div>
        </section>

        {/* Section Filter Tabs */}
        {!loading && sections.length > 1 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedSection('ALL')}
              className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                selectedSection === 'ALL'
                  ? 'bg-stone-900 text-white'
                  : 'border border-[#E5E2DC] bg-white text-stone-700 hover:bg-stone-100'
              }`}
            >
              All Tables ({data?.demoTables.length || 0})
            </button>
            {sections.map((sec) => {
              const count = data?.demoTables.filter((t) => t.section === sec).length || 0;
              return (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setSelectedSection(sec)}
                  className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                    selectedSection === sec
                      ? 'bg-[#C2410C] text-white'
                      : 'border border-[#E5E2DC] bg-white text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  {sec} ({count})
                </button>
              );
            })}
          </div>
        )}

        {/* Table Selection Grid */}
        <section id="tables" aria-label="Select dining table">
          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <div key={n} className="h-36 animate-pulse rounded-2xl border border-[#E5E2DC] bg-white" />
              ))}
            </div>
          ) : error ? (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
              {error}
            </div>
          ) : filteredTables.length === 0 ? (
            <div className="rounded-2xl border border-[#E5E2DC] bg-white p-10 text-center space-y-2">
              <p className="text-sm font-semibold text-stone-900">
                No active dining tables available right now.
              </p>
              <p className="text-xs text-stone-500">
                Ask a restaurant host or manager to add or activate tables in Table Management.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredTables.map((table) => (
                <Link
                  key={table.id}
                  to={`/r/${data!.restaurant.slug}/t/${table.tableNumber}?k=${encodeURIComponent(
                    table.previewToken,
                  )}`}
                  className="group flex flex-col justify-between rounded-2xl border border-[#E5E2DC] bg-white p-5 hover:border-[#C2410C] hover:shadow-sm transition-all"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tabular text-base font-bold text-[#C2410C]">
                          {table.tableNumber}
                        </span>
                        <span className="text-stone-300" aria-hidden="true">·</span>
                        <span className="text-xs font-medium text-stone-500">{table.section}</span>
                      </div>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-semibold border ${
                          table.occupied
                            ? 'border-amber-200 bg-amber-50 text-amber-800'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        }`}
                      >
                        {table.occupied ? 'In Session' : 'Available'}
                      </span>
                    </div>

                    <p className="font-display text-lg font-semibold text-stone-900">
                      {table.displayName}
                    </p>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-stone-100 pt-3 text-xs">
                    <span className="inline-flex items-center gap-1.5 text-stone-500">
                      <Users className="h-3.5 w-3.5" aria-hidden="true" />
                      Seats {table.capacity}
                    </span>
                    <span className="inline-flex items-center gap-1 font-semibold text-stone-900 group-hover:text-[#C2410C] transition-colors">
                      Order at {table.tableNumber}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* Staff / Admin Role Links */}
        <section className="rounded-2xl border border-[#E5E2DC] bg-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-5 w-5 text-[#C2410C] shrink-0" />
            <div>
              <h2 className="font-sans text-sm font-semibold text-stone-900">
                Restaurant Operations &amp; Table Management
              </h2>
              <p className="text-xs text-stone-600">
                Staff and Owner portals for Kitchen Display, Waiter Billing, and Table Management.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Link
              to="/staff/kitchen"
              className="rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] px-3.5 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-200/70 whitespace-nowrap"
            >
              Kitchen Display
            </Link>
            <Link
              to="/staff/bill-requests"
              className="rounded-lg border border-[#E5E2DC] bg-[#F8F7F4] px-3.5 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-200/70 whitespace-nowrap"
            >
              Waiter Desk
            </Link>
            <Link
              to="/admin/dashboard"
              className="rounded-lg bg-stone-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-stone-800 whitespace-nowrap"
            >
              Owner Console
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
