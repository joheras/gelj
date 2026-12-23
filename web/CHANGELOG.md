# Changes in GelJ Web

Changes that can alter results are marked **[results]**.

## Unreleased

### Results

- **[results]** New comparisons and identifications use a band tolerance of 1.5% of the lane length (lanes with the same
  marker) or 5% of the weight of each band (other lanes). Saved comparisons keep the tolerance they were saved with.
- **[results]** Band classes are formed around their centre: the band matrix, the bootstrap and the similarities computed
  from classes can change.
- **[results]** Bootstrap values are usually lower, because they no longer overstate the support.
- **[results]** Lanes without bands are left out of band-based comparisons, and `2,600` is read as 2600 in band tables.
- The error of the calibration is shown for each marker band, and interpolating between the bands can be chosen.
- New *Typing* tab in comparisons: Simpson's index of diversity at several cut-offs, and similarity between the replicates of
  each isolate, to justify the cut-off.
- Bands can be marked as doubtful. Band-based comparisons and identifications treat them as missing data. **Older versions of
  GelJ Web ignore the marks** and count those bands.

### Your work

- The assistant saves the unfinished work automatically. A finished experiment that is edited again stays as it was until the
  new analysis is finished.
- Conflicts in Drive, imports and edits from two tabs keep both versions.

### Use

- Background subtraction and the median filter no longer block the page; they show their progress and can be cancelled.
- The comparison page fits medium screens, and the dendrogram can be fitted to the width.
- Every page and experiment has its own address, and the browser's Back and Forward buttons follow them. Leaving the
  assistant with Back keeps the unfinished work.
- Images are stored apart from the data of the experiments, and read only when they are shown: opening the app, saving and
  syncing no longer read every image. Stored experiments are converted automatically. **An older version of GelJ Web cannot
  open the database afterwards** (JSON backups and Drive files keep their format).
- Bands and lanes can be edited in a table with the keyboard, and the band table shows the weight of each band while it is
  moved.
- One click sets the PulseNet comparison settings, and the weights of a new marker can be pasted as a list.
- Metadata can be drawn as colour strips next to the dendrogram, and the dendrogram can be exported to iTOL with them.
- Better contrast, names for every control, and dialogs that keep the keyboard focus.
- The app also opens offline on servers that send `Vary: Origin` (GitHub Pages was not affected).
- *Help* has the article to cite and a way to report problems with technical details.

### Security

- The published page has a Content Security Policy.

## 1.0.0

First version of GelJ Web.
