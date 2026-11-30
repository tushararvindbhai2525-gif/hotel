import React from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { useStaffAuth } from '../../lib/api';
import { StaffRole } from '../../shared/types';

export function StaffShell({
  children,
  allowedRoles,
  title,
  realtimeConnected = false,
}: {
  children: React.ReactNode;
  allowedRoles?: StaffRole[];
  title: string;
  realtimeConnected?: boolean;
}) {
  const { staff, restaurant, logout } = useStaffAuth();
  const location = useLocation();

  if (!staff) {
    return <Navigate to="/staff/login" state={{ from: location.pathname }} replace />;
  }

  if (allowedRoles && !allowedRoles.includes(staff.role)) {
    return (
      <div className="min-h-screen bg-[#F8F7F4] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-stone-200 bg-white p-6 text-center space-y-3">
          <h1 className="font-display text-xl font-semibold text-stone-900">Access Restricted</h1>
          <p className="text-sm text-stone-600">
            Your current role ({staff.role}) does not have access to {title}.
          </p>
          <div className="flex justify-center gap-3 pt-2">
            <Link
              to={staff.role === StaffRole.KITCHEN ? '/staff/kitchen' : '/staff/bill-requests'}
              className="rounded-xl bg-stone-900 px-4 py-2 text-xs font-semibold text-white"
            >
              Go to My Workspace
            </Link>
            <button
              type="button"
              onClick={logout}
              className="rounded-xl border border-stone-300 px-4 py-2 text-xs font-semibold text-stone-700"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const canSeeKitchen =
    staff.role === StaffRole.KITCHEN ||
    staff.role === StaffRole.OWNER ||
    staff.role === StaffRole.MANAGER ||
    staff.role === StaffRole.WAITER;
  const canSeeWaiter =
    staff.role === StaffRole.WAITER ||
    staff.role === StaffRole.CASHIER ||
    staff.role === StaffRole.OWNER ||
    staff.role === StaffRole.MANAGER;
  const canSeeAdmin =
    staff.role === StaffRole.OWNER ||
    staff.role === StaffRole.MANAGER ||
    staff.role === StaffRole.CASHIER;

  return (
    <div className="min-h-screen bg-[#F8F7F4] text-[#171717]">
      <header className="no-print sticky top-0 z-30 border-b border-[#E5E2DC] bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 h-14">
          <div className="flex items-center gap-4 min-w-0">
            <Link
              to="/"
              className="font-display text-base font-bold text-stone-900 whitespace-nowrap shrink-0"
            >
              {restaurant?.name || 'Saffron & Ember'}
            </Link>
            <nav className="hidden md:flex items-center gap-5 text-xs font-semibold text-stone-600">
              {canSeeKitchen && (
                <Link
                  to="/staff/kitchen"
                  className={`whitespace-nowrap shrink-0 hover:text-stone-900 ${
                    location.pathname.startsWith('/staff/kitchen') ? 'text-[#C2410C]' : ''
                  }`}
                >
                  Kitchen Display
                </Link>
              )}
              {canSeeWaiter && (
                <Link
                  to="/staff/bill-requests"
                  className={`whitespace-nowrap shrink-0 hover:text-stone-900 ${
                    location.pathname.startsWith('/staff/bill-requests') ||
                    location.pathname.startsWith('/staff/tables')
                      ? 'text-[#C2410C]'
                      : ''
                  }`}
                >
                  Waiter &amp; Tables
                </Link>
              )}
              {canSeeAdmin && (
                <Link
                  to="/admin/dashboard"
                  className={`whitespace-nowrap shrink-0 hover:text-stone-900 ${
                    location.pathname.startsWith('/admin') ? 'text-[#C2410C]' : ''
                  }`}
                >
                  Owner Console
                </Link>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-stone-500">
              <span
                className={`h-2 w-2 rounded-full ${
                  realtimeConnected ? 'bg-emerald-600' : 'bg-stone-300'
                }`}
                aria-hidden="true"
              />
              <span>{realtimeConnected ? 'Live' : 'Syncing'}</span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-stone-800">{staff.displayName}</span>
              <span aria-hidden="true">·</span>
              <span>{staff.role}</span>
            </span>
            <button
              type="button"
              onClick={logout}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-100 whitespace-nowrap"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 sm:px-6 py-6">{children}</main>
    </div>
  );
}
