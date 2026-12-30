import { driveEnabled } from '../drive/config';
import { OfflineCard } from './AppStatus';
import { ARTICLE, buildLabel } from './buildInfo';
import { ReportProblem } from './ReportProblem';

export function HelpPage() {
  return (
    <div className="page" style={{ maxWidth: 860 }}>
      <h2>About GelJ Web</h2>
      <div className="stack" style={{ gap: 16 }}>
        <div className="card">
          <p>
            GelJ Web is a browser version of <b>GelJ</b>, a tool for analysing DNA fingerprint gel images (PFGE, RAPD, rep-PCR, AFLP…). It
            detects lanes and bands, normalises gels with molecular-weight markers and compares lanes with similarity coefficients and
            hierarchical clustering.
          </p>
          <p className="small muted" style={{ margin: 0 }}>
            <b>Privacy:</b> everything runs in your browser. Images and results are stored locally (IndexedDB) and are only uploaded to your
            own Google Drive if you turn on Drive sync or sharing. Use <i>Export</i> on the Experiments page to back up your data or move it to
            another computer. After the first visit GelJ Web also works offline and can be installed as an app (see <i>Offline use and
            storage</i> below). Read the{' '}
            <a href="./privacy.html" target="_blank" rel="noreferrer">
              privacy policy
            </a>{' '}
            and the{' '}
            <a href="./terms.html" target="_blank" rel="noreferrer">
              terms of use
            </a>
            .
          </p>
          <p className="small muted" style={{ margin: '8px 0 0' }}>
            <b>Theme:</b> the button at the right of the top bar switches between <i>System</i> (follow your operating system), <i>Light</i> and{' '}
            <i>Dark</i>; the choice is remembered in this browser. Dendrograms and the band-matching matrix keep a white background in both
            themes, like their exports.
          </p>
        </div>
        <div className="card">
          <h3>Addresses and the Back button</h3>
          <p style={{ margin: 0 }}>
            Every page and experiment has its own address: you can bookmark it, reload it or open it in another tab, and move with the
            Back and Forward buttons of the browser. If you leave the assistant with Back, your work is kept in <i>Unfinished changes</i>.
            Addresses only work in this browser, because the data is stored in it. To give an experiment to someone, export or share it.
          </p>
        </div>
        <div className="card">
          <h3>Citing GelJ</h3>
          <p style={{ margin: 0 }}>
            {ARTICLE.text}{' '}
            <a href={ARTICLE.doi} target="_blank" rel="noreferrer">
              {ARTICLE.doi}
            </a>
          </p>
          <p className="small muted" style={{ margin: '8px 0 0' }}>
            Give also the version you used: {buildLabel()}. Reports include it.
          </p>
        </div>
        <div className="card">
          <h3>Report a problem</h3>
          <ReportProblem />
        </div>
        <div className="card">
          <h3>Workflow</h3>
          <ol>
            <li>
              <b>Image preprocessing</b> — crop, invert, adjust contrast, flip or rotate the image so that lanes are vertical. In{' '}
              <i>Other operations</i>, <i>Subtract background</i> removes uneven illumination and smears with a rolling ball (tick{' '}
              <i>Light background</i> for dark bands on a light gel; use a radius at least as large as the widest band); gamma and a 3×3
              median filter are also available.
            </li>
            <li>
              <b>Lane detection</b> — lanes are detected from the minima of the horizontal intensity profile; add, move, resize or delete
              them, and fix the reference (marker) lanes.
            </li>
            <li>
              <b>Normalisation</b> — detect and edit the bands of the markers, then choose a marker (or define a new one). Marker positions are
              interpolated across the gel and every lane is warped onto the marker reference, correcting smiles and distortions.
            </li>
            <li>
              <b>Band detection</b> — bands are the local maxima of each lane profile above a threshold (global or per lane); edit them
              manually if needed. The profile of the selected lane is drawn vertically beside it, at the height of its bands: click on it
              to add a band at the nearest peak (<span className="kbd">Alt</span> for the exact position), drag a band to move it or drag
              over an area to select several bands. Edits on the lane and on the profile are the same. Selected bands (or all of them) can
              be copied to other lanes with the <i>Copy bands to other lanes</i> tools or with <span className="kbd">Ctrl+C</span> /{' '}
              <span className="kbd">Ctrl+V</span>, keeping their relative position in the lane (or the image row) and optionally snapping
              them to the peaks of the target lane. This also works for the marker bands.
            </li>
            <li>
              <b>Doubtful bands</b> — in step 4.3, tick <i>Doubtful</i> in the band table or press <span className="kbd">d</span> with some bands
              selected. They are drawn dashed and stay in the analysis, but band-based comparisons and identifications treat them as missing
              data: a doubtful band adds no match and no difference, and neither does a band of another lane that only matches it. In the band
              matrix they are <i>?</i>. Curve-based measures ignore the marks. Decide by looking at the gel, not at the dendrogram: marking the
              bands that do not match makes any two lanes look alike.
            </li>
            <li>
              <b>Laboratory</b> — in the last step (or later, from the experiment page) record the laboratory where the gel was run. Manage
              laboratories in the <i>Labs</i> section; the one marked as <i>my lab</i> is preselected for new experiments.
            </li>
            <li>
              <b>Comparison</b> — search the experiments (by name, laboratory, date such as <i>2025-03</i>, or lane metadata such as strain
              or species) with the arrow keys or the mouse, choose one and tick the lanes to compare; add lanes from as many experiments as
              needed. The selection is listed per experiment, where single lanes or whole experiments can be removed; with a search typed,{' '}
              <i>Select … matching lanes</i> adds every lane that matches it. Then build a dendrogram with band-based coefficients (Dice, Jaccard,
              Ochiai, Jeffrey&apos;s X, band difference, with a tolerance) or curve-based measures (Pearson, cosine, Euclidean, Manhattan) and
              UPGMA, UPGMC, single, complete, mean or Ward linkage.
            </li>
          </ol>
          <p className="small muted" style={{ margin: 0 }}>
            The assistant saves your work as you go. If you leave it, or the page closes, resume it from <i>Unfinished changes</i> on the
            Experiments page. When you edit a finished experiment, its results stay as they were until you press <i>Finish</i>. Unfinished
            changes stay in this browser: they are not synced or exported.
          </p>
        </div>
        <div className="card">
          <h3>Lane details and your own fields</h3>
          <p>
            In step <i>5.1 Lane details</i> (and in <i>Lane metadata</i> on the experiment page) the table under the gel holds the name of each
            lane and its strain number, genus, species, country, MLST and comments. Add your own columns with <i>+ Add field</i> (for
            instance <i>Source</i>, <i>Date of isolation</i>, <i>Antibiotic resistance</i>) and fill them like the other cells. Each column
            header has buttons to rename the field (✎), move it left or right (◂ ▸) and remove it with its values (✕).
          </p>
          <p>
            Fields belong to the experiment, but the names you have used in other experiments are suggested as you type (and listed as{' '}
            <i>Used before</i>), and <i>Use the fields of…</i> copies the field list of another experiment, so the same fields are easy to
            reuse. Fields with the same name (ignoring capitals) are treated as one across experiments.
          </p>
          <p style={{ margin: 0 }}>
            Your fields work like the built-in ones: they are dendrogram labels on the Compare page (and so appear in the clusters and band
            matrix CSVs), are searched by the lane filters, can give the type of library references, and are included in the bands CSV, the
            identification CSVs, the printable reports and backups. When importing a band table, columns that are not mapped to anything
            else can be imported as fields.
          </p>
        </div>
        <div className="card">
          <h3>Interpreting a comparison</h3>
          <ul>
            <li>
              <b>Cut-off</b> — tick <i>Cut-off at</i> and give a similarity (e.g. 80% for PFGE pulsotypes) or, for Euclidean and Manhattan,
              a distance. Lanes joined above the cut-off form a cluster: its branches are coloured and its number appears in the{' '}
              <i>Cluster</i> column. <i>Clusters CSV</i> exports the assignment; the cut-off is saved with the comparison.
            </li>
            <li>
              <b>Typing</b> — this tab gives the number of types and Simpson&apos;s index of diversity (the discriminatory index) at several
              cut-offs. Marker lanes do not count. If some isolates are in several lanes, choose the field that identifies them, such as the
              strain number: each isolate then counts once, and the <i>Replicates</i> table shows how similar its lanes are and the highest
              cut-off that keeps them together. Replicates run in different gels are the best guide to choose a cut-off. The index describes
              the method only if the isolates are unrelated.
            </li>
            <li>
              <b>Agreement with another typing</b> — at the end of the <i>Typing</i> tab, choose a field such as MLST or serotype to compare its
              types with the clusters at the cut-off. The adjusted Rand index measures the overall agreement; the Wallace coefficients, how
              well each method predicts the other, and the adjusted ones discount what chance alone gives (0 = chance, 1 = always). Each
              isolate counts once, and an unclustered one is a type of its own. Isolates without a value, or whose lanes disagree, are left
              out and listed.
            </li>
            <li>
              <b>PulseNet settings</b> — this button sets the values with which PulseNet compares PFGE patterns: Dice, UPGMA, and a tolerance
              and an optimisation of 1.5% of the lane length. All the lanes must be normalised with the same marker. The
              optimisation makes the lanes look more alike, so a cut-off chosen without it can join different types: check it with replicates.
              PulseNet uses{' '}
              <i>Salmonella</i> Braenderup H9812 cut with XbaI, which is not among the built-in markers: define it once in step 3.3, pasting the
              sizes given in{' '}
              <a href="https://doi.org/10.1128/JCM.43.3.1045-1050.2005" target="_blank" rel="noreferrer">
                Hunter et al. (2005)
              </a>
              , and choose it in your other gels.
            </li>
            <li>
              <b>Colour strips</b> — open <i>Colour strips</i> above the dendrogram to draw metadata such as the country or your own fields
              as columns of colours next to the tree, with their legend below. Each strip has at most nine colours (five in greyscale): with more
              values, the most frequent ones get a colour and the others share a grey. The strips are in the exports and the report, and are
              saved with the comparison.
            </li>
            <li>
              <b>Susceptibility and genes</b> — open it above the dendrogram and press <i>Import isolate data…</i> to add a CSV table with one row
              per isolate: drugs as S, I or R, genes as 1/0 or +/−, and any other column (MLST, source…). The rows are joined to the lanes by strain
              number, lane name or one of your fields. The values are stored as lane fields; those that a lane already has are kept unless you ask to
              replace them. The drugs and genes are drawn at the right of the dendrogram, in the exports and the report. Results must be already
              interpreted: GelJ Web does not apply EUCAST or CLSI breakpoints to zones or MICs. An empty cell means not tested.
            </li>
            <li>
              <b>Results of AMRFinderPlus, ABRicate or ResFinder</b> — the same dialog reads their tab-separated files, several at once, all of one
              tool and database. Every reported hit is a present gene, also the partial ones, with the name given by the tool. A gene that is not
              reported is absent (0) only in the isolates of those files; the other lanes are left empty. The isolate is the name given with{' '}
              <code>--name</code> (AMRFinderPlus), the sequence file (ABRicate) or else the results file: rename <code>ResFinder_results_tab.txt</code>{' '}
              with the name of the isolate. Load only files made with the same versions, thresholds and options.
            </li>
            <li>
              <b>Resistance</b> — this tab counts, for each drug and gene of the panel, the isolates that are resistant or carry it, overall and in each
              cluster of the cut-off, and gives the MAR index of every isolate. Fisher&apos;s exact test says whether the results change with the cluster;
              its p-values are exploratory. I is never counted as resistant, and what was not tested is not counted.
            </li>
            <li>
              <b>iTOL</b> — this button downloads a ZIP with the tree and its annotations (names, clusters, colour strips, susceptibilities and genes) for{' '}
              <a href="https://itol.embl.de" target="_blank" rel="noreferrer">
                iTOL
              </a>
              . Unzip it, upload <i>tree.nwk</i> there and drag the other files onto the tree. GelJ Web sends nothing: the names and metadata
              leave your computer when you upload them.
            </li>
            <li>
              <b>R</b> — this button downloads a ZIP with the tree, the metadata, the distances, the bands and the panel as tables, and a script,{' '}
              <i>analysis.R</i>, that reads them and draws the dendrogram. It installs nothing: it uses ggtree and ape if you have them, and base R
              if not. The tables have the values exactly as they are here, so open them in R, or import them as text in a spreadsheet.
            </li>
            <li>
              <b>Colours</b> — open <i>Colours</i> above the dendrogram to pick a palette (default, colour-blind safe, or greyscale for
              black-and-white printing), change the colour of the branches, band ticks, node values, bootstrap values and cut-off line, and
              give each cluster of the current cut-off its own colour (clusters are identified by their number). <i>Reset</i> restores the
              defaults. The colours are used in the SVG and PNG exports and in the report, and are saved with the comparison; saving again
              under the same name updates the opened comparison.
            </li>
            <li>
              <b>Bootstrap</b> — resamples the characters (band classes for band-based measures, blocks of the profile for curve-based ones) and
              rebuilds the tree. The number at each branch (blue by default) is the percentage of replicates that contain the same group of lanes; values
              above about 70% indicate a robust group. Branches that only reflect the order in which equally similar lanes were joined have no value. Together with the cophenetic correlation it tells how well the dendrogram represents
              the data.
            </li>
            <li>
              <b>Optimisation and tolerance</b> — the <i>tolerance</i> is the largest difference between two bands counted as the same band;
              the <i>optimisation</i> (as in GelCompar II and BioNumerics) lets two whole lanes shift by up to that amount before their bands
              are matched, compensating for lanes that ran slightly faster or slower. Both are percentages of what you choose:{' '}
              <i>the molecular-weight range</i> of the compared lanes, as in GelJ (it is laxer for small bands than for large ones, and adding
              lanes can change the similarity of the others); <i>the weight of each band</i>, the same proportion for every band, which also
              serves for lanes with different markers; or <i>the lane length</i>, the distance between bands on the gel, as in GelCompar II
              and BioNumerics, only for lanes normalised with the same marker. The last two do not depend on the lanes compared.
              The same number means something different in each: for PFGE, start with about 1–1.5% of the lane length or 5% of the weight.
              Unless you choose one, the app uses 1.5% of the lane length for lanes with the same marker and 5% of the weight otherwise.
              Saved comparisons keep the tolerance they were saved with (the older ones, the molecular-weight range).{' '}
              <i>Optimise tolerance…</i> builds the dendrogram of the selected lanes for a grid of tolerances and optimisations and scores
              each setting by the cophenetic correlation (how faithfully the dendrogram represents the similarities) and, if you choose a
              field with known groups (e.g. MLST or a reference typing), by the adjusted Rand index between those groups and the clusters at
              the cut-off (1 = identical, about 0 = chance). Lanes with an empty field are left out of the index. The heatmap and the curve
              show the scores; ties go to the smallest optimisation and tolerance. <i>Apply and compare</i> uses the selected setting, which
              is saved with the comparison and shown in the dendrogram title and export names. Band classes and the bootstrap ignore the
              optimisation.
            </li>
            <li>
              <b>Band matching</b> — groups the bands of all compared lanes into band classes using the tolerance (two bands of the same lane
              are never in the same class). The table shows which lane has a band in each class; export it as CSV or as a NEXUS 0/1 matrix
              for PAUP*, SplitsTree, MrBayes, PAST or other population-genetics software. The dendrogram matches the bands of each pair of
              lanes, so its similarities can differ from those of the classes; tick <i>Compute the similarities from the band classes</i> to
              use the same bands in the dendrogram, the matrix and the bootstrap (adding lanes can then change the classes).
              The bands of a class are all within the tolerance of its mean. Where bands are close together the classes can still separate
              two lanes that match as a pair: check that known duplicates share their classes.
            </li>
            <li>
              <b>Molecular weights</b> — step 3.3 shows the error that the migration model makes at each band of the marker. A curve with an R²
              close to 1 can still be far off at the ends of the marker. <i>Interpolation between the marker bands</i> gives the exact
              weight at every marker band; it usually has smaller errors between bands too, but not for every marker: compare the column{' '}
              <i>Error if left out</i>. The choice is saved with the experiment and written in its report; experiments already analysed
              keep their weights.
            </li>
          </ul>
        </div>
        <OfflineCard />
        {driveEnabled() && (
          <div className="card">
            <h3>Google Drive sync and sharing</h3>
            <ul>
              <li>
                <b>Sync</b> — optional. Press the cloud button in the top bar and <i>Sign in with Google</i>: experiments, comparisons, markers,
                laboratories and the reference library are copied to a <i>GelJ Web</i> folder in your own Google Drive (gel images as separate
                image files, uploaded once) and kept in sync on every
                computer where you sign in with the same account. Only what changed is sent, a few seconds after each change, when the connection
                returns and every few minutes; <i>Sync now</i> forces it. GelJ Web can only access the files it creates or that you open with it
                (the <code>drive.file</code> permission).
              </li>
              <li>
                <b>Offline</b> — keep working: changes are counted in the top bar and sent when you are back online. Google&apos;s access lasts
                about an hour and is renewed on your next click in the app (a Google window may open and close by itself), so syncing goes on
                without asking. If you turn off <i>Keep syncing without asking</i> in the Drive panel, press <i>Sync now</i> when the button
                shows <i>Sign in to sync</i>.
              </li>
              <li>
                <b>Conflicts</b> — if the same item was changed on two computers before syncing, both versions are kept: the newer keeps its name
                and the other one becomes a <i>conflict copy</i>. An item deleted on one computer but edited on the other is restored. Deleted
                items go to the Drive trash (recoverable for 30 days). Details are listed under <i>Sync notes</i> in the Drive panel.
              </li>
              <li>
                <b>Sharing</b> — <i>Share</i> on an experiment (or <i>Share…</i> for several) saves a copy in your Drive and gives read access to
                the people you name (Google e-mails them a link) or to anyone with the link. Recipients open the link, pick the file in
                Google&apos;s window and import it; they can also download it from Drive and use <i>Import</i>. Later changes are not sent: share
                again. Remove access in Google Drive.
              </li>
              <li>
                <b>Shared with you</b> — while you are signed in, GelJ Web looks for experiments other people shared with you each time it syncs.
                New ones light up the bell next to the cloud button; open it to <i>Import</i> them, <i>Open preview</i> first, or{' '}
                <i>Dismiss</i> them (the file stays in Drive). Each share is announced once per Google account. Tick{' '}
                <i>Also show a system notification</i> there to be told by your browser too. If a share does not appear, use the link in
                Google&apos;s e-mail or <i>Find in Google Drive…</i>.
              </li>
              <li>
                <b>Sign out</b> stops syncing and asks Google to remove GelJ Web&apos;s access; nothing is deleted in this browser or in Drive. If
                Google cannot be asked (offline, or the session has expired) the app tells you, and you can remove the access at <a href="https://myaccount.google.com/connections" target="_blank" rel="noreferrer">myaccount.google.com</a>.
              </li>
            </ul>
          </div>
        )}
        <div className="card">
          <h3>Reference library and identification</h3>
          <ul>
            <li>
              <b>Building the library</b> — on the <i>Library</i> page, select lanes of known type from complete experiments (with the same experiment search as the Compare page) and add them
              with a type name (pulsotype, ribotype, species…), or take the type from each lane&apos;s genus and species, species, MLST,
              strain number or one of your own lane fields. Marker lanes cannot be references. Filter the library by type, click a type to change it for one lane, use{' '}
              <i>Rename type…</i> to rename every lane of a type, and <i>Remove</i> to take a lane out of the library (the experiment is not
              changed). The library is included in backups.
            </li>
            <li>
              <b>Identifying lanes</b> — select one or several lanes and press <i>Identify</i> (also available per lane on the experiment page,
              and for the selected lanes on the comparison page). Every library lane is ranked by its similarity to each lane with the chosen
              measure; band-based measures use the tolerance chosen, or the one proposed for the lane and the library, as on the comparison page;
              lanes normalised with different markers can be compared through their molecular weights. A lane is <i>identified</i> as the type
              of its closest reference when the similarity reaches the cut-off (or, for Euclidean and Manhattan, the distance stays below it);
              otherwise it is shown as unidentified. A lane in the library is never matched with itself.
            </li>
            <li>
              <b>Reading the result</b> — with several lanes, a summary gives the identified type, the best match and the closest reference
              of <i>another</i> type: a small gap between the two means an uncertain identification. Click a lane to see its ranked matches
              with the matched and unmatched bands (molecular weights) and the lane next to its closest references (green: matched band, red:
              unmatched). <i>Summary CSV</i> and <i>Matches CSV</i> export the results.
            </li>
          </ul>
        </div>
        <div className="card">
          <h3>Coming from GelCompar II or BioNumerics</h3>
          <p>
            Use <i>Import band table</i> on the Experiments page to bring band data exported from GelCompar II / BioNumerics (band-matching or
            character tables, lists of bands), GelJ or a spreadsheet as CSV or tab-delimited text. Map the columns (lane key, strain, genus,
            species, country, MLST, comments, laboratory, bands; other columns can become lane fields), check the preview and import: each table becomes an experiment of lanes
            drawn from their bands.
          </p>
          <p style={{ margin: 0 }}>
            Imported lanes have molecular weights but no densitometric curve, so they are compared with band-based coefficients only
            (Dice, Jaccard…). Weights estimated by different software differ by a few per cent: raise the tolerance until known duplicates
            match. The{' '}
            <a href="https://github.com/joheras/gelj/blob/main/web/docs/migration-from-gelcompar.md" target="_blank" rel="noreferrer">
              migration guide
            </a>{' '}
            maps reference systems, tolerance, coefficients, clustering and cut-offs to GelJ Web and lists the supported layouts.
          </p>
        </div>
        <div className="card">
          <h3>Coming from the desktop GelJ</h3>
          <p>
            Use <i>Import from GelJ desktop</i> on the Experiments page. It reads the ZIP files made by the desktop's <i>Export experiment</i>{' '}
            and <i>Backups › Create backup</i>, or the GelJ folder itself (choose the folder that holds <code>GelJDBImages</code> and{' '}
            <code>standardfiles</code>). The preview lists every experiment with its lanes, reference lanes, marker and laboratory; experiments
            imported before are unselected.
          </p>
          <p style={{ margin: 0 }}>
            Lanes keep their details (genus, species, strain, country, MLST, comments and extra fields), bands and molecular
            weights. When the reference lanes and the marker are known, the lanes are normalised again by GelJ Web and the preview shows how
            close the new molecular weights are to the desktop's. Desktop markers become user markers, labs become laboratories, and backups
            made by an up-to-date desktop also bring study names and comparisons. Unfinished experiments cannot be imported (they are
            serialised Java objects). Backups of older desktop versions do not include the database tables, so names and lane details are
            missing and reference lanes are recognised from their molecular weights; see the{' '}
            <a href="https://github.com/joheras/gelj/blob/main/web/docs/desktop-import.md" target="_blank" rel="noreferrer">
              format notes
            </a>
            .
          </p>
        </div>
        <div className="card">
          <h3>Analysis reports</h3>
          <p>
            <i>Report</i> on an experiment page, and on the Compare page once a comparison has been computed, opens a printable report for lab
            records or the methods section of a publication. Choose A4 or US Letter and press <i>Print / Save as PDF</i>; in the print dialog,
            choose <i>Save as PDF</i> as the destination to obtain a PDF. Press <i>Back</i> (or Esc) to return.
          </p>
          <ul>
            <li>
              <b>Experiment report</b> — experiment, laboratory and dates; original and processed image; the preprocessing operations applied
              (recorded for experiments analysed from this version on); lanes and their metadata; reference lanes, marker and migration model
              (formula, parameters, R² and calibration chart); normalised gel with its bands; and the table of band positions and molecular
              weights.
            </li>
            <li>
              <b>Comparison report</b> — every setting (similarity measure, tolerance, linkage, cut-off, bootstrap replicates), the lanes with
              their experiments and laboratories, dendrogram, clusters, cophenetic correlation, similarity matrix and band-matching matrix.
            </li>
          </ul>
          <p className="small muted" style={{ margin: 0 }}>
            Both include the software version and build, the generation date, a SHA-256 checksum of every image used (to verify that an
            exported image is the one analysed) and a suggested methods paragraph. They are designed to be readable in black and white.
          </p>
        </div>
        <div className="card">
          <h3>Keyboard shortcuts</h3>
          <table className="grid small">
            <tbody>
              <tr>
                <td>
                  <span className="kbd">a</span>
                </td>
                <td>Toggle add mode (lanes or bands)</td>
              </tr>
              <tr>
                <td>
                  <span className="kbd">Del</span>
                </td>
                <td>Delete the selected lane or bands</td>
              </tr>
              <tr>
                <td>
                  <span className="kbd">f</span>
                </td>
                <td>Fix / unset the selected lane as reference</td>
              </tr>
              <tr>
                <td>
                  <span className="kbd">Ctrl+Z</span> / <span className="kbd">r</span>
                </td>
                <td>Undo / redo</td>
              </tr>
              <tr>
                <td>Double-click</td>
                <td>Add a band at that position (band-picking steps)</td>
              </tr>
              <tr>
                <td>
                  <span className="kbd">d</span>
                </td>
                <td>Mark the selected bands as doubtful, or as firm again (step 4.3)</td>
              </tr>
              <tr>
                <td>
                  <span className="kbd">↑</span>/<span className="kbd">↓</span>
                </td>
                <td>In the band table: move the band 1 px on the gel (10 px with Shift). In the lane table: change the value</td>
              </tr>
              <tr>
                <td>
                  <span className="kbd">Shift</span>/<span className="kbd">Ctrl</span>+click, <span className="kbd">Shift</span>+drag
                </td>
                <td>Select several bands of a lane (on the lane or its profile)</td>
              </tr>
              <tr>
                <td>
                  <span className="kbd">Ctrl+A</span>
                </td>
                <td>Select every band of the selected lane</td>
              </tr>
              <tr>
                <td>
                  <span className="kbd">Ctrl+C</span> / <span className="kbd">Ctrl+V</span>
                </td>
                <td>Copy the selected bands (all if none) / paste them into the selected lane</td>
              </tr>
              <tr>
                <td>
                  <span className="kbd">Alt</span>
                </td>
                <td>On the lane profile: place or move a band exactly, without snapping to a peak</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
