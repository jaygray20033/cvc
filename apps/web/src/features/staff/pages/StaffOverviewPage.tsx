import { Role } from '@cvc/shared';
import { Navigate } from 'react-router-dom';

import { useAuth } from '@/features/auth/AuthContext';
import { isCnSourcingOnlyRoles } from '@/lib/i18n';

import FieldInspectionPage from './FieldInspectionPage';
import SalesPipelinePage from './SalesPipelinePage';

export default function StaffOverviewPage() {
  const { activeRole, me } = useAuth();
  if (activeRole === Role.Inspector) {
    return <FieldInspectionPage defaultTab="visits" />;
  }
  if (activeRole === Role.Sales) {
    return (
      <Navigate
        replace
        to={isCnSourcingOnlyRoles(me?.roles) ? '/app/staff/cn-sourcing' : '/app/staff/vn-intake'}
      />
    );
  }
  return <SalesPipelinePage defaultTab="pipeline" />;
}
