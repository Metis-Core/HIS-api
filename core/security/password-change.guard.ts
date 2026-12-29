import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccountStatus } from 'common/enums/userStatus.enum';
import type { AuthenticatedUser } from 'common/interfaces/authenticated-user.interface';
import { ALLOW_PENDING_RESET_KEY } from './allow-pending-reset.decorator';
import { PasswordChangeRequiredException } from './password-change-required.exception';

@Injectable()
export class PasswordChangeGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const allowed = this.reflector.getAllAndOverride<boolean>(
      ALLOW_PENDING_RESET_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (allowed) return true;

    const { user } = context
      .switchToHttp()
      .getRequest<{ user?: Pick<AuthenticatedUser, 'status'> }>();
    if (user?.status === AccountStatus.PENDING_RESET) {
      throw new PasswordChangeRequiredException();
    }
    return true;
  }
}
