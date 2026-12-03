import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/*
 * Imported first by a test file whose settings.json must be its own: points
 * CONFIG_DIRECTORY at a fresh folder before anything reads it, so test files
 * running side by side don't write over each other's settings, and nothing
 * is left behind in ./config.
 */
const dir = mkdtempSync(join(tmpdir(), 'seerr-config-'));
process.env.CONFIG_DIRECTORY = dir;
process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
