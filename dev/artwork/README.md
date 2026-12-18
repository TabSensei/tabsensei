# TabSensei artwork

The toolbar, native menu, Help and privacy pages share the Wise Owl.
The [framed owl](masters/wise-owl-tab.svg) keeps the tab title line and close
mark at 32 and 128 px. The [16 px master](masters/wise-owl-tab-16.svg) fills
the tile with the face, spaces the eyes farther apart and enlarges the beak.
Both use deep teal (#064B50), ivory (#FDF9EF) and rust (#C15025), with
transparent corners.

The 128 px store icon uses a 96 px drawing with 16 transparent pixels on
every edge. The export script adds the margin before rasterization. The popup,
Help and privacy pages scale the padded image to fill their logo slots.
The 16 and 32 px icons fill the canvas without extra margins.

The [standalone owl](masters/wise-owl.svg) is the basis for both drawings.
The original concept was developed with ImageGen. The [artwork ledger](import-manifest.json)
records hashes for the three SVGs, their PNG exports and the [original MIT notice](upstream/LICENSE.txt).
The release includes the notice as `licenses/artwork-source.txt`.

## Optional local export

Normal builds copy the three PNGs in [public/icons](../../public/icons) unchanged.
To render fresh copies into `dev/artwork/exports/` on macOS, run

    sh dev/artwork/export-colored.sh

The script uses `sips`. Output bytes may vary with the platform version.
