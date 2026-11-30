import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Lock, ShieldCheck, Store } from 'lucide-react';
import { apiFetch, useStaffAuth } from '../lib/api';
import { PublicStaffUser, Restaurant, StaffRole } from '../shared/types';
import { useToast } from './ui/ToastProvider';

interface BootstrapStatusResponse {
  ownerExists: boolean;
  requiresOwnerSignup: boolean;
  restaurant?: {
    name?: string;
    email?: string;
    phone?: string;
    tagline?: string;
    address?: string;
    gstin?: string;
    directUpiVpa?: string;
  } | null;
}

export function OwnerAuthPanel({
  contextLabel = 'Owner Dashboard',
  onSuccess,
}: {
  contextLabel?: string;
  onSuccess?: (staff: PublicStaffUser) => void;
}) {
  const { setAuthSession } = useStaffAuth();
  const { showToast } = useToast();

  const [checkingBootstrap, setCheckingBootstrap] = useState(true);
  const [requiresOwnerSignup, setRequiresOwnerSignup] = useState(true);
  const [mode, setMode] = useState<'SIGNUP' | 'LOGIN'>('SIGNUP');

  // Owner Sign Up fields
  const [restaurantName, setRestaurantName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [tagline, setTagline] = useState('');
  const [address, setAddress] = useState('');
  const [gstin, setGstin] = useState('');
  const [directUpiVpa, setDirectUpiVpa] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<BootstrapStatusResponse>('/api/auth/bootstrap-status')
      .then((res) => {
        const needsSignup =
          typeof res.requiresOwnerSignup === 'boolean'
            ? res.requiresOwnerSignup
            : !res.ownerExists;
        setRequiresOwnerSignup(needsSignup);
        setMode(needsSignup ? 'SIGNUP' : 'LOGIN');
      })
      .catch(() => {
        setRequiresOwnerSignup(false);
        setMode('LOGIN');
      })
      .finally(() => setCheckingBootstrap(false));
  }, []);

  const handleOwnerSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Password and Confirm Password do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{
        token: string;
        staff: PublicStaffUser;
        restaurant?: Restaurant;
      }>('/api/auth/owner-signup', {
        method: 'POST',
        body: JSON.stringify({
          restaurantName: restaurantName.trim(),
          ownerName: ownerName.trim(),
          email: email.trim(),
          phone: phone.trim(),
          password,
          confirmPassword,
          tagline: tagline.trim() || undefined,
          address: address.trim() || undefined,
          gstin: gstin.trim() || undefined,
          directUpiVpa: directUpiVpa.trim() || undefined,
        }),
      });
      setAuthSession(res.token, res.staff, res.restaurant);
      showToast(
        `Welcome, ${res.staff.displayName}! ${res.restaurant?.name || restaurantName.trim()} is ready.`,
        'success',
      );
      onSuccess?.(res.staff);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete owner sign up.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{
        token: string;
        staff: PublicStaffUser;
        restaurant?: Restaurant;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), password }),
      });
      setAuthSession(res.token, res.staff, res.restaurant);
      showToast(`Signed in as ${res.staff.displayName} (${res.staff.role})`, 'success');
      onSuccess?.(res.staff);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F7F4] flex flex-col justify-center p-4 sm:p-6">
      <div className="mx-auto w-full max-w-lg space-y-5">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-600 hover:text-stone-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Table Selection
        </Link>

        <div className="rounded-2xl border border-[#E5E2DC] bg-white p-6 sm:p-8 shadow-sm space-y-6">
          {checkingBootstrap ? (
            <div className="py-10 text-center text-sm text-stone-500">
              Loading {contextLabel}...
            </div>
          ) : mode === 'SIGNUP' && requiresOwnerSignup ? (
            <>
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C2410C]">
                  <Store className="h-4 w-4" />
                  First-Time Restaurant &amp; Owner Sign Up
                </div>
                <h1 className="font-display text-2xl font-semibold text-stone-900">
                  Create Your Restaurant Owner Account
                </h1>
                <p className="text-xs text-stone-600 leading-relaxed">
                  Set up your restaurant profile and owner login to open the {contextLabel}.
                </p>
              </div>

              <form onSubmit={handleOwnerSignup} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="signup-restaurant-name"
                      className="block text-xs font-medium text-stone-700 mb-1"
                    >
                      Restaurant Name *
                    </label>
                    <input
                      id="signup-restaurant-name"
                      type="text"
                      required
                      minLength={2}
                      value={restaurantName}
                      onChange={(e) => setRestaurantName(e.target.value)}
                      placeholder="e.g. Saffron & Ember Kitchen"
                      className="w-full min-h-[42px] rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#C2410C] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="signup-owner-name"
                      className="block text-xs font-medium text-stone-700 mb-1"
                    >
                      Owner Name *
                    </label>
                    <input
                      id="signup-owner-name"
                      type="text"
                      required
                      minLength={2}
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      placeholder="e.g. Arjun Mehta"
                      className="w-full min-h-[42px] rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#C2410C] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="signup-phone"
                      className="block text-xs font-medium text-stone-700 mb-1"
                    >
                      Phone Number *
                    </label>
                    <input
                      id="signup-phone"
                      type="tel"
                      required
                      minLength={7}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="e.g. +91 98765 43210"
                      className="w-full min-h-[42px] rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#C2410C] focus:outline-none"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label
                      htmlFor="signup-email"
                      className="block text-xs font-medium text-stone-700 mb-1"
                    >
                      Owner Email *
                    </label>
                    <input
                      id="signup-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="owner@yourrestaurant.in"
                      className="w-full min-h-[42px] rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#C2410C] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="signup-password"
                      className="block text-xs font-medium text-stone-700 mb-1"
                    >
                      Password * (min 8 chars)
                    </label>
                    <input
                      id="signup-password"
                      type="password"
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Create password"
                      className="w-full min-h-[42px] rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#C2410C] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="signup-confirm-password"
                      className="block text-xs font-medium text-stone-700 mb-1"
                    >
                      Confirm Password *
                    </label>
                    <input
                      id="signup-confirm-password"
                      type="password"
                      required
                      minLength={8}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="w-full min-h-[42px] rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#C2410C] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="border-t border-stone-200 pt-3 space-y-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-stone-500">
                    Additional Restaurant Details (Optional)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="sm:col-span-2">
                      <label
                        htmlFor="signup-address"
                        className="block text-xs font-medium text-stone-700 mb-1"
                      >
                        Restaurant Address
                      </label>
                      <input
                        id="signup-address"
                        type="text"
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        placeholder="Street, Area, City & Pincode"
                        className="w-full min-h-[40px] rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#C2410C] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="signup-tagline"
                        className="block text-xs font-medium text-stone-700 mb-1"
                      >
                        Cuisine / Tagline
                      </label>
                      <input
                        id="signup-tagline"
                        type="text"
                        value={tagline}
                        onChange={(e) => setTagline(e.target.value)}
                        placeholder="e.g. Modern Indian & Tandoor"
                        className="w-full min-h-[40px] rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#C2410C] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="signup-gstin"
                        className="block text-xs font-medium text-stone-700 mb-1"
                      >
                        GSTIN
                      </label>
                      <input
                        id="signup-gstin"
                        type="text"
                        value={gstin}
                        onChange={(e) => setGstin(e.target.value)}
                        placeholder="Optional GSTIN"
                        className="w-full min-h-[40px] rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#C2410C] focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label
                        htmlFor="signup-upi"
                        className="block text-xs font-medium text-stone-700 mb-1"
                      >
                        Direct UPI ID (for counter QR billing)
                      </label>
                      <input
                        id="signup-upi"
                        type="text"
                        value={directUpiVpa}
                        onChange={(e) => setDirectUpiVpa(e.target.value)}
                        placeholder="e.g. restaurant@okicici"
                        className="w-full min-h-[40px] rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#C2410C] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[44px] rounded-xl bg-[#C2410C] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#9A3412] disabled:opacity-50 inline-flex items-center justify-center gap-2"
                >
                  <ShieldCheck className="h-4 w-4" />
                  {submitting ? 'Creating Account...' : 'Complete Sign Up & Open Dashboard'}
                </button>

                <div className="text-center pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setMode('LOGIN');
                    }}
                    className="text-xs font-medium text-stone-600 hover:text-stone-900 underline"
                  >
                    Already have a staff or owner account? Sign In
                  </button>
                </div>
              </form>
            </>
          ) : (
            <>
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500">
                  <Lock className="h-3.5 w-3.5" />
                  Staff &amp; Management Access
                </div>
                <h1 className="font-display text-2xl font-semibold text-stone-900">
                  Sign In to Operations
                </h1>
                <p className="text-xs text-stone-600">
                  Use your restaurant staff email and password for Owner, Manager, Waiter, Kitchen, or Cashier access.
                </p>
              </div>

              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label htmlFor="staff-email" className="block text-xs font-medium text-stone-700 mb-1">
                    Email
                  </label>
                  <input
                    id="staff-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@restaurant.in"
                    className="w-full min-h-[44px] rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#C2410C] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="staff-pass" className="block text-xs font-medium text-stone-700 mb-1">
                    Password
                  </label>
                  <input
                    id="staff-pass"
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full min-h-[44px] rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#C2410C] focus:outline-none"
                  />
                </div>

                {error && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[44px] rounded-xl bg-stone-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
                >
                  {submitting ? 'Signing In...' : 'Sign In'}
                </button>

                {requiresOwnerSignup && (
                  <div className="text-center pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setMode('SIGNUP');
                      }}
                      className="text-xs font-semibold text-[#C2410C] hover:underline"
                    >
                      New restaurant? Back to Owner Sign Up
                    </button>
                  </div>
                )}
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function getDefaultRouteForRole(role: StaffRole): string {
  if (role === StaffRole.KITCHEN) return '/staff/kitchen';
  if (role === StaffRole.WAITER) return '/staff/bill-requests';
  return '/admin/dashboard';
}
