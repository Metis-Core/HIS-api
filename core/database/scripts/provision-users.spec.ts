import 'reflect-metadata';
import { UserRole } from 'common/enums/userRoles.enum';
import { AccountStatus } from 'common/enums/userStatus.enum';
import { Department } from 'common/enums/department.enum';
import { PasswordPolicyService } from 'common/security/password-policy.service';
import { PasswordService } from 'common/services/password.service';
import { BOILERPLATE_PASSWORD, provisionUser } from './provision-users';

const DEMO_PASSWORD = 'Kiwi-Lantern-4827!';

const input = (password: string) => ({
  username: 'doctormetis',
  email: 'doctormetis@his.local',
  password,
  role: UserRole.DOCTOR,
  department: Department.OUTPATIENT_CLINIC,
  status: AccountStatus.PENDING_RESET,
});

describe('provisionUser', () => {
  const usersService = {
    findByEmailOrUsername: jest.fn(),
    create: jest.fn(),
  };
  const provision = (password: string) =>
    provisionUser(usersService as never, input(password));

  beforeEach(() => {
    jest.clearAllMocks();
    usersService.findByEmailOrUsername.mockResolvedValue(null);
  });

  it.each([
    ['the boilerplate password', BOILERPLATE_PASSWORD],
    ['a demo password', DEMO_PASSWORD],
  ])('creates the account with %s as a trusted provisioning', async (_, pw) => {
    // Act
    const outcome = await provision(pw);

    // Assert
    expect(outcome).toBe('created');
    expect(usersService.create).toHaveBeenCalledWith(
      expect.objectContaining({ password: pw }),
      { trustedProvisioning: true },
    );
  });

  it('accepts the boilerplate password under the trusted rules 1 to 8', async () => {
    // Arrange
    const policy = new PasswordPolicyService(new PasswordService());

    // Act
    const act = policy.assertAcceptable(
      BOILERPLATE_PASSWORD,
      { username: 'doctormetis', email: 'doctormetis@his.local' },
      { trustedProvisioning: true },
    );

    // Assert
    await expect(act).resolves.toBeUndefined();
  });

  it('refuses a temporary password that breaks the length rule', async () => {
    // Act
    const act = provision('Short@1a');

    // Assert
    await expect(act).rejects.toBeDefined();
    expect(usersService.create).not.toHaveBeenCalled();
  });

  it('skips an account that already exists', async () => {
    // Arrange
    usersService.findByEmailOrUsername.mockResolvedValue({ id: 'u1' });

    // Act
    const outcome = await provision(BOILERPLATE_PASSWORD);

    // Assert
    expect(outcome).toBe('skipped');
    expect(usersService.create).not.toHaveBeenCalled();
  });
});
