# GelJ Web

Browser version of **GelJ**, a tool for analysing DNA fingerprint gel images. It runs entirely in the
user's browser (no server): images and results are kept in the browser's IndexedDB and can be exported
as JSON backups. It is designed to be hosted as a static site on GitHub Pages.

## Features

- **Assistant** with GelJ's four steps:
  1. Pre-processing: crop, invert, automatic/manual brightness and contrast, flip and rotate, background
     subtraction (rolling ball, dark or light background), gamma and 3×3 median filter.
  2. Lane detection from the minima of the horizontal intensity profile, with manual editing
     (add, move, resize, delete) and selection of reference (marker) lanes.
  3. Normalisation: marker band detection (per-marker threshold) and manual picking, choice of an existing
     marker or definition of a new one, and migration model (ImageJ curve-fitter models). Marker
     positions are interpolated across the gel and every lane is warped onto the marker reference with a
     cubic spline.
  4. Band detection (global and per-lane threshold) and manual band picking.
  - In the band steps the **profile of the selected lane is drawn vertically beside it** on the gel, at the
    height of its bands, with the threshold and the bands. In the picking steps (3.2 and 4.3) it is an
    editor linked to the lane: click to add a band at the nearest peak (Alt for the exact position), drag
    bands to move them, drag over an area to select bands; changes on either side show on both and share
    undo/redo.
  - **Copy bands between lanes**: select several bands (Shift/Ctrl-click, Shift-drag, Ctrl+A) and copy
    them, or all the bands of the lane, to other lanes of the same group (side panel, or Ctrl+C / Ctrl+V),
    at the same relative position (or image row), optionally snapped to the target lane's peaks.
- The assistant saves the unfinished work automatically (only in the browser, apart from the experiments), to resume it later;
  a completed experiment that is edited again stays as it was until the new analysis is finished.
- **Comparison** of lanes from any experiments, chosen with a searchable experiment selector (name, laboratory, date or lane
  metadata; keyboard accessible, suited to hundreds of experiments) and a compact per-experiment summary of the selection: Dice, Jaccard, band difference, Jeffrey's X and Ochiai
  (with a tolerance) or Pearson, cosine, Euclidean and Manhattan on densitometric curves; UPGMA, UPGMC,
  single, complete, mean and Ward linkage. Output: dendrogram (+ normalised lane images + band diagram +
  metadata), similarity matrix, cophenetic correlation. Exports: SVG, PNG, Newick, CSV.
  - **Cut-off**: cut the dendrogram at a similarity (or distance) level to define clusters (e.g. PFGE
    pulsotypes); clusters are coloured, listed in a *Cluster* column, exported as CSV and saved with the
    comparison.
  - **Typing summary**: number of types and Simpson's index of diversity (Hunter & Gaston), with its 95% interval (Grundmann et
    al.), at several cut-offs; each isolate counts once when a field identifies its replicate lanes. A replicate table gives the
    similarity between the lanes of each isolate and the highest cut-off that keeps them together. Exported as CSV and in the report.
  - **Agreement with another typing** (MLST, serotype or any lane field) at the cut-off: adjusted Rand index, Wallace and adjusted
    Wallace coefficients in both directions with jackknife 95% intervals (Severiano et al.), and the cross table. Exported as CSV.
  - **Editable colours**: palette presets (default, colour-blind safe Okabe–Ito, greyscale for print), base colours (branches,
    band ticks, node and bootstrap values, cut-off line) and one colour per cluster, saved with the comparison and used in the
    SVG/PNG exports and the report.
  - **Doubtful bands** can be marked in the assistant; comparisons and identifications treat them as missing data.
  - **PulseNet settings** with one click: Dice, UPGMA, tolerance and optimisation of 1.5% of the lane length. The H9812 size standard
    is not built in; its sizes can be pasted when defining a marker.
  - **Colour strips**: metadata fields drawn as columns of colours next to the dendrogram, with a legend, saved with the comparison.
  - **Susceptibility and gene panel**: S/I/R results and presence/absence of genes drawn next to the dendrogram, in the exports and
    the report. They are lane fields, edited in a table (`src/core/isolatetable.ts`) or imported from one with one row per isolate
    (`src/core/isolatedata.ts`, sample in `public/samples/isolate-data.csv`), joined by strain number, lane name or any field. Breakpoints are not applied.
  - **Results of gene tools**: the same dialog reads AMRFinderPlus, ABRicate (hits or `--summary`) and `ResFinder_results_tab.txt`, several
    files at once, as one gene column (1/0) per reported name (`src/core/amrtables.ts`). One tool and database per import; an isolate that was
    not analysed is left empty, not absent.
  - **Resistance by cluster**: isolates resistant or with each gene, of those tested, overall and per cluster; MAR index of each isolate;
    and Fisher's exact test of each column against the cluster, with Benjamini–Hochberg adjustment (`src/core/resistance.ts`).
  - **iTOL export**: ZIP with the tree (Newick), labels, clusters, colour strips, susceptibilities and genes as iTOL annotation files.
  - **R export**: ZIP with the tree, metadata, distances, band matrix and panel as tables with common identifiers, and a script that
    reads and draws them with ggtree and ape if installed, or base R (`src/core/rexport.ts`).
  - **Bootstrap** support of the branches (band classes or blocks of the profile resampled with replacement),
    shown on the dendrogram and written in the Newick export.
  - **Band tolerance** as a percentage of the lane length (default for lanes with the same marker, 1.5%), of the weight of
    each band (default otherwise, 5%), or of the molecular-weight range of the compared lanes (as GelJ). The first two do
    not change with the lanes compared. The similarities can also be computed from the band classes, so that the dendrogram, the band matrix and
    the bootstrap use the same bands. Comparisons saved without these settings are computed as before.
  - **Band matching**: band classes built with the comparison tolerance and the binary presence/absence
    matrix, exported as CSV or NEXUS for population-genetics and phylogenetics software.
  - **Optimisation and tolerance analysis** (as in GelCompar II/BioNumerics): an optional *optimisation*
    lets two lanes shift globally by up to that amount before their bands are matched, and *Optimise
    tolerance…* rebuilds the dendrogram over a grid of tolerances and optimisations (in a background
    worker), scoring each setting by the cophenetic correlation and, when a metadata field gives known
    groups (e.g. MLST), by the adjusted Rand index between those groups and the cut-off clusters. The
    scores are shown as a heatmap and a curve; the best setting is applied with one click, saved with the
    comparison and written in the dendrogram title and exports.
