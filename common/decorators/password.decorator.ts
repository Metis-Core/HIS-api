import { registerDecorator, ValidationOptions } from 'class-validator';
import {
  passwordProblems,
  PasswordProblemOptions,
} from 'common/security/password-policy';

function passwordDecorator(
  problemOptions: PasswordProblemOptions,
  options?: ValidationOptions,
): PropertyDecorator {
  const problemsOf = (value: string) =>
    passwordProblems(value, undefined, undefined, problemOptions);
  return (target, propertyKey) =>
    registerDecorator({
      name: 'isPassword',
      target: target.constructor,
      propertyName: propertyKey as string,
      options,
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' && problemsOf(value).length === 0,
        defaultMessage: (args) =>
          typeof args?.value === 'string'
            ? `password must ${problemsOf(args.value).join(', ')}`
            : 'password must be a string',
      },
    });
}

export function IsPassword(options?: ValidationOptions): PropertyDecorator {
  return passwordDecorator({}, options);
}

export function IsProvisioningPassword(
  options?: ValidationOptions,
): PropertyDecorator {
  return passwordDecorator({ includeCommonList: false }, options);
}
