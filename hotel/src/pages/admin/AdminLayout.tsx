import React, { useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import {
  BarChart3,
  ChefHat,
  ClipboardList,
  CreditCard,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  QrCode,
  Receipt,
  Settings,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useStaffAuth } from '../../lib/api';
import { StaffRole } from '../../shared/types';
import { OwnerAuthPanel } from '../../components/OwnerAuthPanel';

export function AdminLayout({
  children,
  title,
  realtimeConnected = false,
}: {
  children: React.ReactNode;
  title: string;
  realtimeConnected?: boolean;
}) {
  const { staff, restaurant, logout } = useStaffAuth();
  const location = useLocation();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  if (!staff) {
    return <OwnerAuthPanel contextLabel="Owner Dashboard" />;
  }

  if (
    staff.role !== StaffRole.OWNER &&
    staff.role !== StaffRole.MANAGER &&
    staff.role !== StaffRole.CASHIER
  ) {
    return <Navigate to="/staff/bill-requests" replace />;
  }

  const navItems = [
    { to: '/admin/dashboard', label: 'Overview', icon: LayoutDashboard },
    { to: '/admin/orders', label: 'Orders & Bills', icon: ClipboardList },
    { to: '/admin/payments', label: 'Payments', icon: CreditCard },
    { to: '/admin/customers', label: 'Customers', icon: Users },
    ...(staff.role === StaffRole.OWNER || staff.role === StaffRole.MANAGER
      ? [
          { to: '/admin/menu/items', label: 'Menu & Categories', icon: UtensilsCrossed },
          { to: '/admin/tables', label: 'Table Management & QR', icon: QrCode },
          { to: '/admin/reports', label: 'Reports & Export', icon: BarChart3 },
          { to: '/admin/staff', label: 'Staff & Roles', icon: Users },
          { to: '/admin/audit-logs', label: 'Audit Logs', icon: FileText },
        ]
      : []),
    ...(staff.role === StaffRole.OWNER
      ? [{ to: '/admin/settings', label: 'Settings', icon: Settings }]
      : []),
  ];

  const renderLinks = () => (
    <nav className="space-y-1">
      {navItems.map((item) => {
        const active = location.pathname === item.to;
        const Icon = item.icon;
        return (
          <Link
            key={item.to}
            to={item.to}
            onClick={() => setMobileNavOpen(false)}
            className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
              active
                ? 'bg-[#C2410C] text-white'
                : 'text-stone-700 hover:bg-stone-100 hover:text-stone-900'
            }`}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span className="truncate">{item.label}</span>
          </Link>
        );
      })}
      <div className="pt-4 mt-4 border-t border-stone-200 space-y-1">
        <Link
          to="/staff/kitchen"
          className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-stone-600 hover:bg-stone-100"
        >
          <ChefHat className="h-4 w-4 shrink-0" />
          <span>Kitchen Display</span>
        </Link>
        <Link
          to="/staff/bill-requests"
          className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-stone-600 hover:bg-stone-100"
        >
          <Receipt className="h-4 w-4 shrink-0" />
          <span>Waiter &amp; Tables</span>
        </Link>
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen bg-[#F8F7F4] text-[#171717] flex">
      {/* Desktop Sidebar (240px) */}
      <aside className="no-print hidden lg:flex w-60 shrink-0 flex-col border-r border-[#E5E2DC] bg-white">
        <div className="flex h-14 items-center border-b border-[#E5E2DC] px-5">
          <Link to="/" className="font-display text-base font-bold text-stone-900 truncate">
            {restaurant?.name || 'Saffron & Ember'}
          </Link>
        </div>
        <div className="flex-1 overflow-y-auto p-3">{renderLinks()}</div>
        <div className="border-t border-[#E5E2DC] p-3 text-xs">
          <p className="font-semibold text-stone-900 truncate">{staff.displayName}</p>
          <p className="text-stone-500">{staff.role}</p>
          <button
            type="button"
            onClick={logout}
            className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-100"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileNavOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 flex w-64 flex-col bg-white border-r border-stone-200">
            <div className="flex h-14 items-center justify-between border-b border-stone-200 px-4">
              <span className="font-display text-base font-bold text-stone-900">
                Owner Console
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation"
                className="rounded-lg p-1.5 text-stone-600 hover:bg-stone-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3">{renderLinks()}</div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="no-print sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-[#E5E2DC] bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden rounded-lg border border-stone-200 p-2 text-stone-700 hover:bg-stone-100"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="text-xs sm:text-sm font-medium text-stone-500 truncate">
              <span>{restaurant?.name || 'Restaurant'}</span>
              <span className="mx-2 text-stone-300">/</span>
              <span className="font-semibold text-stone-900">{title}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0 text-xs text-stone-500">
            <span
              className={`h-2 w-2 rounded-full ${
                realtimeConnected ? 'bg-emerald-600' : 'bg-amber-500'
              }`}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">{realtimeConnected ? 'Live Sync' : 'Auto Sync'}</span>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
