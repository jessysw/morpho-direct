import { rm } from 'node:fs/promises';
// Remove only this project's generated output, never a caller-supplied path.
await rm(new URL('../dist/', import.meta.url), { recursive: true, force: true });
