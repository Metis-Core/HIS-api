import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { PasswordService } from 'common/services/password.service';
import {
  PasswordContext,
  passwordPolicy,
  passwordProblems,
} from './password-policy';

const PWNED_RANGE_URL = 'https://api.pwnedpasswords.com/range/';
const PWNED_TIMEOUT_MS = 3000;

export const BREACHED_PASSWORD_MESSAGE =
  'password has appeared in a known data breach; choose another';
export const REUSED_PASSWORD_MESSAGE =
  'choose a password different from your current one';

export interface PasswordCheckOptions {
  trustedProvisioning?: boolean;
  currentPasswordHash?: string | null;
}

@Injectable()
export class PasswordPolicyService {
  private readonly logger = new Logger(PasswordPolicyService.name);

  constructor(private readonly passwords: PasswordService) {}

  async assertAcceptable(
    password: string,
    context: PasswordContext,
    { trustedProvisioning, currentPasswordHash }: PasswordCheckOptions = {},
  ): Promise<void> {
    const messages: string[] = [];
    const problems = passwordProblems(password, passwordPolicy(), context, {
      includeCommonList: !trustedProvisioning,
    });
    if (problems.length > 0) {
      messages.push(`password must ${problems.join(', ')}`);
    }
    if (
      currentPasswordHash &&
      (await this.passwords.verify(currentPasswordHash, password))
    ) {
      messages.push(REUSED_PASSWORD_MESSAGE);
    }
    if (
      messages.length === 0 &&
      !trustedProvisioning &&
      (await this.isBreached(password))
    ) {
      messages.push(BREACHED_PASSWORD_MESSAGE);
    }
    if (messages.length > 0) throw new BadRequestException(messages);
  }

  async isBreached(password: string): Promise<boolean> {
    const digest = createHash('sha1')
      .update(password)
      .digest('hex')
      .toUpperCase();
    const prefix = digest.slice(0, 5);
    const suffix = digest.slice(5);
    try {
      const response = await fetch(`${PWNED_RANGE_URL}${prefix}`, {
        headers: { 'Add-Padding': 'true' },
        signal: AbortSignal.timeout(PWNED_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`Breach check answered ${response.status}`);
      }
      const body = await response.text();
      return body.split(/\r?\n/).some((line) => {
        const [candidate, count] = line.trim().split(':');
        return candidate === suffix && Number.parseInt(count, 10) > 0;
      });
    } catch (error) {
      this.logger.warn(
        `Breach check skipped: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }
}
