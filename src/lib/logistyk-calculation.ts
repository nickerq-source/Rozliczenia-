const round2 = (value: number) => Math.round(value * 100) / 100;

function nonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

/**
 * Apply the configured rate once to a positive residual, excluding booked sales
 * that earned an order commission in the same settlement scope.
 */
export function calculateLogisticsProfitShare(
  finalCashAfterAllTaxes: number,
  commissionedOrdersNet: number,
  rate: number
): { base: number; commission: number } {
  const base = round2(
    Math.max(0, nonNegative(finalCashAfterAllTaxes) - nonNegative(commissionedOrdersNet))
  );
  const commission = round2(base * nonNegative(rate));

  return { base, commission };
}
