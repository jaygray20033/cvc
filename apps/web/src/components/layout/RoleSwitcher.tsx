import type { Role } from '@cvc/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import { useToast } from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';

import { roleHomePath } from './role-nav';

/**
 * F7 — Real multi-role active-role selector (ONLY rendered when an authenticated
 * account legitimately holds > 1 assigned role; replaces the legacy role switcher).
 */
export function RoleSwitcher() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const { availableRoles, activeRole, switchRole } = useAuth();
  const [busy, setBusy] = useState(false);

  if (availableRoles.length <= 1 || !activeRole) return null;

  const handleSwitch = async (nextRole: Role) => {
    if (nextRole === activeRole || busy) return;
    setBusy(true);
    try {
      await switchRole(nextRole);
      const roleLabel = t(`roles.${nextRole}`);
      pushToast(t('roles.switchSuccess', { role: roleLabel }));
      navigate(roleHomePath(nextRole));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : t('errors.unexpectedError'), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="inline-flex items-center gap-2">
      <label
        htmlFor="active-role-select"
        className="hidden text-[11px] font-semibold text-muted sm:inline"
      >
        {t('roles.activeRoleLabel')}
      </label>
      <select
        id="active-role-select"
        aria-label={t('roles.activeRoleLabel')}
        disabled={busy}
        value={activeRole}
        onChange={(e) => void handleSwitch(e.target.value as Role)}
        className="h-9 rounded-md border border-line bg-surface px-2.5 text-xs font-semibold text-ink"
      >
        {availableRoles.map((role) => (
          <option key={role} value={role}>
            {t(`roles.${role}`)}
          </option>
        ))}
      </select>
    </div>
  );
}
