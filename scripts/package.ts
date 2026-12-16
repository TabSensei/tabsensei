import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { strFromU8, unzipSync, zipSync } from 'fflate';

export async function releasePath(): Promise<string> {
  const manifest = JSON.parse(await readFile('manifest.json', 'utf8')) as { version: string };
  return `release/tabsensei-${manifest.version}.zip`;
}

export async function filesUnder(root: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(join(root, prefix), { withFileTypes: true });
  const paths: string[] = [];
  for (const entry of entries) {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) paths.push(...await filesUnder(root, name));
    else if (entry.isFile()) paths.push(name);
    else throw new Error('Unexpected nonregular build output');
  }
  return paths.sort();
}

export async function packageExtension(): Promise<string> {
  const files: Record<string, [Uint8Array, { mtime: Date }]> = {};
  for (const name of await filesUnder('dist')) {
    files[name] = [await readFile(join('dist', name)), { mtime: new Date(2020, 0, 1) }];
  }
  const manifestBytes = files['manifest.json'];
  if (!manifestBytes) throw new Error('Missing manifest');
  const { version } = JSON.parse(strFromU8(manifestBytes[0])) as { version: string };
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid version');
  await mkdir('release', { recursive: true });
  const path = `release/tabsensei-${version}.zip`;
  const zip = zipSync(files, { level: 9 });
  await writeFile(path, zip);
  await rm('release/extracted', { recursive: true, force: true });
  for (const [name, bytes] of Object.entries(unzipSync(zip))) {
    const target = join('release/extracted', name);
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, bytes);
  }
  console.log(`Packaged ${path} (${zip.length} bytes), extracted to release/extracted`);
  return path;
}

if (import.meta.main) await packageExtension();
