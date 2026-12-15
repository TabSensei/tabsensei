# TabSensei artwork

The toolbar, native menu, Help and privacy pages share the Wise Owl in a
browser tab. The [full frame](masters/wise-owl-tab.svg) keeps the tab title
line and close mark at 32 and 128 px. The [16 px master](masters/wise-owl-tab-16.svg)
omits those details and the brows, enlarging the owl and eyes for legibility.
Both use teal (#044555), ivory (#FFF0DF) and amber (#F59E0B), with transparent
corners.

The 128 px store icon uses a 96 px drawing with 16 transparent pixels on
every edge. The export script adds the margin before rasterization. The popup,
Help and privacy pages scale the padded image to fill their logo slots.
The 16 and 32 px icons keep the full frame without extra margins.

The [standalone owl](masters/wise-owl.svg) is the basis for both frames.
The original concept was developed with ImageGen. The [artwork ledger](import-manifest.json)
records hashes for the three SVGs, their PNG exports and the [original MIT notice](upstream/LICENSE.txt).
The release includes the notice as `licenses/artwork-source.txt`.

## Optional local export

Normal builds copy the three PNGs in [public/icons](../../public/icons) unchanged.
To render fresh copies into `dev/artwork/exports/` on macOS, run

    sh dev/artwork/export-colored.sh

The script uses `sips`. Output bytes may vary with the platform version.
