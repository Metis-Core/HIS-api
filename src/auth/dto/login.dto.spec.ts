import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { LoginDto } from './login.dto';

describe('LoginDto', () => {
  it('still accepts an 8 character password set under the old rules', async () => {
    // Arrange
    const dto = plainToInstance(LoginDto, {
      identifier: 'amina.nakato',
      password: 'Clinic20',
    });

    // Act
    const errors = await validate(dto);

    // Assert
    expect(errors).toEqual([]);
  });

  it('refuses a password shorter than 8 characters', async () => {
    // Arrange
    const dto = plainToInstance(LoginDto, {
      identifier: 'amina.nakato',
      password: 'short',
    });

    // Act
    const errors = await validate(dto);

    // Assert
    expect(errors).toHaveLength(1);
  });
});
