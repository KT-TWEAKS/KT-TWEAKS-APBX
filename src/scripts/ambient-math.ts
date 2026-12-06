export function smooth(value: number): number {
  const bounded = Math.max(0, Math.min(1, value));
  return bounded * bounded * (3 - 2 * bounded);
}

export function mix(from: number, to: number, amount: number): number {
  return from + (to - from) * amount;
}

export function calculatePointBudget(width: number, gpu: boolean, quality: number): number {
  return (gpu ? (width < 600 ? 10_500 : 23_000) : width < 600 ? 2_200 : 4_300) * quality;
}

export function calculateDpr(
  width: number,
  height: number,
  deviceDpr: number,
  gpu: boolean,
  quality: number,
): number {
  const pixelCap = Math.sqrt(1_900_000 / Math.max(1, width * height));
  return Math.min(deviceDpr || 1, gpu ? 1.5 : 1.15, pixelCap) * Math.sqrt(quality);
}
