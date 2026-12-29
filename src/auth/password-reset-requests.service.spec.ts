import { EventEmitter2 } from '@nestjs/event-emitter';
import { Repository } from 'typeorm';
import { AccountStatus } from 'common/enums/userStatus.enum';
import { PasswordPolicyService } from 'common/security/password-policy.service';
import { PasswordService } from 'common/services/password.service';
import { User } from 'src/users/entities/user.entity';
import { UsersService } from 'src/users/users.service';
import { PasswordResetRequestedEvent } from './events/password-reset-requested.event';
import { PasswordResetRequestsService } from './password-reset-requests.service';

const lookup = {
  addSelect: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  getOne: jest.fn(),
};
const usersRepository = { createQueryBuilder: jest.fn(() => lookup) };
const events = { emit: jest.fn() };
const service = new PasswordResetRequestsService(
  new UsersService(
    usersRepository as unknown as Repository<User>,
    {} as PasswordService,
    {} as PasswordPolicyService,
    events as unknown as EventEmitter2,
  ),
  events as unknown as EventEmitter2,
);

const account = (status: AccountStatus) => ({
  id: 'u-1',
  username: 'amina.nakato',
  status,
});

describe('PasswordResetRequestsService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each([AccountStatus.ACTIVE, AccountStatus.PENDING_RESET])(
    'passes the request on for a %s account',
    async (status) => {
      // Arrange
      lookup.getOne.mockResolvedValue(account(status));
      // Act
      await service.request('amina.nakato');
      // Assert
      expect(events.emit).toHaveBeenCalledWith(
        PasswordResetRequestedEvent.channel,
        new PasswordResetRequestedEvent('u-1', 'amina.nakato'),
      );
    },
  );

  it.each([AccountStatus.SUSPENDED, AccountStatus.INACTIVE])(
    'ignores the request for a %s account',
    async (status) => {
      // Arrange
      lookup.getOne.mockResolvedValue(account(status));
      // Act
      await service.request('amina.nakato');
      // Assert
      expect(events.emit).not.toHaveBeenCalled();
    },
  );

  it('ignores a name that matches no account', async () => {
    // Arrange
    lookup.getOne.mockResolvedValue(null);
    // Act
    const act = service.request('nobody@example.com');
    // Assert
    await expect(act).resolves.toBeUndefined();
    expect(events.emit).not.toHaveBeenCalled();
  });
});
