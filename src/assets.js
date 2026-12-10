import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

// Adds a short hash of the file's contents to its URL ("/app.css?v=1a2b3c4d"), so a browser
// fetches the new file right after a deploy instead of reusing the copy it cached.
const cache = new Map();
export function asset(urlPath) {
  if (!cache.has(urlPath)) {
    let version = '';
    try {
      version = createHash('sha256').update(readFileSync(path.join(publicDir, urlPath))).digest('hex').slice(0, 10);
    } catch {
      // Missing file: serve the plain path.
    }
    cache.set(urlPath, version ? `${urlPath}?v=${version}` : urlPath);
  }
  return cache.get(urlPath);
}
