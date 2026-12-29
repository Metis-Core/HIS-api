import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { IS_PUBLIC_KEY } from 'common/decorators/public.decorator';
import { ALLOW_PENDING_RESET_KEY } from 'core/security/allow-pending-reset.decorator';
import { AuthThrottlerGuard } from 'core/security/auth-throttler.guard';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PasswordResetRequestsService } from './password-reset-requests.service';

const passwordResetRequests = { request: jest.fn() };

const handlerOf = (method: string): object =>
  Object.getOwnPropertyDescriptor(AuthController.prototype, method)
    ?.value as object;

const metadataOf = (key: string, method: string): unknown =>
  Reflect.getMetadata(key, handlerOf(method));

describe('AuthController', () => {
  let controller: AuthController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot([{ name: 'auth', ttl: 60_000, limit: 5 }]),
      ],
      controllers: [AuthController],
      providers: [
        AuthThrottlerGuard,
        {
          provide: AuthService,
          useValue: {
            login: jest.fn(),
            refresh: jest.fn(),
            logout: jest.fn(),
            me: jest.fn(),
            changePassword: jest.fn(),
          },
        },
        {
          provide: PasswordResetRequestsService,
          useValue: passwordResetRequests,
        },
      ],
    }).compile();

    controller = module.get<AuthController>(AuthController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('rate-limits login, but not token refresh', () => {
    // Arrange
    const guardsOf = (method: string): unknown[] =>
      (Reflect.getMetadata(
        '__guards__',
        Object.getOwnPropertyDescriptor(AuthController.prototype, method)
          ?.value as object,
      ) as unknown[]) ?? [];
    // Act
    const loginGuards = guardsOf('login');
    const refreshGuards = guardsOf('refresh');
    // Assert
    expect(loginGuards).toContain(AuthThrottlerGuard);
    expect(refreshGuards).not.toContain(AuthThrottlerGuard);
  });

  it('lets anyone ask for a password reset, with the sign-in rate limit', () => {
    // Arrange
    const method = 'requestPasswordReset';
    // Act
    const isPublic = metadataOf(IS_PUBLIC_KEY, method);
    const guards = metadataOf('__guards__', method);
    // Assert
    expect(isPublic).toBe(true);
    expect(guards).toContain(AuthThrottlerGuard);
  });

  it('gives the same answer whether or not the account exists', async () => {
    // Arrange
    passwordResetRequests.request.mockResolvedValue(undefined);
    // Act
    const known = await controller.requestPasswordReset({
      identifier: 'amina.nakato',
    });
    const unknown = await controller.requestPasswordReset({
      identifier: 'nobody@example.com',
    });
    // Assert
    expect(passwordResetRequests.request).toHaveBeenCalledWith('amina.nakato');
    expect(known).toEqual(unknown);
    expect(known).toEqual({
      status: 'success',
      data: {
        message:
          'If that account exists, your administrators have been asked to reset your password.',
      },
    });
  });

  it('publishes the password policy to anyone as just the length bounds', () => {
    // Arrange
    const method = 'policy';
    // Act
    const isPublic = metadataOf(IS_PUBLIC_KEY, method);
    const policy = controller.policy();
    // Assert
    expect(isPublic).toBe(true);
    expect(Object.keys(policy).sort()).toEqual(['maxLength', 'minLength']);
    expect(policy.minLength).toBeGreaterThanOrEqual(12);
    expect(policy.maxLength).toBe(128);
  });

  it('keeps only profile, password change and sign-out open with a temporary password', () => {
    // Arrange
    const open = ['me', 'changePassword', 'logout'];
    const closed = ['updateMe', 'completeOnboarding'];
    // Act
    const allowed = (method: string) =>
      metadataOf(ALLOW_PENDING_RESET_KEY, method) === true;
    // Assert
    expect(open.filter(allowed)).toEqual(open);
    expect(closed.filter(allowed)).toEqual([]);
  });
});
