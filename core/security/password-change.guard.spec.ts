import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccountStatus } from 'common/enums/userStatus.enum';
import { AllowPendingReset } from './allow-pending-reset.decorator';
import { PasswordChangeGuard } from './password-change.guard';
import { PasswordChangeRequiredException } from './password-change-required.exception';

class Routes {
  @AllowPendingReset()
  changePassword(this: void): void {}

  listPatients(this: void): void {}
}

const contextFor = (
  user: { status: AccountStatus } | undefined,
  handler: () => void = Routes.prototype.listPatients,
) =>
  ({
    getHandler: () => handler,
    getClass: () => Routes,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as unknown as ExecutionContext;

describe('PasswordChangeGuard', () => {
  const guard = new PasswordChangeGuard(new Reflector());

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('stops someone with a temporary password from using the app', () => {
    // Arrange
    const context = contextFor({ status: AccountStatus.PENDING_RESET });
    // Act
    const act = () => guard.canActivate(context);
    // Assert
    expect(act).toThrow(PasswordChangeRequiredException);
  });

  it('lets someone with a temporary password choose a new one', () => {
    // Arrange
    const context = contextFor(
      { status: AccountStatus.PENDING_RESET },
      Routes.prototype.changePassword,
    );
    // Act
    const allowed = guard.canActivate(context);
    // Assert
    expect(allowed).toBe(true);
  });

  it('lets an active user through', () => {
    // Arrange
    const context = contextFor({ status: AccountStatus.ACTIVE });
    // Act
    const allowed = guard.canActivate(context);
    // Assert
    expect(allowed).toBe(true);
  });

  it('leaves public routes to their own checks', () => {
    // Arrange
    const context = contextFor(undefined);
    // Act
    const allowed = guard.canActivate(context);
    // Assert
    expect(allowed).toBe(true);
  });
});
