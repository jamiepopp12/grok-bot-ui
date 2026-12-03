import type { EmoteClip } from "../emotes/manifest";
import { groupEmotes, lookupClipUrl, thumbFor } from "../emotes/manifest";

const LABELS: Record<string, string> = {
  core: "Core",
  gesture: "Gesture",
  dance: "Dance",
  hero: "Hero",
};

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
                    onClick={() => onPick(clip.id)}
                  >
                    <video
                      muted
                      playsInline
                      preload="metadata"
                      poster={thumb}
                      src={preview ?? undefined}
                      onMouseEnter={(event) => {
                        const node = event.currentTarget;
                        node.currentTime = 0;
                        void node.play().catch(() => undefined);
                      }}
                      onMouseLeave={(event) => {
                        const node = event.currentTarget;
                        node.pause();
                        node.currentTime = 0;
                      }}
                    />
                    <span>{clip.id}</span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
        {!groups.some((group) => group.category === "dance" || group.category === "hero") ? (
          <p className="popbot-note">Dance and hero clips show up here when they are added.</p>
        ) : null}
      </div>
    </div>
  );
}
