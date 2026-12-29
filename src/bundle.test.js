import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { build } from 'esbuild';

// The site serves the committed files, so changing a module without rebuilding would change nothing for players.
test('the built files are up to date', async () => {
    const entryPoints = { bundle: 'src/init.js', 'how-to-play': 'src/how-to-play.js', stage: 'src/stage.js' };
    const { outputFiles } = await build({
        entryPoints, bundle: true, format: 'esm', external: ['./stage.js'], minify: true, write: false, outdir: 'public/assets/js',
    });
    for (const { path, text } of outputFiles) {
        const same = (await readFile(path, 'utf8')).replaceAll('\r\n', '\n') === text;
        assert.ok(same, `run "npm run build" and commit the new ${path}`);
    }
});
