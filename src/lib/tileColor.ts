/** A stable, muted color for the tile of something that has no picture. */
export function tileColor(name: string): string {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return `hsl(${Math.abs(hash) % 360} 42% 38%)`;
}
