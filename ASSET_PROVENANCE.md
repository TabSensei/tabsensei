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

<details>
<summary>Illustration prompt</summary>

Create an exceptionally beautiful panoramic Japanese woodblock print illustration, aspect ratio 2:1 horizontal, full bleed, to be the entire illustrated background of a serene premium website. ART ONLY, NO text, no letters, no UI, no browser, no devices, no badges, no seals, no frame. Negative space is the most important constraint: upper 55% is EMPTY light warm ivory paper sky, and the central region from x=26% to x=74% stays nearly blank light ivory down to y=74%, reserved for future text. A few very slender horizontal drifting pale ochre stylized wisps of clouds near side edges. No pink. A luminous vermilion tangerine circular setting sun, compact (diameter about 12% of canvas width) at x=83% y=57%, partially behind a snow tipped Mount Fuji at x=81%, sweeping down to the bottom center. Misty layers of sage, sea glass green, deep peacock teal mountains, distant intricately detailed miniature Japanese fishing village on right shoreline with tiny traditional pagoda, and still pale turquoise reflective lake with a tiny boat towards center bottom. Beautiful detailed inky dark teal Japanese pines at bottom edges framing the view. In the LEFT LOWER FOREGROUND a charming iconic little owl perched on an elegant crooked Japanese pine branch stretching inward from the bottom left edge. Owl centered at x=16% y=68%, owl's body height 20% of entire image. Beautiful cream heart-shaped face, two large expressive dark eyes with little bright glints, tufted ears, midnight dark petrol teal feathers with hand-carved detailed hatching, small golden beak and a warm burnt orange scarf blowing gently to the left. It looks at the viewer, cozy and wise, a distinctive character in this woodblock world, sophisticated not childish. A few windswept burnt orange Japanese maple leaves at the side edges. The landscape fills the bottom third with beautiful vignettes on each side, the center is airy with open water all the way to the lower edge. Atmospheric wide depth, exquisite ukiyo-e print, clean strong graphic silhouettes, rich color separation, subtle traditional printed textures and fine engraved line work on rice paper, refined contemporary Japanese travel poster. The sky MUST be mainly blank UNIFORM pale cream, absolutely no text.

</details>
