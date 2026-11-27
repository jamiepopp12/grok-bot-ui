export function resampleLinear(
  input: Float32Array,
  fromRate: number,
  toRate: number,
): Float32Array {
  if (fromRate === toRate) return input.slice();
  if (input.length === 0 || fromRate <= 0 || toRate <= 0) return new Float32Array();
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLength);
  const last = input.length - 1;
  for (let i = 0; i < outLength; i++) {
    const src = i * ratio;
    const left = Math.min(last, Math.floor(src));
    const right = Math.min(last, left + 1);
    const mix = src - left;
    out[i] = (input[left] ?? 0) * (1 - mix) + (input[right] ?? 0) * mix;
  }
  return out;
}
