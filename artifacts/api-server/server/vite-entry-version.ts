import { nanoid } from "nanoid";

/**
 * Keep the browser cache-buster fixed for this Vite server's lifetime.
 * An arbitrary new ?v= URL on every document adds another retained module to
 * Vite's module graph. A new server still gets a fresh version.
 */
export function createPreviewEntryVersion(version = nanoid()) {
  return (html: string) => html.replace(
    'src="/src/main.tsx"',
    `src="/src/main.tsx?v=${version}"`,
  );
}
