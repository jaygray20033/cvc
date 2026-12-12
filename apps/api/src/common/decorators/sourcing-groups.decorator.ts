import type { SourcingGroup } from '@cvc/shared';
import { SetMetadata } from '@nestjs/common';

export const SOURCING_GROUPS_KEY = 'sourcing_groups';

// H5.1 — Restricts an internal sourcing route to callers holding one of the
// given sourcing sub-roles (`vn_intake`, `vn_intake_lead`, `cn_sourcing`,
// `cn_sourcing_lead`), verified fresh from the DB (`user_roles` or active
// `sourcing_staff_profiles`). Platform `admin` users pass automatically.
export const SourcingGroups = (...groups: SourcingGroup[]) =>
  SetMetadata(SOURCING_GROUPS_KEY, groups);
