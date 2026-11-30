# Importing experiments from the desktop GelJ

GelJ Web can import the experiments analysed with the desktop (Java) GelJ — the GelJDB application started
by `src/db/Interface/Main.java`, whose analysis assistant is `src/ij/workspace/GelJ/Assistant4`. This page
describes how the desktop stores its data, which artefacts GelJ Web reads, and how they are mapped.

In GelJ Web: **Experiments → Import from GelJ desktop**, then choose one or more ZIP files, or the GelJ
folder. The code is in `src/core/zip.ts` (ZIP reader), `src/core/desktop.ts` (desktop formats),
`src/core/desktopimport.ts` (mapping to GelJ Web) and `src/ui/DesktopImport.tsx` (screen).

## How the desktop stores its data

Everything lives in the desktop's working folder (`user.dir`, the folder GelJ is started from):

| Path | Content |
| --- | --- |
| `geljdb/` | Apache Derby (embedded) database with the tables below. Binary; **cannot be read in a browser.** |
| `GelJDBImages/<study>/<username>/experiments/<experiment>/<imageName>` | Gel image of the experiment (see below). |
| `GelJDBImages/<study>/<username>/experiments/<experiment>/lanes/<lane>/` | One folder per lane: `<lane>.tiff`, `.bands`, `.bands2`, `.mw`, `.curve`, `.roi`. |
| `GelJDBImages/<study>/<username>/comparisons/<comparison>/` | Dendrogram images, Newick file, similarity/distance matrices of each comparison. |
| `GelJDBImages/<study>/<username>/unfinished/<id>.zip` | Unfinished experiments (`SaveLoad/Save.java`): serialised Java objects (`ObjectOutputStream`) of the assistant state. **Not readable outside Java.** |
| `standardfiles/<marker>.marker` | Molecular weights of a marker, one per line, largest first. |
| `standardfiles/info/<marker>.info` | Three numbers: width and height of the marker's reference lane, and the fit model (ImageJ `CurveFitter` id: 9 = `y = a+b·ln(x-c)`, 12 = Gaussian, 7 = Rodbard…). |
| `standardfiles/info/<marker>.pos` | Position (px from the top of the reference lane) of each marker band. |

GelJ Web's markers have the same fields (`mw`, `refWidth`, `refHeight`, `fitMethod`, `refPositions`) and
use the same fit-model numbers, so desktop markers become GelJ Web user markers unchanged. The three
markers created with the database (ids 0–2: Lambda ladder, MidRange I, Low Range PFG) and the 100 bp Plus
ladder are GelJ Web's built-in markers and are matched by name and weights.

### Database tables (`src/db/Queries/Connection.java`)

| Table | Columns, in order |
| --- | --- |
| `Lab` | id, name, city, country |
| `User0` | id, userName, name, surname, fkLab |
| `Study` | id, name, date, path, comments, fkUser |
| `Marker` | id, name, file |
| `Experiment` | id, name, date, imageName, calibrationMethod, comments, fkStudy, fkMarker, fkUser |
| `Lane` | id, genus, species, strainNumber, country, MSLT (sic: MLST), isMarker, comments, fkExperiment |
| `LaneAddedInfo` | id, fieldName, fieldValue, fkLane (user-defined lane fields, e.g. *Population*) |
| `Comparison` | id, name, date, similarityMethod, linkage, tolerance, comments, fkStudy |
| `ComparisonLane` | fkComparison, fkLane |
| `UnfinishedExperiment` | id, name, step, path, fkStudy |

Lanes have no name: the desktop labels them with the strain number (defaulting to the lane's position,
1, 2, …). Lane ids are allocated consecutively from left to right.

### Lane files (`Menu.updatelanesdb`, `Standards/ComputeStandards.java`)

With the current assistant (Assistant4), normalisation happens before band detection
(`computestdlanes(Menu)` then `computemwlanes`): every lane is resized to the size of the marker's
reference lane (`.info` width × height) and warped with a smoothing cubic spline so that its marker bands
land on the `.pos` positions. Then, per lane, the desktop writes with `PrintWriter.println` (one Java
number per line, e.g. `485.0`, `1.0E-4`):

