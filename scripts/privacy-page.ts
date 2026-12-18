import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Keep the policy usable as a single offline file, including its typefaces.
async function asset(path: string, type: string) {
  const bytes = await readFile(path);
  return `data:${type};base64,${bytes.toString('base64')}`;
}

async function styles() {
  const site = await readFile('docs/site.css', 'utf8');
  const palette = site.match(/:root\s*\{[^}]+\}/)?.[0];
  const faces = site.match(/@font-face\s*\{[^}]+\}/g);
  assert.ok(palette && faces?.length, 'Missing website palette or font declarations');
  const fonts = await Promise.all(faces.map(async face => {
    const path = face.match(/url\((assets\/fonts\/[\w-]+\.woff2)\)/)?.[1];
    assert.ok(path, 'Expected a local WOFF2 font');
    return face.replace(path, await asset('docs/' + path, 'font/woff2'));
  }));
  const licenses = await Promise.all(['dm-sans', 'newsreader'].map(name =>
    readFile(`docs/assets/fonts/${name}-OFL.txt`, 'utf8')));
  const css = await readFile('dev/website/privacy.css', 'utf8');
  return [palette, ...fonts, `/*\n${licenses.join('\n')}*/`,
    css.replace('assets/lake.webp', await asset('docs/assets/lake.webp', 'image/webp'))].join('\n');
}

export async function privacyPage(): Promise<string> {
  const source = await readFile('src/ui/privacy.html', 'utf8');
  const main = source.match(/<main><header[^>]*>[\s\S]*?<\/header>([\s\S]*?)<\/main>/)?.[1];
  const updated = main?.match(/<p>Last updated <time[^>]*>[^<]+<\/time>\.<\/p>\s*$/)?.[0];
  assert.ok(main && updated, 'Expected the extension policy and its update date');

  const links: string[] = [];
  const policy = main.replace(updated, '').replace(/<h2>([^<]+)<\/h2>/g, (_, title: string) => {
    const id = title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    links.push(`<li><a href="#${id}">${title}</a></li>`);
    return `<h2 id="${id}" tabindex="-1">${title}</h2>`;
  });
  assert.ok(links.length, 'Missing policy sections');
  const logo = await asset('public/icons/icon-128.png', 'image/png');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#fdf9ef">
<title>Privacy policy — TabSensei</title>
<link rel="canonical" href="https://tabsensei.github.io/tabsensei/privacy/">
<link rel="icon" href="${logo}">
<style>
${await styles()}</style>
</head>
<body id="top">
<header>
  <div class="bar">
    <a class="brand" href="../index.html"><img src="${logo}" alt="" width="50" height="50">TabSensei</a>
    <a class="home" href="../index.html"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg>Back to home</a>
  </div>
  <h1>Privacy <em>policy</em></h1>
  ${updated.trim()}
</header>
<main>
  <nav aria-label="Policy sections">
    <p>On this page</p>
    <ol>
      ${links.join('\n      ')}
    </ol>
  </nav>
  <article aria-label="TabSensei privacy policy">${policy}
    <a class="contact" href="mailto:tabsensei.support@gmail.com">Contact TabSensei support <span aria-hidden="true">↗</span></a>
    <aside>If you view this page on GitHub Pages, GitHub logs your IP address for security. This happens when you visit the website. The extension works offline.</aside>
  </article>
</main>
<footer>
  <a href="../index.html">TabSensei</a>
  <a href="https://github.com/TabSensei/tabsensei">GitHub</a>
  <a href="#top">Back to top <span aria-hidden="true">↑</span></a>
</footer>
</body>
</html>\n`;
}
