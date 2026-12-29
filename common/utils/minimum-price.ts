import { BadRequestException } from '@nestjs/common';

export const priceFloor = (
  listPrice: number,
  minimum: number | null | undefined,
): number => minimum ?? listPrice;

export function assertMinimumWithinPrice(
  price: number,
  minimum: number | null | undefined,
): void {
  if (minimum != null && minimum > price) {
    throw new BadRequestException(
      `The lowest price (${minimum}) cannot be higher than the price (${price})`,
    );
  }
}

export function assertUpdatedMinimum(
  current: { price: number; minimum: number | null },
  changes: { price?: number; minimum?: number | null },
): void {
  assertMinimumWithinPrice(
    changes.price ?? current.price,
    changes.minimum !== undefined ? changes.minimum : current.minimum,
  );
}
