import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { OwnerAuthPanel, getDefaultRouteForRole } from '../../components/OwnerAuthPanel';
import { useStaffAuth } from '../../lib/api';

export function StaffLoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { staff } = useStaffAuth();
  const fromPath = (location.state as { from?: string } | null)?.from;

  useEffect(() => {
    if (staff) {
      navigate(fromPath || getDefaultRouteForRole(staff.role), { replace: true });
    }
  }, [staff, navigate, fromPath]);

  return (
    <OwnerAuthPanel
      contextLabel="Operations Console"
      onSuccess={(authedStaff) => {
        navigate(fromPath || getDefaultRouteForRole(authedStaff.role), { replace: true });
      }}
    />
  );
}