- **Reference library and identification** (as GelJ's similarity search, BioNumerics identification or
  CLIQS reference libraries): mark lanes of complete experiments as references of a type (pulsotype,
  ribotype, species…, typed or taken from the lane metadata), list, filter, rename and remove them, and
  identify one or many lanes — from the *Library* page, the experiment page or the comparison page — by
  ranking the library with any similarity measure, tolerance and optional cut-off. Results show the
  similarity, matched and unmatched bands, the closest reference of another type and the lane next to
  its best matches; a batch summary and the ranked matches are exported as CSV. The library is kept in
  IndexedDB and in JSON backups.
- **Band-table import** for users of GelCompar II / BioNumerics (and GelJ or spreadsheets): band-matching
  or character tables, one row per band or one row per lane (CSV, TSV, text), with column mapping,
  preview and validation. Imported lanes have no image; they are drawn from their bands and compared with
  gel lanes using band-based coefficients. See
  [docs/migration-from-gelcompar.md](docs/migration-from-gelcompar.md) and the samples in
  `public/samples/`.
- **Import from the desktop GelJ**: experiments exported with *Export experiment* (.zip), backups made with
  *Backups › Create backup* (.zip) or the GelJ folder are read in the browser (ZIP reader in `src/core/zip.ts`,
  formats in `src/core/desktop.ts`), previewed and imported with their lanes, lane details, bands, molecular
  weights, reference lanes, markers, laboratories and, from new backups, studies and comparisons. Lanes are
  normalised again by GelJ Web when the reference lanes and the marker allow it. See
  [docs/desktop-import.md](docs/desktop-import.md) and the samples `public/samples/gelj-desktop-*.zip`.
