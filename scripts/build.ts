import { build, context } from 'esbuild';
import type { Plugin } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

// One allowlist for initial copying and static-resource watching. No development
// masters, exporters, demos or screenshots enter the runtime distribution.
const resources: readonly (readonly [string, string])[] = [
  ['manifest.json', 'manifest.json'],
  ['LICENSE', 'LICENSE'],
  ...['theme.css', 'popup.html', 'popup.css', 'help.html', 'help.css', 'privacy.html'].map(name => [`src/ui/${name}`, `ui/${name}`] as const),
  ...['icon-16.png', 'icon-32.png', 'icon-128.png']
    .map(name => [`public/icons/${name}`, `icons/${name}`] as const),
  ['dev/artwork/upstream/LICENSE.txt', 'licenses/artwork-source.txt'],
  ['THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_NOTICES.md'],
  ...['lucide', 'tldts', 'tldts-core'].map(name => [`node_modules/${name}/LICENSE`, `licenses/${name}.txt`] as const),
  ['public/vendor/PSL-LICENSE.txt', 'vendor/PSL-LICENSE.txt'],
];
const resourcePlugin: Plugin = {
  name: 'runtime-resources',
  setup(builder) {
    // esbuild watches both files and their containing directories, including an
    // editor's atomic save (rename). Each rebuild reruns this entry-point loader.
    builder.onLoad({ filter: /src[/\\]background[/\\]index\.ts$/ }, async ({ path }) => ({
      contents: await readFile(path, 'utf8'), loader: 'ts',
      watchFiles: resources.map(([source]) => resolve(source)),
      watchDirs: [...new Set(resources.map(([source]) => dirname(resolve(source))))],
    }));
    // esbuild serializes builds and awaits async onEnd hooks. A later resource
    // edit cannot race an earlier copy pass. Reload only after the ready message.
    builder.onEnd(async result => {
      if (result.errors.length) return;
      for (const [source, destination] of resources) {
        await mkdir(dirname(`dist/${destination}`), { recursive: true });
        await cp(source, `dist/${destination}`);
      }
      // Share the offline documents with the popup and keep navigation inside it.
      await writeFile('dist/ui/popup-help.html', (await readFile('src/ui/help.html', 'utf8'))
        .replace('class="quick-help"', 'class="quick-help action-popup"')
        .replace('<main>', '<main><a class="back" href="popup.html">Back to commands</a>')
        .replace('href="privacy.html"', 'href="popup-privacy.html"'));
      await writeFile('dist/ui/popup-privacy.html', (await readFile('src/ui/privacy.html', 'utf8'))
        .replace('<body>', '<body class="action-popup">')
        .replace('href="help.html"', 'href="popup-help.html"'));
      await writeFile('dist/vendor/PSL-NOTICE.txt',
        'Public Suffix List data is distributed under MPL-2.0.\nSource: https://publicsuffix.org/list/public_suffix_list.dat\nBundled via the pinned tldts and tldts-core packages; see package licenses.\n');
      const manifest = JSON.parse(await readFile('dist/manifest.json', 'utf8')) as { version: string };
      console.log(`Build ready: TabSensei ${manifest.version} (worker and runtime resources)`);
    });
  },
};
await rm('dist', { recursive: true, force: true });
const options = {
  entryPoints: { background: 'src/background/index.ts', 'ui/popup': 'src/ui/popup.ts', 'ui/guide': 'src/ui/guide.ts' }, outdir: 'dist',
  bundle: true, format: 'esm' as const, platform: 'browser' as const,
  target: 'chrome123', sourcemap: false, legalComments: 'inline' as const,
  plugins: [resourcePlugin],
};
if (process.argv.includes('--watch')) {
  const watcher = await context(options);
  await watcher.watch();
  console.log('Watching TypeScript, HTML, CSS, icons, manifest and notices. Wait for Build ready, then reload the extension.');
  const stop = async () => { await watcher.dispose(); process.exit(); };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
} else {
  await build(options);
}
