import { COMMON_PASSWORDS } from './common-passwords';

const DEFAULT_MIN_LENGTH = 12;
const LOWEST_MIN_LENGTH = 12;
const HIGHEST_MIN_LENGTH = 32;
const MIN_PERSONAL_PART_LENGTH = 3;
const MIN_SEQUENCE_LENGTH = 4;

export const PASSWORD_MAX_LENGTH = 128;

const KEYBOARD_RUNS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1234567890'];

export interface PasswordPolicy {
  minLength: number;
  maxLength: number;
}

export interface PasswordContext {
  username?: string | null;
  email?: string | null;
  firstName?: string | null;
  lastName?: string | null;
}

export interface PasswordRule {
  id: string;
  label: (policy: PasswordPolicy) => string;
  test: (password: string, policy: PasswordPolicy) => boolean;
}

export function passwordPolicy(
  env: Record<string, string | undefined> = process.env,
): PasswordPolicy {
  const configured = Number.parseInt(env.PASSWORD_MIN_LENGTH ?? '', 10);
  const minLength = Number.isFinite(configured)
    ? Math.min(Math.max(configured, LOWEST_MIN_LENGTH), HIGHEST_MIN_LENGTH)
    : DEFAULT_MIN_LENGTH;
  return { minLength, maxLength: PASSWORD_MAX_LENGTH };
}

export function hasRepeatedCharacters(password: string): boolean {
  return /(.)\1\1/.test(password);
}

function charKind(char: string): 'digit' | 'letter' | null {
  if (/[0-9]/.test(char)) return 'digit';
  if (/[a-z]/.test(char)) return 'letter';
  return null;
}

export function hasConsecutiveSequence(password: string): boolean {
  const chars = [...password.toLowerCase()];
  let run = 1;
  let step = 0;
  for (let i = 1; i < chars.length; i++) {
    const kind = charKind(chars[i]);
    const delta = chars[i].charCodeAt(0) - chars[i - 1].charCodeAt(0);
    const continues =
      kind !== null &&
      kind === charKind(chars[i - 1]) &&
      Math.abs(delta) === 1 &&
      (run === 1 || delta === step);
    if (continues) {
      step = delta;
      run += 1;
      if (run >= MIN_SEQUENCE_LENGTH) return true;
    } else {
      run = 1;
      step = 0;
    }
  }
  return false;
}

export function hasKeyboardRun(password: string): boolean {
  const lower = password.toLowerCase();
  return KEYBOARD_RUNS.some((run) =>
    [run, [...run].reverse().join('')].some((direction) => {
      for (let i = 0; i + MIN_SEQUENCE_LENGTH <= direction.length; i++) {
        if (lower.includes(direction.slice(i, i + MIN_SEQUENCE_LENGTH))) {
          return true;
        }
      }
      return false;
    }),
  );
}

export function hasPredictableSequence(password: string): boolean {
  return hasConsecutiveSequence(password) || hasKeyboardRun(password);
}

export function isCommonPassword(password: string): boolean {
  const lower = password.toLowerCase();
  const stripped = lower.replace(/[^a-z0-9]/g, '');
  return [lower, stripped, stripped.replace(/\d+$/, '')].some(
    (candidate) => candidate !== '' && COMMON_PASSWORDS.has(candidate),
  );
}

export function personalParts(context: PasswordContext): string[] {
  return [
    context.username,
    context.email?.split('@')[0],
    context.firstName,
    context.lastName,
  ]
    .map((part) => part?.trim().toLowerCase() ?? '')
    .filter((part) => part.length >= MIN_PERSONAL_PART_LENGTH);
}

export function containsPersonalDetails(
  password: string,
  context: PasswordContext,
): boolean {
  const lower = password.toLowerCase();
  return personalParts(context).some((part) => lower.includes(part));
}

export const PASSWORD_RULES: readonly PasswordRule[] = [
  {
    id: 'min-length',
    label: (policy) => `be at least ${policy.minLength} characters`,
    test: (password, policy) => password.length >= policy.minLength,
  },
  {
    id: 'max-length',
    label: (policy) => `be at most ${policy.maxLength} characters`,
    test: (password, policy) => password.length <= policy.maxLength,
  },
  {
    id: 'upper-case',
    label: () => 'contain an upper-case letter',
    test: (password) => /[A-Z]/.test(password),
  },
  {
    id: 'lower-case',
    label: () => 'contain a lower-case letter',
    test: (password) => /[a-z]/.test(password),
  },
  {
    id: 'number',
    label: () => 'contain a number',
    test: (password) => /[0-9]/.test(password),
  },
  {
    id: 'symbol',
    label: () => 'contain a symbol',
    test: (password) => /[^A-Za-z0-9]/.test(password),
  },
  {
    id: 'no-repeats',
    label: () => 'not repeat a character 3 or more times in a row',
    test: (password) => !hasRepeatedCharacters(password),
  },
  {
    id: 'no-sequences',
    label: () => 'not contain a sequence such as abcd, 4321 or qwerty',
    test: (password) => !hasPredictableSequence(password),
  },
];

export const COMMON_PASSWORD_PROBLEM = 'not be a commonly used password';
export const PERSONAL_DETAILS_PROBLEM =
  'not contain your username, email or name';

export interface PasswordProblemOptions {
  includeCommonList?: boolean;
}

export function passwordProblems(
  password: string,
  policy: PasswordPolicy = passwordPolicy(),
  context?: PasswordContext,
  { includeCommonList = true }: PasswordProblemOptions = {},
): string[] {
  const problems = PASSWORD_RULES.filter(
    (rule) => !rule.test(password, policy),
  ).map((rule) => rule.label(policy));
  if (includeCommonList && isCommonPassword(password)) {
    problems.push(COMMON_PASSWORD_PROBLEM);
  }
  if (context && containsPersonalDetails(password, context)) {
    problems.push(PERSONAL_DETAILS_PROBLEM);
  }
  return problems;
}
