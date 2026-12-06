const M_PER_FT = 0.3048;
const M_PER_MI = 1609.344;

export interface DistanceLabel {
  primary: string;
  secondary: string;
}

/** US units first: feet under 0.1 mi, else miles. Metric second: m under 1 km, else km. */
export function formatDistance(meters: number): DistanceLabel {
  const miles = meters / M_PER_MI;
  const primary =
    miles < 0.1
      ? `${Math.round(meters / M_PER_FT).toLocaleString("en-US")} ft`
      : `${miles.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} mi`;
  const secondary =
    meters < 1000
      ? `${Math.round(meters).toLocaleString("en-US")} m`
      : `${(meters / 1000).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} km`;
  return { primary, secondary };
}

export function formatAcres(acres: number): string {
  const digits = acres < 10 ? 2 : 1;
  return `${acres.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })} ac`;
}
