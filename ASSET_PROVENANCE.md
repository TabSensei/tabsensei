# TabSensei assets and attribution

The TypeScript worker, browser adapter, interface and tests were written for
this implementation. The original project supplied the owl icons and their
[MIT notice](dev/artwork/upstream/LICENSE.txt), which credits Harsh Vakharia
and Arjun Urs. The current implementation uses no runtime code from that project.

The [framed Wise Owl](dev/artwork/masters/wise-owl-tab.svg) puts the
[standalone owl](dev/artwork/masters/wise-owl.svg) inside a browser tab.
The original owl concept was developed with ImageGen. The [small master](dev/artwork/masters/wise-owl-tab-16.svg)
simplifies the frame and face for 16 px. The toolbar, native menu and
offline pages share the [16, 32 and 128px exports](public/icons).

The [artwork ledger](dev/artwork/import-manifest.json) records the original
imports separately from the revised masters and exports. The release checks
verify hashes and preserve the original license. [Export instructions](dev/artwork/README.md)
are optional. Normal builds copy the three PNGs unchanged.

The [toolbar](docs/assets/toolbar.png) and [duplicate review](docs/assets/review.png)
show the packaged interface with fictional pages.
[Demo pages](dev/fixtures/README.md) and screenshots stay out of the extension ZIP.

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the domain libraries
and Public Suffix List data.

## Landing page

The [lake illustration](docs/assets/lake.webp) was created with OpenAI ImageGen
and encoded as WebP. The [social preview](docs/assets/tabsensei.jpg) uses
the same illustration, the extension icon and the page typography. The
[cleanup result](docs/assets/result.png) shows the packaged 0.2.0 interface.
These files are only used by the website.

The Latin variable fonts come from Fontsource 5.3.1. Both
[DM Sans](https://www.npmjs.com/package/@fontsource-variable/dm-sans/v/5.3.1)
and [Newsreader](https://www.npmjs.com/package/@fontsource-variable/newsreader/v/5.3.1)
are served locally with their [SIL Open Font Licenses](docs/assets/fonts).
