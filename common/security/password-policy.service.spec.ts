import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import {
  BREACHED_PASSWORD_MESSAGE,
  PasswordPolicyService,
  REUSED_PASSWORD_MESSAGE,
} from './password-policy.service';

const STRONG = 'Kiwi-Lantern-4827!';
const context = { username: 'amina.nakato', email: 'amina.nakato@his.local' };

const sha1 = (value: string) =>
  createHash('sha1').update(value).digest('hex').toUpperCase();

const rangeResponse = (body: string, ok = true) =>
  ({
    ok,
    status: ok ? 200 : 503,
    text: () => Promise.resolve(body),
  }) as Response;

describe('PasswordPolicyService', () => {
  const passwords = { verify: jest.fn(), hash: jest.fn() };
  let service: PasswordPolicyService;
  let fetchMock: jest.SpyInstance;

  const messagesOf = async (act: Promise<void>): Promise<string[]> => {
    const error = await act.then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).getResponse()['message'] as string[];
  };

  beforeEach(() => {
    jest.clearAllMocks();
    service = new PasswordPolicyService(passwords);
    fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(
        rangeResponse('0000000000000000000000000000000000A:0'),
      );
  });

  afterEach(() => fetchMock.mockRestore());

  it('accepts a strong password that is not in any breach', async () => {
    // Act
    const act = service.assertAcceptable(STRONG, context);

    // Assert
    await expect(act).resolves.toBeUndefined();
  });

  it('rule 8: refuses a password containing the username', async () => {
    // Act
    const messages = await messagesOf(
      service.assertAcceptable('Kiwi-amina.NAKATO-4827!', context),
    );

    // Assert
    expect(messages).toEqual([
      'password must not contain your username, email or name',
    ]);
  });

  it('rule 9: refuses a common password through the list', async () => {
    // Act
    const messages = await messagesOf(
      service.assertAcceptable('Password@2026', context),
    );

    // Assert
    expect(messages).toEqual(['password must not be a commonly used password']);
  });

  it('combines the failing rules in the existing message style', async () => {
    // Act
    const messages = await messagesOf(
      service.assertAcceptable('kiwilantern4827', context),
    );

    // Assert
    expect(messages).toEqual([
      'password must contain an upper-case letter, contain a symbol',
    ]);
  });

  it('rule 10: refuses a password found in a breach', async () => {
    // Arrange
    fetchMock.mockResolvedValue(
      rangeResponse(`${sha1(STRONG).slice(5)}:42\r\nABCDEF:0`),
    );

    // Act
    const messages = await messagesOf(
      service.assertAcceptable(STRONG, context),
    );

    // Assert
    expect(messages).toEqual([BREACHED_PASSWORD_MESSAGE]);
    expect(BREACHED_PASSWORD_MESSAGE).toBe(
      'password has appeared in a known data breach; choose another',
    );
  });

  it('rule 10: sends only the 5 character prefix, asking for padding', async () => {
    // Act
    await service.assertAcceptable(STRONG, context);

    // Assert
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      `https://api.pwnedpasswords.com/range/${sha1(STRONG).slice(0, 5)}`,
    );
    expect(init.headers).toEqual({ 'Add-Padding': 'true' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('rule 10: accepts a padding entry whose count is 0', async () => {
    // Arrange
    fetchMock.mockResolvedValue(rangeResponse(`${sha1(STRONG).slice(5)}:0`));

    // Act
    const act = service.assertAcceptable(STRONG, context);

    // Assert
    await expect(act).resolves.toBeUndefined();
  });

  it('rule 10: accepts the password when the service times out', async () => {
    // Arrange
    fetchMock.mockRejectedValue(
      new DOMException(
        'The operation was aborted due to timeout',
        'TimeoutError',
      ),
    );

    // Act
    const act = service.assertAcceptable(STRONG, context);

    // Assert
    await expect(act).resolves.toBeUndefined();
  });

  it('rule 10: accepts the password when the network fails', async () => {
    // Arrange
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));

    // Act
    const act = service.assertAcceptable(STRONG, context);

    // Assert
    await expect(act).resolves.toBeUndefined();
  });

  it('rule 10: accepts the password when the service answers with an error', async () => {
    // Arrange
    fetchMock.mockResolvedValue(rangeResponse('', false));

    // Act
    const act = service.assertAcceptable(STRONG, context);

    // Assert
    await expect(act).resolves.toBeUndefined();
  });

  it('rule 10: is not asked when a local rule already refused the password', async () => {
    // Act
    await messagesOf(service.assertAcceptable('short', context));

    // Assert
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rule 11: refuses the current password', async () => {
    // Arrange
    passwords.verify.mockResolvedValue(true);

    // Act
    const messages = await messagesOf(
      service.assertAcceptable(STRONG, context, {
        currentPasswordHash: 'stored-hash',
      }),
    );

    // Assert
    expect(passwords.verify).toHaveBeenCalledWith('stored-hash', STRONG);
    expect(messages).toEqual([REUSED_PASSWORD_MESSAGE]);
    expect(REUSED_PASSWORD_MESSAGE).toBe(
      'choose a password different from your current one',
    );
  });

  it('rule 11: accepts a password that differs from the current one', async () => {
    // Arrange
    passwords.verify.mockResolvedValue(false);

    // Act
    const act = service.assertAcceptable(STRONG, context, {
      currentPasswordHash: 'stored-hash',
    });

    // Assert
    await expect(act).resolves.toBeUndefined();
  });

  it('trusted provisioning: skips the common list and the breach check', async () => {
    // Act
    const act = service.assertAcceptable(
      'Password@2026',
      { username: 'doctormetis', email: 'doctormetis@his.local' },
      { trustedProvisioning: true },
    );

    // Assert
    await expect(act).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('trusted provisioning: still enforces rules 1 to 8', async () => {
    // Act
    const messages = await messagesOf(
      service.assertAcceptable('ChangeMe1234', context, {
        trustedProvisioning: true,
      }),
    );

    // Assert
    expect(messages).toEqual([
      'password must contain a symbol, not contain a sequence such as abcd, 4321 or qwerty',
    ]);
  });
});
