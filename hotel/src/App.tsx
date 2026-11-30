import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ToastProvider } from './components/ui/ToastProvider';
import { StaffAuthProvider } from './lib/api';
import { HomePage } from './pages/HomePage';
import { CustomerMenuPage } from './pages/customer/CustomerMenuPage';
import { StaffLoginPage } from './pages/staff/StaffLoginPage';
import { KitchenPage } from './pages/staff/KitchenPage';
import { WaiterPage } from './pages/staff/WaiterPage';
import { AdminOverviewView } from './pages/admin/AdminOverviewView';
import { AdminMenuView } from './pages/admin/AdminMenuView';
import { AdminTablesQrView } from './pages/admin/AdminTablesQrView';
import { AdminBillingView } from './pages/admin/AdminBillingView';
import { AdminReportsView } from './pages/admin/AdminReportsView';
import { AdminStaffSettingsView } from './pages/admin/AdminStaffSettingsView';

export default function App() {
  return (
    <ToastProvider>
      <StaffAuthProvider>
        <BrowserRouter>
          <Routes>
            {/* Landing / Quick Demo Entry */}
            <Route path="/" element={<HomePage />} />

            {/* Customer QR Table Ordering & Bill Journey */}
            <Route path="/r/:restaurantSlug/t/:tablePublicId" element={<CustomerMenuPage />} />
            <Route path="/r/:restaurantSlug/cart" element={<CustomerMenuPage />} />
            <Route path="/r/:restaurantSlug/session/:sessionPublicId" element={<CustomerMenuPage />} />
            <Route path="/r/:restaurantSlug/bill/:billPublicId" element={<CustomerMenuPage />} />

            {/* Staff Operational Portals */}
            <Route path="/staff/login" element={<StaffLoginPage />} />
            <Route path="/staff/kitchen" element={<KitchenPage />} />
            <Route path="/staff/bill-requests" element={<WaiterPage />} />
            <Route path="/staff/tables" element={<WaiterPage />} />
            <Route path="/staff/orders" element={<WaiterPage />} />
            <Route path="/staff/bills/:billId" element={<WaiterPage />} />
            <Route path="/staff/payments" element={<WaiterPage />} />

            {/* Owner / Manager Admin Console */}
            <Route path="/admin/login" element={<StaffLoginPage />} />
            <Route path="/admin/dashboard" element={<AdminOverviewView />} />
            <Route path="/admin/orders" element={<AdminBillingView initialTab="ORDERS" />} />
            <Route path="/admin/sessions" element={<AdminBillingView initialTab="ORDERS" />} />
            <Route path="/admin/bill-requests" element={<AdminBillingView initialTab="ACTIVE_BILLS" />} />
            <Route path="/admin/bills" element={<AdminBillingView initialTab="BILLS" />} />
            <Route path="/admin/payments" element={<AdminBillingView initialTab="PAYMENTS" />} />
            <Route path="/admin/customers" element={<AdminBillingView initialTab="CUSTOMERS" />} />
            <Route path="/admin/menu/categories" element={<AdminMenuView />} />
            <Route path="/admin/menu/items" element={<AdminMenuView />} />
            <Route path="/admin/tables" element={<AdminTablesQrView />} />
            <Route path="/admin/qr-codes" element={<AdminTablesQrView />} />
            <Route path="/admin/reports" element={<AdminReportsView />} />
            <Route path="/admin/staff" element={<AdminStaffSettingsView initialTab="STAFF" />} />
            <Route path="/admin/settings" element={<AdminStaffSettingsView initialTab="SETTINGS" />} />
            <Route path="/admin/audit-logs" element={<AdminStaffSettingsView initialTab="AUDIT" />} />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </StaffAuthProvider>
    </ToastProvider>
  );
}
