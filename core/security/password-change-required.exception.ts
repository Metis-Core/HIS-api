import { ForbiddenException } from '@nestjs/common';

export class PasswordChangeRequiredException extends ForbiddenException {
  static readonly code = 'PASSWORD_CHANGE_REQUIRED';

  constructor() {
    super({
      code: PasswordChangeRequiredException.code,
      message: 'Choose a new password to continue.',
    });
  }
}
