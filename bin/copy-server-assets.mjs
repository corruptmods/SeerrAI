#!/usr/bin/env node
/**
 * Copies the server's email templates and translations into dist/ after
 * tsc, keeping their folders below server/templates and server/i18n.
 */
import { cpSync, globSync } from 'node:fs';
import { join, relative } from 'node:path';

const copy = (pattern, from, to) => {
  for (const file of globSync(pattern)) {
    cpSync(file, join(to, relative(from, file)));
  }
};

copy('server/templates/**/*.{html,pug}', 'server/templates', 'dist/templates');
copy('server/i18n/locale/*.json', 'server/i18n', 'dist/i18n');
