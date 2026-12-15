import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('./demo.css', import.meta.url), 'utf8');
const escapeHTML = (value: string) => value.replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]!);

/** Presentation only: callers own URLs, document titles, tab IDs and fixture state. */
export function demoPage(title: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHTML(title)}</title><style>${css}</style></head>
<body><main>
<p class="eyebrow">Example workspace · Northbank Fieldnotes</p>
<h1>A little room to think.</h1>
<p class="intro">A neighborhood library project, a few useful references,<br>
and a reading list for a quieter afternoon.</p>
<section class="cards" aria-label="Research and reading">
<article><p class="card-label">01 / Research notes</p>
<h2>A place to pause.</h2>
<p>Notes from the fictional Northbank reading room: a window seat, warm task lighting, and shelves within easy reach.</p>
<span class="card-note">Mira Chen · Design notebook · 6 min read</span></article>
<article><p class="card-label">02 / Reading list</p>
<h2>Small spaces, good ideas.</h2>
<p>A collection of essays on shared gardens, neighborhood libraries, and the everyday places that bring people together.</p>
<span class="card-note">Three saved essays · Weekend reading</span></article>
</section>
<footer>Fictional notes for a local TabSensei demonstration.</footer>
</main></body></html>`;
}
