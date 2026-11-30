import { SetMetadata } from '@nestjs/common';

export const REQUIRE_IDEMPOTENCY_KEY = 'require_idempotency';

// Money/booking POSTs must send an Idempotency-Key header (P4.31). Checked by
// IdempotencyRequiredGuard; the global interceptor then stores the response.
export const RequireIdempotency = () => SetMetadata(REQUIRE_IDEMPOTENCY_KEY, true);
