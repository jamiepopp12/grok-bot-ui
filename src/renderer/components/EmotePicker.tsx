import type { EmoteClip } from "../emotes/manifest";
import { groupEmotes, lookupClipUrl, thumbFor } from "../emotes/manifest";

const LABELS: Record<string, string> = {
  core: "Core",
  gesture: "Gesture",
  dance: "Dance",
  hero: "Hero",
};

function playPreview(card: HTMLElement, play: boolean) {
  const node = card.querySelector("video");
  if (!node) return;
  if (!play) {
    node.pause();
    node.removeAttribute("src");
    node.load();
    return;
  }
  const preview = card.getAttribute("data-preview") ?? "";
  if (!preview) return;
  node.muted = true;
  node.loop = true;
  if (!node.src.endsWith(preview) && node.currentSrc !== preview) node.src = preview;
  node.currentTime = 0;
  void node.play().catch(() => undefined);
}

export function EmotePicker({
  clips,
  urls,
  poster,
  onPick,
  onClose,
}: {
  clips: EmoteClip[];
  urls: Map<string, string>;
  poster: string | null;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const groups = groupEmotes(clips);
  return (
    <div className="popbot-sheet" role="dialog" aria-label="Emotes" data-testid="emote-picker">
      <div className="popbot-sheet-head">
        <div>
          <p className="popbot-kicker">Emotes</p>
          <h2>Play a clip</h2>
        </div>
        <button type="button" className="popbot-winbtn" aria-label="Close emotes" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="popbot-emote-scroll">
        {groups.map((group) => (
          <section key={group.category}>
            <h3>{LABELS[group.category] ?? group.category}</h3>
            <div className="popbot-emote-grid">
              {group.clips.map((clip) => {
                const preview = lookupClipUrl(urls, clip.src) ?? (clip.fallback ? lookupClipUrl(urls, clip.fallback) : null);
                const thumb = thumbFor(clip, urls) ?? poster ?? "";
                return (
                  <button
                    key={clip.id}
                    type="button"
                    className="popbot-emote-card"
                    data-testid={`emote-${clip.id}`}
                    data-preview={preview ?? ""}
                    onClick={() => onPick(clip.id)}
                    onMouseEnter={(event) => playPreview(event.currentTarget, true)}
                    onMouseLeave={(event) => playPreview(event.currentTarget, false)}
                    onFocus={(event) => playPreview(event.currentTarget, true)}
                    onBlur={(event) => playPreview(event.currentTarget, false)}
                  >
                    <video muted playsInline preload="none" poster={thumb} />
                    <span>{clip.id}</span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
        {!groups.some((group) => group.category === "dance" || group.category === "hero") ? (
          <p className="popbot-note is-center">Dance and hero clips show up here when they are added.</p>
        ) : null}
      </div>
    </div>
  );
}
