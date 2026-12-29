import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AmendClinicRecordDto } from './amend-clinic-record.dto';

const check = async (reason: unknown) => {
  const dto = plainToInstance(AmendClinicRecordDto, {
    data: { vaccine: 'BCG' },
    reason,
  });
  const errors = await validate(dto);
  return { dto, problems: errors.map((error) => error.property) };
};

describe('AmendClinicRecordDto', () => {
  it('trims the reason before checking it', async () => {
    // Act
    const { dto, problems } = await check('  Wrong batch number  ');

    // Assert
    expect(problems).toEqual([]);
    expect(dto.reason).toBe('Wrong batch number');
  });

  it.each([
    ['missing', undefined],
    ['shorter than 3 characters once trimmed', '  ab  '],
    ['longer than 255 characters', 'x'.repeat(256)],
  ])('refuses a reason that is %s', async (_case, reason) => {
    // Act
    const { problems } = await check(reason);

    // Assert
    expect(problems).toEqual(['reason']);
  });
});
