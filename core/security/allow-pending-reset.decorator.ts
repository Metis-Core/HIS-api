import { SetMetadata } from '@nestjs/common';

export const ALLOW_PENDING_RESET_KEY = 'allowPendingReset';

export const AllowPendingReset = () =>
  SetMetadata(ALLOW_PENDING_RESET_KEY, true);
