import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { Repository } from 'typeorm';
import { AccountStatus } from 'common/enums/userStatus.enum';
import { PasswordService } from 'common/services/password.service';
import { UsersService } from 'src/users/users.service';
import { AuthService } from './auth.service';
import { AuthToken } from './entities/auth-token.entity';

describe('AuthService', () => {
  let service: AuthService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        {
          provide: AuthService,
          useValue: {},
        },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});

describe('AuthService.completeOnboarding', () => {
  const usersService = { findOne: jest.fn(), update: jest.fn() };
  const service = new AuthService(
    usersService as unknown as UsersService,
    {} as JwtService,
    {} as ConfigService,
    {} as PasswordService,
    {} as Repository<AuthToken>,
  );

  beforeEach(() => jest.clearAllMocks());

  it('records when the user first finishes the welcome tour', async () => {
    // Arrange
    usersService.findOne.mockResolvedValue({ id: 'u1', onboardedAt: null });
    usersService.update.mockImplementation(
      (id: string, changes: { onboardedAt: Date }) =>
        Promise.resolve({ id, ...changes }),
    );

    // Act
    const user = await service.completeOnboarding('u1');

    // Assert
    const [id, changes] = usersService.update.mock.calls[0] as [
      string,
      { onboardedAt: Date },
    ];
    expect(id).toBe('u1');
    expect(changes.onboardedAt).toBeInstanceOf(Date);
    expect(user.onboardedAt).toBeInstanceOf(Date);
  });

  it('keeps the first date when the tour is finished again', async () => {
    // Arrange
    const first = new Date('2026-12-01T08:00:00Z');
    usersService.findOne.mockResolvedValue({ id: 'u1', onboardedAt: first });

    // Act
    const user = await service.completeOnboarding('u1');

    // Assert
    expect(usersService.update).not.toHaveBeenCalled();
    expect(user.onboardedAt).toEqual(first);
  });
});

describe('AuthService.me', () => {
  const usersService = { findOne: jest.fn() };
  const service = new AuthService(
    usersService as unknown as UsersService,
    {} as JwtService,
    {} as ConfigService,
    {} as PasswordService,
    {} as Repository<AuthToken>,
  );

  beforeEach(() => jest.clearAllMocks());

  it.each([
    [AccountStatus.PENDING_RESET, true],
    [AccountStatus.ACTIVE, false],
  ])(
    'says whether a %s account must choose a new password',
    async (status, mustResetPassword) => {
      // Arrange
      usersService.findOne.mockResolvedValue({
        id: 'u1',
        status,
        passwordHash: 'secret',
      });

      // Act
      const sent = JSON.parse(JSON.stringify(await service.me('u1'))) as {
        mustResetPassword: boolean;
      };

      // Assert
      expect(sent.mustResetPassword).toBe(mustResetPassword);
      expect(sent).not.toHaveProperty('passwordHash');
    },
  );
});
