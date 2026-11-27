export function encodeInt16(pcm: Float32Array): Int16Array {
  const ints = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    const sample = Math.max(-1, Math.min(1, pcm[i] ?? 0));
    ints[i] = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
  }
  return ints;
}

export function decodeInt16(ints: Int16Array): Float32Array {
  const pcm = new Float32Array(ints.length);
  for (let i = 0; i < ints.length; i++) {
    const sample = ints[i] ?? 0;
    pcm[i] = sample < 0 ? sample / 0x8000 : sample / 0x7fff;
  }
  return pcm;
}

export function int16Bytes(pcm: Float32Array): Uint8Array {
  const ints = encodeInt16(pcm);
  return new Uint8Array(ints.buffer, ints.byteOffset, ints.byteLength);
}
