import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { SIGN_IN_STATUSES } from 'src/users/user-access.policy';
import { UsersService } from 'src/users/users.service';
import { PasswordResetRequestedEvent } from './events/password-reset-requested.event';

@Injectable()
export class PasswordResetRequestsService {
  constructor(
    private readonly usersService: UsersService,
    private readonly events: EventEmitter2,
  ) {}

  async request(identifier: string): Promise<void> {
    const user = await this.usersService.findByEmailOrUsername(identifier);
    if (!user || !SIGN_IN_STATUSES.includes(user.status)) return;
    this.events.emit(
      PasswordResetRequestedEvent.channel,
      new PasswordResetRequestedEvent(user.id, user.username),
    );
  }
}
