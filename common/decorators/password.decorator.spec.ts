import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ChangePasswordDTO } from 'src/auth/dto/change-password.dto';
import { CreateUserDto } from 'src/users/dto/create-user.dto';
import { ProvisionUserDto } from 'src/users/dto/provision-user.dto';
import { UpdateUserDto } from 'src/users/dto/update-user.dto';

const account = {
  email: 'amina.nakato@his.local',
  username: 'amina.nakato',
  role: 'NURSE',
  department: 'TRIAGE',
};

const messagesFor = async <T extends object>(
  type: new () => T,
  plain: object,
  property: string,
): Promise<string[]> => {
  const errors = await validate(plainToInstance(type, plain));
  return errors
    .filter((error) => error.property === property)
    .flatMap((error) => Object.values(error.constraints ?? {}));
};

describe('IsPassword', () => {
  it('refuses a weak password when creating a user', async () => {
    // Act
    const messages = await messagesFor(
      CreateUserDto,
      { ...account, password: 'Password1' },
      'password',
    );

    // Assert
    expect(messages).toEqual([
      'password must be at least 12 characters, contain a symbol, not be a commonly used password',
    ]);
  });

  it('accepts a strong password when creating a user', async () => {
    // Act
    const messages = await messagesFor(
      CreateUserDto,
      { ...account, password: 'Kiwi-Lantern-4827!' },
      'password',
    );

    // Assert
    expect(messages).toEqual([]);
  });

  it('refuses a commonly used password when creating a user', async () => {
    // Act
    const messages = await messagesFor(
      CreateUserDto,
      { ...account, password: 'Password@2026' },
      'password',
    );

    // Assert
    expect(messages).toEqual(['password must not be a commonly used password']);
  });

  it('refuses a weak password when an admin sets one on edit', async () => {
    // Act
    const messages = await messagesFor(
      UpdateUserDto,
      { password: 'Clinic2026' },
      'password',
    );

    // Assert
    expect(messages).toHaveLength(1);
  });

  it('refuses a weak new password when changing password', async () => {
    // Act
    const messages = await messagesFor(
      ChangePasswordDTO,
      { currentPassword: 'x', newPassword: 'Kiwi-Lantern-4827!!!' },
      'newPassword',
    );

    // Assert
    expect(messages).toEqual([
      'password must not repeat a character 3 or more times in a row',
    ]);
  });

  it('says a password that is not text must be a string', async () => {
    // Act
    const messages = await messagesFor(
      CreateUserDto,
      { ...account, password: 12345678 },
      'password',
    );

    // Assert
    expect(messages).toEqual(['password must be a string']);
  });
});

describe('IsProvisioningPassword', () => {
  it('accepts a common password, since it is replaced at first sign-in', async () => {
    // Act
    const messages = await messagesFor(
      ProvisionUserDto,
      { ...account, password: 'Password@2026' },
      'password',
    );

    // Assert
    expect(messages).toEqual([]);
  });

  it('still refuses a password that breaks rules 1 to 7', async () => {
    // Act
    const messages = await messagesFor(
      ProvisionUserDto,
      { ...account, password: 'ChangeMe@12' },
      'password',
    );

    // Assert
    expect(messages).toEqual(['password must be at least 12 characters']);
  });

  it('accepts the boilerplate password', async () => {
    // Act
    const messages = await messagesFor(
      ProvisionUserDto,
      { ...account, password: 'ChangeMe@Metis2026' },
      'password',
    );

    // Assert
    expect(messages).toEqual([]);
  });
});