- **Printable analysis reports** (print or save as PDF from the browser, A4 or US Letter, readable in black
  and white) for lab records and methods sections:
  - *Experiment report*: experiment, laboratory and dates, original and processed image, preprocessing
    operations applied (with their parameters), lanes and metadata, reference lanes, marker and migration
    model (formula, parameters, R², calibration chart and residuals), normalised gel with bands and the band
    table (positions and molecular weights).
  - *Comparison report*: settings (measure, tolerance, linkage, cut-off, bootstrap replicates), lanes with
    their experiments and laboratories, dendrogram, clusters, cophenetic correlation, similarity matrix and
    band-matching matrix.
  - Both state the software version and build commit, the generation date and the SHA-256 checksum of every
    image used, and suggest a methods paragraph. They are a print view (`src/ui/Report.tsx`) with print CSS,
    so no PDF library is needed.
- **Lane metadata**: strain number, genus, species, country, MLST and comments, plus **user-defined fields**
  (GelJ's "added info"): extra columns such as *Source* or *Date of isolation* added, renamed, reordered and
  removed in the lane details table (step 5.1 and the experiment page). Fields belong to each experiment
  (`Experiment.laneFields`, values in `Lane.extra`); the names used in other experiments are suggested and any
  experiment's field list can be copied, so no separate template store is needed. Fields with the same name
  (ignoring case) are one column across experiments: dendrogram labels and clusters/band-matrix CSVs, lane
  filters, library types, bands and identification CSVs, printable reports, backups and band-table import
  (unmapped columns can become fields). Logic in `src/core/lanefields.ts`.
- **Markers** shipped with GelJ plus user-defined markers.
- **Laboratories** (name, city, country) assigned to experiments, as in GelJ where each user belonged to a
  lab. Your own lab is preselected for new experiments; labs can label dendrograms, filter lanes and are
  included in the bands CSV and in exports.
- Opens TIFF (8/16-bit), PNG, JPEG, GIF, BMP and WebP images.
- **Light and dark themes**: follows the operating system by default; the top-bar button forces light or dark
  (remembered per browser, also applied to the privacy and terms pages).
- **Google Drive sync and sharing** (optional): sign in with Google to keep experiments, comparisons,
  markers, labs and the reference library in a *GelJ Web* folder of your own Drive and in sync between
  computers (incremental, works offline and catches up later, conflicts keep both versions), and share
  experiments with other people through Drive; experiments shared with you are announced by a bell in the top
  bar (import, preview or dismiss; optional browser notification). Only the `drive.file` permission is used and there is still no
  server. Hidden unless the build has a Google OAuth client ID; see [docs/drive.md](docs/drive.md) for the
  design and the Google Cloud setup. [Privacy policy](public/privacy.html) and [terms of use](public/terms.html)
  are served at `privacy.html` and `terms.html`.
- **Installable and offline**: after the first visit the app works with no network connection and can be
  installed as a desktop/mobile app (*Install app* in the top bar on Chrome/Edge, or the browser's install /
  *Add to Home Screen* menu). New versions are announced with a *Reload* prompt instead of being switched
  silently. The Help page shows the storage used and lets you request persistent storage so the browser
  does not evict the data.

## Development

Requires Node.js ≥ 20.

```bash
npm install
npm run dev      # development server
npm test         # unit tests (algorithms, storage and sync)
npm run test:e2e # whole journeys in Google Chrome, on a build made for the tests
npm run build    # static build in dist/
```

The end-to-end tests (`e2e/`, Playwright) use the Chrome installed in the computer and never contact Google:
`e2e/drive.ts` stands in for its sign-in and Drive, so they do not replace a trial with a real account. A test also
fails if the page reports an error. When one fails, `npx playwright show-trace e2e-results/<test>/trace.zip` shows
every step.

Google Drive features need `VITE_GOOGLE_CLIENT_ID` (and `VITE_GOOGLE_API_KEY` for the Picker) at build time,
e.g. in `.env.local`; on GitHub they come from the repository variables `GOOGLE_CLIENT_ID` and `GOOGLE_API_KEY`
(see [docs/drive.md](docs/drive.md#setup-for-the-owner)). Without them the app is local-only.

The analysis reports print the version from `package.json` and the commit of the build, taken from
`GITHUB_SHA` (set by GitHub Actions) or `GELJ_COMMIT` (e.g. `GELJ_COMMIT=$(git rev-parse HEAD) npm run build`).

## Project layout

- `src/core/` — algorithms ported from the Java version, independent of the UI:
  image operations, peak finding (ImageJ `MaximumFinder`), lane/band detection, curve fitting,
  spline, normalisation, similarity measures and clustering, background subtraction and filters,
  band matching, dendrogram cut-off and bootstrap, identification against the reference library,
  band-table parsing (`bandtable.ts`).
- `src/storage/` — IndexedDB persistence and JSON import/export. An experiment is split into its data, its gel images and
  its lane images (`db.ts`); lists use `ExperimentInfo`, without images, and `getExperiment` reads it whole.
- `src/drive/` — optional Google Drive sync and sharing (sync algorithm, Drive REST client, Google sign-in).
- `src/ui/` — React interface.
- `src/pwa.ts`, `pwa/` — offline/installable app: `pwa/sw.js` is the service-worker template and
  `pwa/plugin.js` a Vite plugin that, after `vite build`, writes `dist/sw.js` with the list of all built
  files to precache and a version hash of their contents (no service worker in `npm run dev`).
  `pwa/csp.js` adds a Content Security Policy to the built page: a new external address must be added there.
  `public/manifest.webmanifest` is the web app manifest; `scripts/icons.sh` regenerates `public/icons/` from
  `public/favicon.svg` (ImageMagick).

## Deployment on GitHub Pages

The workflow `.github/workflows/deploy-web.yml` (at the repository root) builds this folder and publishes
`dist/` on every push to `main`/`master` that touches `web/`. In the repository settings, set
**Pages → Build and deployment → Source** to **GitHub Actions**. The build uses relative paths
(`base: './'`), so it works under any `https://<user>.github.io/<repo>/` URL; the manifest's `start_url`
and `scope` and the service worker's scope are relative too. To try the offline build locally, serve
`dist/` (e.g. copy it to `<dir>/gelj/` and run `python3 -m http.server --directory <dir>`), open
`http://localhost:8000/gelj/` once and stop the server: the app keeps working. Service workers need
HTTPS or `localhost`.

## Differences from the desktop version

- Lanes are rectangles (the desktop version used 6-point polygons that were rectangles in practice).
- Hierarchical clustering uses the Lance–Williams update formulas on the distance matrix; "Mean linkage"
  is the mean of all pairwise distances in the merged cluster, as in Weka. Results can differ slightly from
  the modified Weka build used by GelJ, mainly for UPGMC and Ward.
- The band-matching tolerance is by default a percentage of the lane length or of the weight of each band (see above). It
  can also be a percentage of the molecular-weight range of all compared lanes (GelJ used the range of the first lane). Bands are paired one-to-one with an optimal (symmetric) matching.
- The molecular weights can be interpolated between the marker bands (monotone cubic, log scale) instead of using the
  curve stored in the marker. It is chosen for each experiment; the assistant shows the error of the model at each band.
- Euclidean and Manhattan distances are computed on profiles scaled to [0, 1] and averaged per point.
- Where the migration model gives an undefined or non-positive molecular weight (e.g. logarithmic models
  below the last marker band), the weight is interpolated log-linearly between the marker bands; GelJ kept
  the model value.
- Users, studies and the population-genetics exports (XSLT) of the desktop version are not included; the
  band-matching matrix (CSV/NEXUS) covers the binary data those exports were built on.
- Background subtraction shrinks the image earlier than ImageJ for large radii (the ball never exceeds
  8 px on the shrunk image), so results can differ by a few grey levels; ImageJ's options (sliding
  paraboloid, smoothing, separate background image) are not offered.
- Cut-off clusters, bootstrap support, optimisation and the tolerance analysis are not available in the
  desktop version. The optimisation shifts molecular weights (the units of the tolerance), while
  GelCompar II shifts positions along the normalised lane; band classes and the bootstrap do not use it.

Moving from GelCompar II or BioNumerics? See [docs/migration-from-gelcompar.md](docs/migration-from-gelcompar.md).

See [docs/comparison.md](docs/comparison.md) for a comparison with GelJ desktop, GelCompar II/BioNumerics,
PyElph, GelClust, GelAnalyzer, ImageJ/Fiji and GelGenie, and the list of proposed improvements.
See [docs/market-comparison.md](docs/market-comparison.md) for a market comparison with open and commercial
gel-analysis software (licences, prices, platforms, maintenance status, features), GelJ Web's positioning
and a prioritised list of opportunities.
