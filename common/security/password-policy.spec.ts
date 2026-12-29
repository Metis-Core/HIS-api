import {
  containsPersonalDetails,
  hasConsecutiveSequence,
  hasKeyboardRun,
  isCommonPassword,
  PASSWORD_RULES,
  passwordPolicy,
  passwordProblems,
} from './password-policy';

const policy = { minLength: 12, maxLength: 128 };
const STRONG = 'Kiwi-Lantern-4827!';

describe('passwordPolicy', () => {
  it('defaults to twelve characters', () => {
    expect(passwordPolicy({}).minLength).toBe(12);
  });

  it('follows PASSWORD_MIN_LENGTH between 12 and 32', () => {
    expect(passwordPolicy({ PASSWORD_MIN_LENGTH: '16' }).minLength).toBe(16);
    expect(passwordPolicy({ PASSWORD_MIN_LENGTH: '99' }).minLength).toBe(32);
  });

  it('raises a PASSWORD_MIN_LENGTH below 12 to 12', () => {
    expect(passwordPolicy({ PASSWORD_MIN_LENGTH: '8' }).minLength).toBe(12);
  });

  it('falls back to the default for a value that is not a number', () => {
    expect(passwordPolicy({ PASSWORD_MIN_LENGTH: 'abc' }).minLength).toBe(12);
  });

  it('allows at most 128 characters', () => {
    expect(passwordPolicy({}).maxLength).toBe(128);
  });
});

