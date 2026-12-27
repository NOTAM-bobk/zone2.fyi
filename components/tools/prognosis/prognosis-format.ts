/** Shared formatting for the Prognosis tool and its subcomponents. */

export function formatVo2(value: number | null): string {
  return value === null ? "—" : value.toFixed(1);
}

/** Percentage slowdown from marathon shape, or an em dash when negligible. */
export function formatShapeEffect(percent: number): string {
  return percent >= 0.05 ? `+${percent.toFixed(1)}%` : "—";
}
