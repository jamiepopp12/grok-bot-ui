/** Placeholder lines when no xAI key is saved. They never pretend to be Grok. */
export function offlineDeskReply(userText: string): string {
  const text = userText.toLowerCase();
  if (/\btime\b/.test(text)) {
    return "Ugh, the clock again. Look at the corner of the screen, Jamie. I will not invent the time until Grok is connected.";
  }
  if (/\b(hello|hi|hey)\b/.test(text)) {
    return "Yes, yes, the desk hears you. Save the xAI key and I will stop stalling and actually answer.";
  }
  if (/\bmute\b|\bteams\b/.test(text)) {
    return "The big mute control closes the microphone. Use it when the room is on a call. I still take typed notes.";
  }
  return "I heard that. I cannot ask Grok until the xAI key is saved, so this is just me holding the throne.";
}
