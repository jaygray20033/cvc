import { Role } from '@cvc/shared';

import { useAuth } from '@/features/auth/AuthContext';
import { isCnSourcingOnlyRoles } from '@/lib/i18n';

import CnSourcingWorkspacePage from './CnSourcingWorkspacePage';
import FieldInspectionPage from './FieldInspectionPage';
import SalesPipelinePage from './SalesPipelinePage';

export default function StaffOverviewPage() {
  const { activeRole, me } = useAuth();
  if (activeRole === Role.Inspector) {
    return <FieldInspectionPage defaultTab="visits" />;
  }
  if (isCnSourcingOnlyRoles(me?.roles)) {
    return <CnSourcingWorkspacePage />;
  }
  return <SalesPipelinePage defaultTab="pipeline" />;
}