describe('passwordProblems', () => {
  it('accepts a strong passphrase', () => {
    expect(passwordProblems(STRONG, policy)).toEqual([]);
  });

  it('accepts a passphrase made of spaces and dashes as having a symbol', () => {
    expect(passwordProblems('Blue lantern 4827 river', policy)).toEqual([]);
  });

  it('rule 1: requires the minimum length', () => {
    expect(passwordProblems('Kv7!mZq3p', policy)).toEqual([
      'be at least 12 characters',
    ]);
  });

  it('rule 1: caps the length so hashing cannot be abused', () => {
    expect(passwordProblems(`Kv7!${'mZqp'.repeat(40)}`, policy)).toEqual([
      'be at most 128 characters',
    ]);
  });

  it('rule 2: requires an upper-case letter', () => {
    expect(passwordProblems('kiwi-lantern-4827!', policy)).toEqual([
      'contain an upper-case letter',
    ]);
  });

  it('rule 3: requires a lower-case letter', () => {
    expect(passwordProblems('KIWI-LANTERN-4827!', policy)).toEqual([
      'contain a lower-case letter',
    ]);
  });

  it('rule 4: requires a number', () => {
    expect(passwordProblems('Kiwi-Lantern-Zebra!', policy)).toEqual([
      'contain a number',
    ]);
  });

  it('rule 5: requires a symbol', () => {
    expect(passwordProblems('KiwiLantern4827x', policy)).toEqual([
      'contain a symbol',
    ]);
  });

  it('rule 6: refuses three identical characters in a row', () => {
    expect(passwordProblems('Kiwi-Lantern-4827!!!', policy)).toEqual([
      'not repeat a character 3 or more times in a row',
    ]);
  });

  it('rule 6: allows a pair and letters that differ only by case', () => {
    expect(passwordProblems('Kiwi-Lantern-4827!!aAa', policy)).toEqual([]);
  });

  it('rule 7: refuses ascending and descending runs of 4, ignoring case', () => {
    expect(hasConsecutiveSequence('xAbCdx')).toBe(true);
    expect(hasConsecutiveSequence('x4321x')).toBe(true);
    expect(hasConsecutiveSequence('-WXYZ-')).toBe(true);
    expect(hasConsecutiveSequence('-zyxw-')).toBe(true);
  });

  it('rule 7: allows runs shorter than 4 and runs that change direction', () => {
    expect(hasConsecutiveSequence('abc-321-abca-1213')).toBe(false);
    expect(hasConsecutiveSequence('ab12ba21')).toBe(false);
  });

  it('rule 7: does not chain a digit into a letter', () => {
    expect(hasConsecutiveSequence('78 9a')).toBe(false);
  });

  it.each(['qwer', 'UIOP', 'asdf', 'zxcv', '7890'])(
    'rule 7: refuses the keyboard run %s',
    (run) => {
      expect(hasKeyboardRun(`x-${run}-x`)).toBe(true);
    },
  );

  it('rule 7: allows a keyboard run of only 3', () => {
    expect(hasKeyboardRun('x-qwe-x')).toBe(false);
  });

  it('rule 7: refuses keyboard runs backwards', () => {
    expect(hasKeyboardRun('x-poiu-x')).toBe(true);
    expect(hasKeyboardRun('x-lkjh-x')).toBe(true);
    expect(hasKeyboardRun('x-mnbv-x')).toBe(true);
    expect(hasKeyboardRun('x-0987-x')).toBe(true);
  });

  it('rule 7: reports a sequence through passwordProblems', () => {
    expect(passwordProblems('Kiwi-Lantern-abcd-4827', policy)).toEqual([
      'not contain a sequence such as abcd, 4321 or qwerty',
    ]);
  });

  it('rule 8: refuses the username, ignoring case', () => {
    expect(
      containsPersonalDetails('My-AMINA.nakato-9!', {
        username: 'amina.nakato',
      }),
    ).toBe(true);
  });

  it('rule 8: refuses the part of the email before the @', () => {
    expect(
      containsPersonalDetails('Lantern-nakato7-Kiwi', {
        email: 'Nakato7@his.local',
      }),
    ).toBe(true);
  });

  it('rule 8: refuses a first or last name', () => {
    expect(
      containsPersonalDetails('Kiwi-AMINA-4827', { firstName: 'Amina' }),
    ).toBe(true);
    expect(
      containsPersonalDetails('Kiwi-nakato-4827', { lastName: 'Nakato' }),
    ).toBe(true);
  });

  it('rule 8: ignores parts shorter than 3 characters', () => {
    expect(
      containsPersonalDetails('Kiwi-jo-4827', {
        username: 'jo',
        firstName: '',
      }),
    ).toBe(false);
  });

  it('rule 8: is only applied when a context is given', () => {
    expect(passwordProblems('Kiwi-Lantern-4827!', policy)).toEqual([]);
    expect(
      passwordProblems('Kiwi-Lantern-4827!', policy, { username: 'lantern' }),
    ).toEqual(['not contain your username, email or name']);
  });

  it('rule 9: refuses a common password, ignoring case', () => {
    expect(isCommonPassword('PASSWORD')).toBe(true);
  });

  it('rule 9: refuses a common password hidden by symbols and trailing digits', () => {
    expect(isCommonPassword('P-a-s-s-w-o-r-d')).toBe(true);
    expect(isCommonPassword('Password@2026')).toBe(true);
  });

  it('rule 9: does not match when a common word is only a substring', () => {
    expect(isCommonPassword('mypasswordisgreat')).toBe(false);
    expect(isCommonPassword(STRONG)).toBe(false);
  });

  it('rule 9: is reported by passwordProblems and can be left out', () => {
    expect(passwordProblems('Password@2026', policy)).toEqual([
      'not be a commonly used password',
    ]);
    expect(
      passwordProblems('Password@2026', policy, undefined, {
        includeCommonList: false,
      }),
    ).toEqual([]);
  });

  it('lists every failing rule in one go', () => {
    expect(passwordProblems('kvmzq', policy)).toEqual([
      'be at least 12 characters',
      'contain an upper-case letter',
      'contain a number',
      'contain a symbol',
    ]);
  });

  it('exposes the live-checkable rules with unique ids for the web app', () => {
    const ids = PASSWORD_RULES.map((rule) => rule.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([
      'min-length',
      'max-length',
      'upper-case',
      'lower-case',
      'number',
      'symbol',
      'no-repeats',
      'no-sequences',
    ]);
  });
});