- `<lane>.tiff` — the **normalised** lane image (ImageJ `IJ.saveAsTiff`, uncompressed).
- `<lane>.bands` — band positions as detected; `<lane>.bands2` — band positions in the normalised lane.
  With Assistant4 both are the same; with the older assistants `.bands` is in the original lane and
  `.bands2` in the normalised one, so GelJ Web reads `.bands2` (falling back to `.bands`).
- `<lane>.mw` — molecular weight of each band, from the marker's migration model (`CurveFitter` with the
  `.info` model on `.pos` × `.marker`). For reference lanes, the weights assigned to their bands in the
  normalisation step.
- `<lane>.curve` — densitometric profile of the normalised lane (mean of each row, raw grey values).
- `<lane>.roi` — ImageJ ROI (`RoiEncoder`, magic `Iout`, rectangle bounds as big-endian shorts at bytes
  8–15). After normalisation it is the lane's rectangle in the gel of normalised lanes (x = position × width).

The experiment image (`imageName`) is the window open when the experiment is stored: with Assistant4 the
gel of normalised lanes placed side by side (RGB), saved with `IJ.save`, whose format follows the file
extension of the original image (TIFF, JPEG, PNG…).

## Artefacts the desktop produces, and what GelJ Web reads

| Desktop artefact | How it is made | Read by GelJ Web |
| --- | --- | --- |
| **Experiment export** (`<name>.zip`) | Experiments tree → *Export experiment* (`ExperimentQueries.exportexperiment`) | **Yes**, fully. |
| **Backup** (`geljdb-<date>.zip`) | *Backups › Create backup* (`BackupQueries.createbackup`) | **Yes.** Fully when made by a desktop that includes this repository's `geljdb-csv/` export; otherwise only from the files (see below). |
| **GelJ folder** | the working folder itself | **Yes**, as a backup (choose the folder in the browser). |
| Derby database `geljdb/` | — | No: binary Derby pages, no browser reader. |
| Unfinished experiments | `unfinished/<id>.zip` | No: serialised Java objects. Finish them in the desktop first. |
| Comparison exports (Newick, `.xls` matrices, images) | Comparisons tree | No: the comparison is recreated from the lanes instead. |
| Population-genetics exports, bands CSV | — | Use *Import band table* for band lists (see [migration-from-gelcompar.md](migration-from-gelcompar.md)). |

### Experiment export ZIP

`exportexperiment` writes five Derby exports (`SYSCS_UTIL.SYSCS_EXPORT_QUERY`) and zips them with the
marker files and the image folders:

| File | Query → columns |
| --- | --- |
| `experiment.exp` | `Experiment` row (9 columns) |
| `experiment.lanes` | `Lane` ⋈ `Experiment` (9 + 9 columns) |
| `experiment.marker` | `Marker` ⋈ `Experiment` (3 + 9) |
| `experiment.user` | `User0` ⋈ `Lab` ⋈ `Experiment` (5 + 4 + 9) |
| `experiment.adds` | `LaneAddedInfo` ⋈ `Lane` ⋈ `Experiment` (4 + 9 + 9) |
| `standardfiles/<marker>.marker`, `standardfiles/info/<marker>.info`, `.pos` | marker files |
| `GelJDBImages/<study>/<user>/experiments/**` | **every** experiment folder of that user in that study (the desktop zips the whole `experiments/` folder), of which only the exported one is described by the CSV files |

The desktop reads these files back with a plain `split(",")`, which breaks on commas inside values; GelJ
Web parses them as CSV.

### Backup ZIP

`createbackup` zips `geljdb/`, `GelJDBImages/` and `standardfiles/`. Since the Derby files cannot be read
in the browser, **this branch adds to the desktop** (`BackupQueries.exporttablesascsv`) a CSV copy of every
table, written with `SYSCS_UTIL.SYSCS_EXPORT_TABLE` (UTF-8) to `geljdb-csv/<TABLE>.csv` inside the backup.
Restoring a backup only moves `geljdb/`, `GelJDBImages/` and `standardfiles/`, so the extra folder does not
change the desktop's behaviour; if the export fails, the backup is written without it.

