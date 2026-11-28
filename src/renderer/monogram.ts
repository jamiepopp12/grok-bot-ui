/** Initials disc for a teammate who has no portrait. */
export function monogramUrl(label: string, accent: string): string {
  const letters = label.replace(/[^A-Za-z]/g, "").slice(0, 2).toUpperCase() || "?";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><circle cx="128" cy="128" r="128" fill="${accent}"/><text x="128" y="156" text-anchor="middle" font-family="Arial,sans-serif" font-size="104" font-weight="700" fill="#04141c">${letters}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
