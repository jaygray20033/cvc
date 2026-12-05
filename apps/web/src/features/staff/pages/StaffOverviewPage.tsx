import { Role } from '@cvc/shared';

import { useAuth } from '@/features/auth/AuthContext';

import FieldInspectionPage from './FieldInspectionPage';
import SalesPipelinePage from './SalesPipelinePage';

export default function StaffOverviewPage() {
  const { activeRole } = useAuth();
  if (activeRole === Role.Inspector) {
    return <FieldInspectionPage defaultTab="visits" />;
  }
  return <SalesPipelinePage defaultTab="pipeline" />;
}
