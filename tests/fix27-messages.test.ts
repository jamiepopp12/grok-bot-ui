import { describe, expect, it } from "vitest";
import { appendMessage, createMessage, formatTime, unreadCount, type MessageEntry } from "../src/renderer/messages/message-log";

describe("fix27 message log", () => {
  it("keeps only the last 50 by default", () => {
    let list: MessageEntry[] = [];
    for (let i = 0; i < 80; i += 1) list = appendMessage(list, createMessage(`m${i}`, "info", i));
    expect(list).toHaveLength(50);
    expect(list[0].text).toBe("m30");
    expect(list[49].text).toBe("m79");
  });

  it("honours a custom cap and a non-positive cap", () => {
    let list: MessageEntry[] = [];
    for (let i = 0; i < 5; i += 1) list = appendMessage(list, createMessage(`m${i}`, "info", i), 3);
    expect(list.map((m) => m.text)).toEqual(["m2", "m3", "m4"]);
    expect(appendMessage(list, createMessage("x"), 0)).toEqual([]);
  });

  it("orders newest last and does not mutate the input", () => {
    const a = createMessage("a", "info", 1);
    const b = createMessage("b", "error", 2);
    const base: MessageEntry[] = [a];
    const next = appendMessage(base, b);
    expect(base).toEqual([a]);
    expect(next.map((m) => m.text)).toEqual(["a", "b"]);
    expect(b.id).toBeGreaterThan(a.id);
  });

  it("counts unread by id", () => {
    const a = createMessage("a");
    const b = createMessage("b");
    const c = createMessage("c");
    expect(unreadCount([a, b, c], a.id)).toBe(2);
    expect(unreadCount([a, b, c], c.id)).toBe(0);
    expect(unreadCount([a, b, c], 0)).toBe(3);
  });

  it("formats local time as zero-padded HH:MM:SS", () => {
    expect(formatTime(new Date(2024, 0, 2, 3, 4, 5).getTime())).toBe("03:04:05");
    expect(formatTime(new Date(2024, 5, 9, 23, 59, 59).getTime())).toBe("23:59:59");
    expect(formatTime(new Date(2024, 5, 9, 0, 0, 0).getTime())).toBe("00:00:00");
  });
});