- **Backups with `geljdb-csv/`**: every experiment is imported with its name, date, comments, lanes and
  their details, reference lanes, marker, user and laboratory, study name, and the comparisons (method,
  linkage, tolerance and lanes).
- **Backups without it** (older desktop versions) and GelJ folders: experiments are rebuilt from
  `GelJDBImages` alone. They are named *Experiment &lt;id&gt;*, have no lane details or laboratory, and
  their reference lanes and marker are recognised from the molecular weights: a reference lane's `.mw`
  holds marker weights exactly, a sample lane's holds fitted values. The preview says so for each experiment.

### Derby CSV format

Derby's export writes no header; columns are separated by commas; character columns are enclosed in double
quotes, with inner quotes doubled; numbers, dates (`yyyy-mm-dd`) and booleans (`true`/`false`) are
written bare; `NULL` is an empty field. The query exports use the JVM's default charset (UTF-8 on Linux and
macOS, usually Windows-1252 on Windows): GelJ Web reads UTF-8 and falls back to Windows-1252. Exports made
on Windows have CRLF line ends and **backslashes in the ZIP entry names** (the desktop builds entry names
from canonical file paths); both are handled. ZIP files are written by `java.util.zip.ZipOutputStream`
(deflate, data descriptors, UTF-8 names), which GelJ Web's reader supports; ZIP64 archives (over 4 GB or
65 535 files) are not.

## Mapping to GelJ Web

| Desktop | GelJ Web |
| --- | --- |
| Experiment name, comments, date | Name, comments, creation date |
| User and study | Written in the experiment comments, with a provenance tag `[GelJ desktop: experiment <id>, study <id>, user <name>]` used to recognise re-imports |
| Lab (name, city, country) | Laboratory (matched by name, city and country; created if missing) |
| Marker files | Built-in marker, existing user marker (same name and weights) or new user marker |
| Lane images (`.tiff`) | The processed gel is the lane images side by side (one lane rectangle per lane); the desktop's gel image is kept as the original image when the browser can decode it |
| `isMarker` | Reference lane |
| Genus, species, strain number, country, MLST, comments | Lane details; the strain number is also the lane name |
| `LaneAddedInfo` fields | User-defined lane fields of the experiment (one column per field name, values per lane); a name that cannot be a field (empty, too long or a fixed column such as *Strain*) is appended to the lane comments as `Field: value` |
| `.bands2` | Band positions |
| `.mw` of the first reference lane | Reference molecular weights |
| Comparisons (backups with tables) | Saved comparisons with the same measure, linkage and tolerance |

**Normalisation.** When the reference lanes, their weights and the marker (with its `.info` and `.pos`)
are available, GelJ Web runs its own normalisation on the lane images (`normaliseLanes`, the port of
`ComputeStandards`), so imported lanes have GelJ Web profiles and molecular weights, consistent with
experiments analysed in GelJ Web. Because the desktop lanes are already normalised, this is close to the
identity; the preview reports the median difference with the desktop's weights (under 1 % on the samples).
Otherwise the desktop's lane images and molecular weights are used as they are, or — without lane
images — the lanes are drawn from their bands with no densitometric curve, as for band-table imports.

## Samples and tests

`public/samples/gelj-desktop-experiment.zip` (an experiment export made on Windows) and
`public/samples/gelj-desktop-backup.zip` (a backup with `geljdb-csv/`) are generated by
[`scripts/desktop-fixtures/GenerateDesktopFixtures.java`](../scripts/desktop-fixtures/README.md) with the
desktop's own ImageJ classes (TIFF, ROI, `CurveFitter`) and `java.util.zip`. Only the Derby CSV files are
written by hand, following the format above. `src/core/desktop.test.ts` also tests the backup without its
tables and without lane images.

## What could not be verified

- No real desktop data or Derby installation was available: the Derby CSV files of the samples are written
  following Derby's documented export format, not by Derby itself (in particular whether dates and booleans
  are quoted, which the reader accepts either way).
- `BackupQueries.exporttablesascsv` compiles (Java 8 target) but was not run against a Derby database.
- Experiments made with the older assistants (Assistant, Assistant2, Assistant3) were not reproduced; their
  `.bands2` should hold normalised positions, as in `normaliselane`.
