import { User } from 'src/users/entities/user.entity';
import { priceChangeNote } from './receipt-pdf.service';

const charge = (overrides: Partial<Parameters<typeof priceChangeNote>[0]>) => ({
  unitPrice: 25000,
  listUnitPrice: 25000,
  priceAdjustmentReason: null,
  priceAdjustedAt: null,
  priceAdjustedBy: null,
  ...overrides,
});

describe('priceChangeNote', () => {
  it('says nothing about a line charged at its list price', () => {
    expect(priceChangeNote(charge({}))).toBeNull();
  });

  it('shows the original price, who lowered it, when and why', () => {
    expect(
      priceChangeNote(
        charge({
          unitPrice: 20000,
          priceAdjustmentReason: ' Student, cannot afford the full fee ',
          priceAdjustedAt: new Date('2026-06-12T09:00:00Z'),
          priceAdjustedBy: { username: 'demo.accountant' } as User,
        }),
      ),
    ).toBe(
      'Discounted from 25,000 by demo.accountant on 12 Jun 2026: Student, cannot afford the full fee',
    );
  });

  it('marks a raised price as raised', () => {
    expect(priceChangeNote(charge({ unitPrice: 30000 }))).toBe(
      'Raised from 25,000',
    );
  });
});
