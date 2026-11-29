/** Express the stored decimal rate exactly, including legacy rates finer than a basis point.
 * @param {number} rate */
function decimalRate(rate) {
  const [digits, exponent = "0"] = String(rate).split("e");
  const places = (digits.split(".")[1]?.length ?? 0) - Number(exponent);
  return {
    numerator: BigInt(digits.replace(".", "")) * 10n ** BigInt(Math.max(0, -places)),
    denominator: 10n ** BigInt(Math.max(0, places)),
  };
}

/** Add both tax bands before rounding the final liability to the nearest grosz.
 * @param {number} lowerCents @param {number} lowerRate @param {number} upperCents
 * @param {number} upperRate @param {number} reductionCents */
export function incomeTaxForBands(lowerCents, lowerRate, upperCents = 0, upperRate = 0, reductionCents = 0) {
  if (![lowerCents, upperCents, reductionCents, lowerRate, upperRate].every(Number.isFinite)) return 0;
  const lower = decimalRate(lowerRate), upper = decimalRate(upperRate);
  const unit = lower.denominator > upper.denominator ? lower.denominator : upper.denominator;
  const total = BigInt(lowerCents) * lower.numerator * (unit / lower.denominator)
    + BigInt(upperCents) * upper.numerator * (unit / upper.denominator) - BigInt(reductionCents) * unit;
  return total <= 0n ? 0 : Number((2n * total + unit) / (2n * unit)) / 100;
}
