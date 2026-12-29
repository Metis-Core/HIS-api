export class PasswordResetRequestedEvent {
  static readonly channel = 'auth.password_reset_requested';

  constructor(
    readonly userId: string,
    readonly username: string,
  ) {}
}
