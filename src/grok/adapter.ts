/**
 * Page hooks for the embedded chat.
 *
 * UNTESTED against a live Grok Bot session. Official docs describe the Grok Bot
 * desktop app, not a public web chat DOM, so these selectors are candidates
 * Jamie can patch in this one file after the first sign-in.
 */
export const CHAT_ADAPTER = {
  status: "untested" as const,
  composer: [
    "textarea[data-testid='composer']",
    "textarea[aria-label*='message' i]",
    "div[contenteditable='true'][role='textbox']",
    "footer textarea",
    "textarea",
  ],
  send: [
    "button[data-testid='send']",
    "button[aria-label*='send' i]",
    "button[type='submit']",
  ],
  replies: [
    "[data-testid='assistant-message']",
    "[data-message-author='assistant']",
    "article[data-role='assistant']",
    "[class*='assistant']",
  ],
  avatar: [
    "img[data-testid='bot-avatar']",
    "img[alt*='avatar' i]",
    "header img",
  ],
};

export interface PageResult {
  ok: boolean;
  text?: string;
  avatarUrl?: string;
  error?: string;
}

function script(body: string): string {
  return `(() => {\nconst selectors = ${JSON.stringify(CHAT_ADAPTER)};\nconst pick = (list) => {\n  for (const sel of list) {\n    const node = document.querySelector(sel);\n    if (node) return node;\n  }\n  return null;\n};\n${body}\n})()`;
}

export function probeScript(): string {
  return script(`
    const box = pick(selectors.composer);
    if (!box) return { ok: false, error: "Couldn't reach the chat. The message box was not on this page." };
    return { ok: true, text: "Message box found." };
  `);
}

export function avatarScript(): string {
  return script(`
    const img = pick(selectors.avatar);
    const src = img && img.getAttribute("src");
    if (!src) return { ok: false };
    return { ok: true, avatarUrl: src };
  `);
}

export function readReplyScript(): string {
  return script(`
    const nodes = [];
    for (const sel of selectors.replies) nodes.push(...document.querySelectorAll(sel));
    const last = nodes[nodes.length - 1];
    const text = last ? (last.innerText || "").trim() : "";
    return { ok: true, text };
  `);
}

export function sendScript(message: string): string {
  const payload = JSON.stringify(message);
  return script(`
    const text = ${payload};
    const box = pick(selectors.composer);
    if (!box) return { ok: false, error: "Couldn't reach the chat. The message box was not on this page." };
    box.focus();
    if (box.isContentEditable) {
      box.textContent = text;
      box.dispatchEvent(new InputEvent("input", { bubbles: true, data: text }));
    } else {
      const proto = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value");
      if (proto && proto.set) proto.set.call(box, text);
      else box.value = text;
      box.dispatchEvent(new Event("input", { bubbles: true }));
    }
    const button = pick(selectors.send);
    if (button) button.click();
    else box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }));
    return { ok: true };
  `);
}
