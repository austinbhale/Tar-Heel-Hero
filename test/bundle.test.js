import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { build } from 'esbuild';

// The site serves the committed bundle, so changing a module without rebuilding would change nothing for players.
test('the bundle is up to date', async () => {
    const path = 'public/assets/js/bundle.js';
    const { outputFiles } = await build({ entryPoints: ['public/assets/js/init.js'], bundle: true, minify: true, write: false, outfile: path });
    const same = (await readFile(path, 'utf8')).replaceAll('\r\n', '\n') === outputFiles[0].text;
    assert.ok(same, 'run "npm run build" and commit the new bundle.js');
});
