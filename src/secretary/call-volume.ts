/** ISimpleAudioVolume accepts 0 to 1. 1 is full clean level. Above 1 is not applied. */
export const CALL_VOLUME_MAX = 1;
export const CALL_VOLUME_DEFAULT = 1;

export function callSessionLevel(value: number): number {
  if (!Number.isFinite(value)) return CALL_VOLUME_DEFAULT;
  return Math.min(CALL_VOLUME_MAX, Math.max(0, value));
}

export const CALL_VOLUME_NOTE =
  "Grok Bot's own session volume, through WASAPI ISimpleAudioVolume. 100% is as loud as that stream can be without extra gain. Windows will not accept a level above 100%, and boosting the samples past that clips. This does not change the speaker master volume.";
