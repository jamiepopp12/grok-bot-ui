/** ISimpleAudioVolume accepts 0 to 1. 1 is full clean level. Above 1 is not applied. */
export const CALL_VOLUME_MAX = 1;
export const CALL_VOLUME_DEFAULT = 1;

/** Boost is considered only below this level. */
const BOOST_BELOW = 0.99;

/** Clamp to [0, 1]. A non-finite value falls back to the default (1). */
export function callSessionLevel(value: number): number {
  if (!Number.isFinite(value)) return CALL_VOLUME_DEFAULT;
  return Math.min(CALL_VOLUME_MAX, Math.max(0, value));
}

/** True when the session sits below full level and the (clamped) target is higher than it. */
export function shouldBoostVolume(before: number, target: number = CALL_VOLUME_MAX): boolean {
  if (!Number.isFinite(before)) return false;
  if (!(before >= 0 && before < BOOST_BELOW)) return false;
  return callSessionLevel(target) > before;
}

/** One log line for a volume change, e.g. "call volume 42% -> 100%". Levels are clamped to 0..1. */
export function formatVolumeResult(before: number, after: number): string {
  const pct = (value: number): string =>
    Number.isFinite(value) ? `${Math.round(callSessionLevel(value) * 100)}%` : "unknown";
  return `call volume ${pct(before)} -> ${pct(after)}`;
}

export const CALL_VOLUME_NOTE =
  "Grok Bot's own session volume, through WASAPI ISimpleAudioVolume. 100% is as loud as that stream can be without extra gain. Windows will not accept a level above 100%, and boosting the samples past that clips. This does not change the speaker master volume.";
