/** Local read-aloud for the desk. It does not use the call secretary's speech switch. */
export function speakOffice(text: string): void {
  const spoken = text.replace(/\s+/g, " ").trim();
  if (!spoken || typeof window === "undefined" || !window.speechSynthesis) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(spoken.slice(0, 700));
  utter.lang = "en-US";
  utter.rate = 1;
  window.speechSynthesis.speak(utter);
}
