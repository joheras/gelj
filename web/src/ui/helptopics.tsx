// Contents of the Help page. A topic answers one question: its summary, always in view, says which.
import type { ReactNode } from 'react';
import { driveEnabled } from '../drive/config';
import { OfflineStatus } from './AppStatus';
import { ARTICLE, buildLabel } from './buildInfo';
import { Key, Link, Rows } from './helpparts';
import { ReportProblem } from './ReportProblem';

export interface HelpTopic {
  title: string;
  summary: string;
  body: ReactNode;
  /** Other words to find it by: what is inside a component, and names that the text does not use. */
  words?: string;
}

export interface HelpSection {
  id: string;
  title: string;
  topics: HelpTopic[];
}

const DOCS = 'https://github.com/joheras/gelj/blob/main/web/docs';

const ANALYSIS: HelpTopic[] = [
  {
    title: 'Prepare the image',
    summary: 'Crop, invert, contrast, rotation and background (step 1).',
    body: (
      <>
        <p>
          The lanes must be vertical, with the wells at the top. Crop what is not gel, and flip or rotate the image if needed.
        </p>
        <p>
          In <i>1.4 Other operations</i>, <i>Subtract background</i> removes uneven light and smears. Use a radius at least as large as the widest
          band, and tick <i>Light background</i> for dark bands on a light gel. There are also a gamma correction and a 3×3 median filter.
        </p>
      </>
    ),
  },
  {
    title: 'Find the lanes and the markers',
    summary: 'Correct the lanes found and say which ones are markers (step 2).',
    words: 'reference ladder',
    body: (
      <p>
        Lanes are found from the dark gaps between them. Add, move, resize or delete them as needed. Then, in <i>2.3 Reference lanes</i>, mark the
        lanes with the molecular-weight marker: they are used to correct the rest of the gel. Put markers at both sides of the gel, and in the
        middle if you can, to correct smiles well.
      </p>
    ),
  },
  {
    title: 'Normalise and calculate the weights',
    summary: 'Marker bands, choice of the marker and migration model (step 3).',
    words: 'ladder molecular weight standard curve R2 smile distortion',
    body: (
      <>
        <p>
          Check the bands of the marker lanes and choose the marker, or define a new one with its weights. Every lane is then stretched to fit the
          marker, which corrects smiles and distortions.
        </p>
        <p>
          <b>Which model?</b> Step 3.3 shows the error at each band of the marker. A curve with an R² close to 1 can still be far off at the ends.{' '}
          <i>Interpolation between the marker bands</i> is exact at every marker band and usually better between them, but not for every marker:
          compare the column <i>Error if left out</i>.
        </p>
        <p>The model is saved with the experiment and written in its report. Experiments already analysed keep their weights.</p>
      </>
    ),
  },
  {
    title: 'Detect and correct the bands',
    summary: 'Threshold for the gel or for each lane, and editing by hand (step 4).',
    words: 'profile peak densitometric curve',
    body: (
      <>
        <p>
          Bands are the peaks of the profile of each lane above a threshold. Set it for the whole gel (4.1), adjust it lane by lane (4.2), and correct
          the bands by hand (4.3). The profile of the selected lane is drawn beside it, and you can edit in either place:
        </p>
        <ul>
          <li>
            <b>Add:</b> click on the profile to add a band at the nearest peak. Hold <Key>Alt</Key> for the exact position.
          </li>
          <li>
            <b>Move:</b> drag the band.
          </li>
          <li>
            <b>Select several:</b> drag over an area of the profile.
          </li>
        </ul>
      </>
    ),
  },
  {
    title: 'Copy bands to other lanes',
    summary: 'For lanes with the same pattern, or for the markers.',
    body: (
      <p>
        Select some bands, or none to take them all, and use <i>Copy bands to other lanes</i>, or <Key>Ctrl+C</Key> and <Key>Ctrl+V</Key>. They keep
        their relative position in the lane, or their row in the image, and can be moved to the nearest peaks of the other lane.
      </p>
    ),
  },
  {
    title: 'Mark doubtful bands',
    summary: 'Bands you are not sure of, which comparisons treat as missing data.',
    words: 'uncertain weak faint',
    body: (
      <>
        <p>
          In step 4.3, tick <i>Doubtful</i> in the band table, or press <Key>d</Key> with some bands selected. They are drawn dashed and are{' '}
          <i>?</i> in the band matrix. In band-based comparisons they add neither a match nor a difference, and neither does a band of another
          lane that only matches a doubtful one. Curve-based measures ignore the marks.
        </p>
        <p>
          <b>Decide by looking at the gel, not at the dendrogram:</b> marking the bands that do not match makes any two lanes look alike.
        </p>
      </>
    ),
  },
  {
    title: 'Describe the lanes, with your own fields',
    summary: 'Strain, species, country, MLST… and any other column you need.',
    words: 'metadata laboratory lab source date',
    body: (
      <>
        <p>
          Fill the table of step <i>5.1 Lane details</i>, or <i>Lane metadata</i> on the experiment page later. <i>+ Add field</i> adds a column of
          your own, such as <i>Source</i> or <i>Date of isolation</i>. The buttons of its header rename it (✎), move it (◂ ▸) or remove it with its
          values (✕).
        </p>
        <p>
          Your fields work like the built-in ones: in dendrogram labels, searches, the library, exports and reports. <i>Use the fields of…</i>{' '}
          copies the fields of another experiment. Those with the same name, ignoring capitals, are one field across experiments.
        </p>
        <p>
          You can also record the laboratory. Manage the list in <i>Labs</i>, where <i>my lab</i> is the one chosen for new experiments.
        </p>
      </>
    ),
  },
  {
    title: 'Leave an analysis and go on later',
    summary: 'Your work is saved as you go.',
    words: 'resume draft lost autosave',
    body: (
      <p>
        If you leave the assistant or the page closes, resume your work from <i>Unfinished changes</i> on the Experiments page. A finished experiment
        that you edit keeps its results until you press <i>Finish</i>. Unfinished changes stay in this browser: they are not synced or exported.
      </p>
    ),
  },
];

const COMPARISON: HelpTopic[] = [
  {
    title: 'Choose the lanes',
    summary: 'Search experiments and add lanes from as many as you need.',
    body: (
      <p>
        On the <i>Compare</i> page, search by name, laboratory, date (<i>2025-03</i>) or lane details such as the strain or the species. Tick the
        lanes of an experiment, or press <i>Select … matching lanes</i> to add all those that match the search. Your selection is listed by
        experiment, where you can remove lanes. Then choose the settings and press <i>Compare</i>.
      </p>
    ),
  },
  {
    title: 'Which similarity measure should I use?',
    summary: 'Bands or curves, and how the tree is built.',
    words: 'coefficient linkage clustering UPGMA Dice Jaccard Pearson Ward',
    body: (
      <>
        <Rows
          head={['Measure', 'What it compares']}
          rows={[
            ['Dice, Jaccard, Ochiai, Jeffrey’s X, band difference', 'Which bands the lanes share, given a tolerance. Intensity does not count.'],
            ['Pearson, cosine, Euclidean, Manhattan', 'The whole profile of the lanes, with the intensity. They need the image, so they cannot be used with imported band tables.'],
          ]}
        />
        <p>
          <b>Dice with UPGMA</b> is the usual choice for PFGE and rep-PCR. The other linkages are UPGMC, single, complete, mean and Ward. Whatever you
          use, give it in your methods: the report writes it for you.
        </p>
      </>
    ),
  },
  {
    title: 'Set the tolerance and the optimisation',
    summary: 'How far apart two bands can be and still be the same band.',
    words: 'position tolerance shift match',
    body: (
      <>
        <p>
          The <b>tolerance</b> is the largest difference between two bands counted as the same. The <b>optimisation</b> lets two whole lanes shift by
          up to that amount before they are matched, for lanes that ran slightly faster or slower. Both are percentages of what you choose:
        </p>
        <Rows
          head={['Percentage of', 'When to use it']}
          rows={[
            ['The lane length', 'Lanes with the same marker. It is the one of GelCompar II and BioNumerics. Start with 1–1.5% for PFGE; 1.5% is proposed.'],
            ['The weight of each band', 'Lanes with different markers. Start with 5%, the value proposed.'],
            ['The molecular-weight range', 'To repeat results of GelJ. It is laxer for small bands than for large ones, and adding lanes can change the similarity of the others.'],
          ]}
        />
        <p>
          The same number means something different in each. Saved comparisons keep the tolerance they were saved with. Band classes and the bootstrap
          ignore the optimisation.
        </p>
      </>
    ),
  },
  {
    title: 'Find the best tolerance',
    summary: 'Try many settings at once with “Optimise tolerance…”.',
    words: 'cophenetic correlation adjusted Rand grid heatmap',
    body: (
      <>
        <p>
          <i>Optimise tolerance…</i> builds the dendrogram for a grid of settings and scores each one by:
        </p>
        <ul>
          <li>
            the <b>cophenetic correlation</b>: how faithfully the dendrogram represents the similarities;
          </li>
          <li>
            the <b>adjusted Rand index</b>, if you choose a field with known groups such as MLST: how well the clusters at the cut-off agree with them
            (1 = identical, about 0 = chance). Lanes without a value are left out.
          </li>
        </ul>
        <p>
          On a tie, the smallest values win. <i>Apply and compare</i> uses the setting selected. The best guide is still to have replicates of the same
          isolate, which should come out together.
        </p>
      </>
    ),
  },
  {
    title: 'Define clusters with a cut-off',
    summary: 'For instance 80% similarity for PFGE pulsotypes.',
    words: 'threshold group pulsotype',
    body: (
      <p>
        Tick <i>Cut-off at</i> and give a similarity or, for Euclidean and Manhattan, a distance. Lanes joined above it form a cluster, which is
        coloured and numbered in the <i>Cluster</i> column. <i>Clusters CSV</i> exports them. There is no cut-off that is right for every species and
        method: justify yours with replicates or with a reference method (see <i>Types and discriminatory power</i>).
      </p>
    ),
  },
  {
    title: 'Is the dendrogram reliable?',
    summary: 'Bootstrap support and cophenetic correlation.',
    words: 'resampling replicates robust branches',
    body: (
      <>
        <p>
          <b>Bootstrap</b> resamples the band classes, or blocks of the profile in curve-based measures, and builds the tree again many times. The number
          at a branch is the percentage of trees with the same group of lanes: above about 70% the group is robust. Branches that only reflect the
          order in which equally similar lanes were joined have no number.
        </p>
        <p>
          The <b>cophenetic correlation</b>, above the dendrogram, tells how well the tree represents the similarities: the closer to 1, the better.
        </p>
      </>
    ),
  },
  {
    title: 'Band matching',
    summary: 'Table of which lane has each band, as 0 and 1.',
    words: 'band classes binary matrix presence absence NEXUS PAUP SplitsTree MrBayes population genetics',
    body: (
      <>
        <p>
          The bands of all the lanes are grouped into classes with the tolerance. Export the table as CSV, or as NEXUS for PAUP*, SplitsTree, MrBayes or
          PAST.
        </p>
        <p>
          The dendrogram matches the bands of each pair of lanes, so it can differ from the classes. Tick <i>Compute the similarities from the band
          classes</i> to use the same bands in the dendrogram, the table and the bootstrap; adding lanes can then change the classes. Where bands are
          very close, two lanes that match as a pair can be in different classes: check your duplicates.
        </p>
      </>
    ),
  },
  {
    title: 'PulseNet settings',
    summary: 'Compare PFGE patterns as PulseNet does.',
    words: 'Salmonella Braenderup H9812 XbaI',
    body: (
      <>
        <p>
          <i>Use PulseNet settings</i> sets Dice, UPGMA, and a tolerance and an optimisation of 1.5% of the lane length. All the lanes must have the same
          marker. The optimisation makes lanes look more alike, so a cut-off chosen without it can join different types: check it with replicates.
        </p>
        <p>
          PulseNet uses <i>Salmonella</i> Braenderup H9812 cut with XbaI, which is not among the built-in markers. Define it once in step 3.3 with the
          sizes given in <Link to="https://doi.org/10.1128/JCM.43.3.1045-1050.2005">Hunter et al. (2005)</Link>, and choose it in your other gels.
        </p>
      </>
    ),
  },
];

const EPIDEMIOLOGY: HelpTopic[] = [
  {
    title: 'Types and discriminatory power',
    summary: 'Number of types, Simpson’s index and replicates.',
    words: 'typing diversity Hunter Gaston',
    body: (
      <>
        <p>
          The <i>Typing</i> tab gives the number of types and Simpson’s index of diversity at several cut-offs, without the markers. The index describes
          the method only if the isolates are unrelated.
        </p>
        <p>
          If some isolates are in several lanes, choose the field that identifies them, such as the strain number. Each isolate then counts once, and{' '}
          <i>Replicates</i> shows how similar its lanes are and the highest cut-off that keeps them together. Replicates run in different gels are the
          best guide to choose a cut-off.
        </p>
      </>
    ),
  },
  {
    title: 'Compare the clusters with MLST or another typing',
    summary: 'Adjusted Rand index and Wallace coefficients.',
    words: 'agreement concordance serotype Comparing Partitions',
    body: (
      <>
        <p>
          Set a cut-off and, at the end of the <i>Typing</i> tab, choose the field with the other types.
        </p>
        <ul>
          <li>
            <b>Adjusted Rand index:</b> overall agreement (1 = the same groups, about 0 = chance).
          </li>
          <li>
            <b>Wallace coefficient:</b> how likely it is that two isolates of the same type by one method are also of the same type by the other. The
            adjusted one discounts chance (0 = chance, 1 = always).
          </li>
        </ul>
        <p>
          An unclustered isolate is a type of its own. Isolates without a value (empty, ND, NA or a dash), or whose lanes disagree, are left out. With
          fewer than about 50 isolates the intervals are only a rough guide.
        </p>
      </>
    ),
  },
  {
    title: 'Import resistances, genes and other data of the isolates',
    summary: 'From a CSV table with one row per isolate.',
    words: 'antibiogram susceptibility S I R panel Excel metadata EUCAST CLSI MIC',
    body: (
      <>
        <p>
          Compare the lanes, open <i>Susceptibility and genes</i> above the dendrogram and press <i>Import isolate data…</i>. In your table:
        </p>
        <Rows
          rows={[
            ['Isolate', 'One column with the strain number, the name of the lane or one of your fields. Capitals and extra spaces are ignored, but EC-101 and EC101 are different.'],
            ['Drugs', 'S, I or R, already interpreted: no EUCAST or CLSI breakpoints are applied to zones or MICs.'],
            ['Genes', '1/0 or +/−.'],
            ['Anything else', 'MLST, source, date… They become lane fields.'],
            ['Empty cells', 'Not tested. They are never taken as susceptible or absent, and never erase a value.'],
          ]}
        />
        <p>
          Lanes keep the values they already have unless you ask to replace them. Drugs and genes are drawn at the right of the dendrogram, also in
          the exports and the report. An isolate with several rows in the table is left out.
        </p>
      </>
    ),
  },
  {
    title: 'Edit the data of the isolates as a table',
    summary: 'Type or correct them without a file, or paste them from Excel.',
    words: 'spreadsheet cells columns type paste antibiogram susceptibility genes MLST metadata',
    body: (
      <>
        <p>
          Compare the lanes, open <i>Susceptibility and genes</i> above the dendrogram and press <i>Edit as a table…</i>. There is one row per lane.
        </p>
        <ul>
          <li>Add one or more columns, such as “Ampicillin, blaTEM”.</li>
          <li>Paste a block of cells copied from a spreadsheet: it fills the table from the cell where you paste it.</li>
          <li>Enter and the up and down arrows move along the column.</li>
          <li>Emptying a cell deletes its value. Nothing changes until you save.</li>
        </ul>
        <p>To rename or remove a column that was already saved, open the experiment.</p>
      </>
    ),
  },
  {
    title: 'Import results of AMRFinderPlus, ABRicate or ResFinder',
    summary: 'The same dialog reads their files, several at once.',
    words: 'genome WGS AMR virulence VFDB CARD plasmid',
    body: (
      <>
        <p>
          Choose all the files of <b>one tool and database</b>, made with the same versions, thresholds and options. Every hit reported is a present
          gene, also the partial ones, with the name given by the tool. A gene that is not reported is absent only in the isolates of those files; the
          other lanes are left empty.
        </p>
        <p>The name of the isolate is taken from:</p>
        <Rows
          rows={[
            ['AMRFinderPlus', <>what you gave with <code>--name</code>, or else the name of the file</>],
            ['ABRicate', 'the sequence file'],
            ['ResFinder', <>the name of the file: rename <code>ResFinder_results_tab.txt</code> with the one of the isolate</>],
          ]}
        />
      </>
    ),
  },
  {
    title: 'Resistance by cluster',
    summary: 'Percentages, MAR index and Fisher’s exact test.',
    words: 'multidrug MDR Benjamini-Hochberg p-value association',
    body: (
      <>
        <p>
          The <i>Resistance</i> tab counts the isolates that are resistant, or carry each gene, overall and in each cluster of the cut-off. I is never
          counted as resistant, and what was not tested does not count.
        </p>
        <ul>
          <li>
            <b>MAR index:</b> drugs with R divided by drugs tested. Compare only isolates tested with the same drugs.
          </li>
          <li>
            <b>Fisher’s exact test:</b> whether the results change with the cluster. The p-values are exploratory, because the isolates of an outbreak are
            not independent.
          </li>
          <li>
            <b>Resistant to 3 or more drugs</b> is not multidrug resistance (MDR), which is defined by antimicrobial categories.
          </li>
        </ul>
      </>
    ),
  },
];

const OUTPUT: HelpTopic[] = [
  {
    title: 'Which export do I need?',
    summary: 'All the formats, and what each one is for.',
    words: 'download save figure PNG SVG CSV Newick PDF',
    body: (
      <Rows
        head={['Export', 'Use it for']}
        rows={[
          ['SVG', 'Figures of an article: it can be edited, and enlarged without losing quality.'],
          ['PNG', 'Presentations and documents.'],
          ['Newick', 'The tree alone, for FigTree, MEGA or other programs.'],
          ['iTOL', 'The tree with its annotations, to edit it in iTOL.'],
          ['R', 'Everything as tables, with a script that draws the dendrogram.'],
          ['CSV and NEXUS', 'Clusters, similarity matrix, band table, typing and resistance.'],
          ['Report', 'A PDF with the settings and results, for your records and your methods section.'],
        ]}
      />
    ),
  },
  {
    title: 'Colours of the dendrogram',
    summary: 'Palettes for colour blindness and for printing in black and white.',
    words: 'color greyscale palette',
    body: (
      <p>
        Open <i>Colours</i> above the dendrogram to choose a palette, change the colour of branches, bands, numbers and cut-off line, or give each cluster
        its own. <i>Reset</i> restores the defaults. The colours are used in the SVG, the PNG and the report. Save the comparison again under the same
        name to keep them.
      </p>
    ),
  },
  {
    title: 'Colour strips',
    summary: 'Country, source or any other field, as colours next to the tree.',
    words: 'metadata legend annotation color',
    body: (
      <p>
        Open <i>Colour strips</i> above the dendrogram and tick the fields. The legend is drawn below. A strip has at most nine colours, or five in
        greyscale: with more values, the most frequent ones get a colour and the others share a grey.
      </p>
    ),
  },
  {
    title: 'Open the dendrogram in iTOL',
    summary: 'Tree, names, clusters, strips, resistances and genes.',
    body: (
      <ol>
        <li>
          Press <i>iTOL</i> and unzip the file.
        </li>
        <li>
          Upload <i>tree.nwk</i> to <Link to="https://itol.embl.de">itol.embl.de</Link>.
        </li>
        <li>
          Drag the other <i>.txt</i> files, except README, onto the tree.
        </li>
        <li>GelJ Web sends nothing: the names and data leave your computer when you upload them.</li>
      </ol>
    ),
  },
  {
    title: 'Go on in R',
    summary: 'Tables and a script that draws the dendrogram.',
    words: 'ggtree ape Rscript statistics',
    body: (
      <p>
        Press <i>R</i>, unzip the file, set its folder as the working directory and run <code>source("analysis.R")</code>. It installs nothing: it uses
        ggtree and ape if you have both, and base R if not. The tables have your values exactly as they are, so in a spreadsheet import all their columns
        as text.
      </p>
    ),
  },
  {
    title: 'Reports for the laboratory or an article',
    summary: 'All the settings and results, with a methods paragraph.',
    words: 'print PDF checksum SHA-256 methods',
    body: (
      <>
        <p>
          Press <i>Report</i> on an experiment or on a comparison, choose A4 or US Letter and press <i>Print / Save as PDF</i>. In the print dialog, choose{' '}
          <i>Save as PDF</i>.
        </p>
        <ul>
          <li>
            <b>Experiment:</b> original and processed images, operations applied, lanes, marker, migration model, normalised gel and bands.
          </li>
          <li>
            <b>Comparison:</b> settings, lanes, dendrogram, clusters, similarity matrix and band matrix.
          </li>
        </ul>
        <p>
          Both have the version of the program, the date, a checksum (SHA-256) of every image, to verify that an image is the one analysed, and a
          suggested methods paragraph.
        </p>
      </>
    ),
  },
];

const LIBRARY: HelpTopic[] = [
  {
    title: 'Build a library of known types',
    summary: 'Reference lanes with their pulsotype, ribotype, species…',
    body: (
      <p>
        On the <i>Library</i> page, select lanes of finished experiments and add them with the name of their type, or take it from their species, MLST,
        strain number or one of your fields. Markers cannot be references. Click a type to change it for one lane, or use <i>Rename type…</i> for all
        of them. <i>Remove</i> takes a lane out of the library without changing its experiment.
      </p>
    ),
  },
  {
    title: 'Identify a lane',
    summary: 'Find the most similar references, and read the result.',
    words: 'unknown match cut-off',
    body: (
      <>
        <p>
          Select one or more lanes and press <i>Identify</i>, on the Library, Compare or experiment pages. A lane gets the type of its closest reference
          if the similarity reaches the cut-off; if not, it is unidentified. A lane is never matched with itself.
        </p>
        <p>
          Look also at the closest reference of <i>another</i> type: if it is almost as similar, the identification is uncertain. Click a lane to see its
          matches, with the shared bands in green and the others in red.
        </p>
      </>
    ),
  },
];

const BRING: HelpTopic[] = [
  {
    title: 'From GelCompar II, BioNumerics or a spreadsheet',
    summary: 'Import tables of bands.',
    words: 'migration CSV',
    body: (
      <>
        <p>
          Use <i>Import band table</i> on the Experiments page with a CSV or tab-separated file: band-matching tables, or lists of bands. Say what each
          column is, check the preview and import it.
        </p>
        <p>
          These lanes have weights but no image, so only band-based measures can compare them. The weights of different programs differ by a few per cent:
          raise the tolerance until known duplicates match. The <Link to={`${DOCS}/migration-from-gelcompar.md`}>migration guide</Link> explains the
          equivalent settings.
        </p>
      </>
    ),
  },
  {
    title: 'From GelJ for desktop',
    summary: 'Import its experiments, markers, laboratories and comparisons.',
    words: 'Java backup ZIP',
    body: (
      <>
        <p>
          Use <i>Import from GelJ desktop</i> on the Experiments page with a ZIP made by <i>Export experiment</i> or <i>Backups › Create backup</i>, or with
          the GelJ folder itself (the one with <code>GelJDBImages</code> and <code>standardfiles</code>).
        </p>
        <p>
          Lanes keep their details, bands and weights. If the markers are known they are normalised again, and the preview shows how close the new weights
          are. Unfinished experiments cannot be imported. Backups of older versions have no names or lane details, and only recent ones bring comparisons:
          see the <Link to={`${DOCS}/desktop-import.md`}>format notes</Link>.
        </p>
      </>
    ),
  },
];

const DATA: HelpTopic[] = [
  {
    title: 'Where is my data? Make backups',
    summary: 'In this browser only, unless you turn on Google Drive.',
    words: 'privacy lost another computer restore move JSON',
    body: (
      <>
        <p>
          Images and results are stored in this browser{driveEnabled() ? ', and in your own Google Drive if you turn on the sync' : ''}. Nobody else sees them
          unless you share them. <b>Clearing the site data of the browser deletes them</b>, so export backups
          regularly: <i>Export all</i> on the Experiments page. Use <i>Import</i> to restore them, or to take them to another computer or browser.
        </p>
        <p>
          More in the <Link to="./privacy.html">privacy policy</Link> and the <Link to="./terms.html">terms of use</Link>.
        </p>
      </>
    ),
  },
  { title: 'Offline use and storage', summary: 'Install the app, and see the space it uses.', words: 'install persistent space update version disk reload', body: <OfflineStatus /> },
  {
    title: 'Bookmarks and the Back button',
    summary: 'Every page and experiment has its own address.',
    words: 'link URL tab share',
    body: (
      <p>
        You can bookmark an address, reload it or open it in another tab. It only works in this browser, where the data is: to give an experiment to
        someone, export {driveEnabled() ? 'or share it' : 'it'}. If you leave the assistant with Back, your work is kept in <i>Unfinished changes</i>.
      </p>
    ),
  },
];

const DRIVE: HelpTopic[] = [
  {
    title: 'Keep several computers in sync',
    summary: 'A copy of everything in your own Google Drive.',
    words: 'sync cloud sign in permission',
    body: (
      <>
        <p>
          It is optional. Press the cloud button in the top bar and <i>Sign in with Google</i>. Your data is copied to a <i>GelJ Web</i> folder of your
          Drive and kept up to date wherever you sign in with the same account. GelJ Web can only see the files that it creates or that you open with it.
        </p>
        <p>
          Changes are sent a few seconds later, or when you are back online; <i>Sync now</i> sends them at once. Google asks for access again about every
          hour: a window may open and close by itself. If you prefer to be asked, turn off <i>Keep syncing without asking</i>.
        </p>
      </>
    ),
  },
  {
    title: 'Changes on two computers, and deleted items',
    summary: 'Nothing is overwritten: both versions are kept.',
    words: 'conflict copy trash recover',
    body: (
      <p>
        If the same item was changed on two computers, the newer version keeps its name and the other one becomes a <i>conflict copy</i>. An item deleted on
        one and edited on the other is restored. Deleted items stay 30 days in the Drive trash. See <i>Sync notes</i> in the Drive panel.
      </p>
    ),
  },
  {
    title: 'Share an experiment',
    summary: 'With some people, or with anyone who has the link.',
    words: 'colleague send e-mail link permission',
    body: (
      <p>
        <i>Share</i> on an experiment saves a copy in your Drive and lets the people you name read it; Google e-mails them a link. They open it, choose the
        file in Google’s window and import it. Later changes are not sent: share it again. To remove the access, use Google Drive.
      </p>
    ),
  },
  {
    title: 'Receive a shared experiment',
    summary: 'The bell of the top bar announces them.',
    words: 'notification import shared with me',
    body: (
      <p>
        While you are signed in, the bell shows the new experiments shared with you: <i>Import</i> them, <i>Open preview</i> first, or <i>Dismiss</i> them.
        If one does not appear, use the link of Google’s e-mail or <i>Find in Google Drive…</i>.
      </p>
    ),
  },
  {
    title: 'Sign out of Google',
    summary: 'It stops the sync and deletes nothing.',
    words: 'revoke access disconnect',
    body: (
      <p>
        Signing out also asks Google to remove the access of GelJ Web. If that fails, for instance without a connection, the app tells you, and you can remove it
        at <Link to="https://myaccount.google.com/connections">myaccount.google.com</Link>.
      </p>
    ),
  },
];

const PROBLEMS: HelpTopic[] = [
  {
    title: 'Two lanes of the same isolate do not come out together',
    summary: 'Duplicates that should match.',
    words: 'different replicates similarity low',
    body: (
      <ol>
        <li>Check that both lanes have the same bands: a missing or extra weak band is the most usual cause. Correct it, or mark it as doubtful.</li>
        <li>Check the marker lanes and the error of the migration model in step 3.3.</li>
        <li>
          If the bands are the same but slightly displaced, raise the tolerance a little, or use the optimisation. <i>Optimise tolerance…</i> can help.
        </li>
      </ol>
    ),
  },
  {
    title: 'Everything looks alike',
    summary: 'Different patterns with a similarity that is too high.',
    words: 'same identical 100% tolerance high',
    body: (
      <p>
        The tolerance is probably too large: remember that 5% of the weight is not 5% of the lane length. Lower it, set the optimisation to 0, and check
        that not too many bands are marked as doubtful.
      </p>
    ),
  },
  {
    title: 'A setting is refused when I compare',
    summary: 'Messages about markers, positions or curves.',
    words: 'error cannot be used different markers band table Pearson',
    body: (
      <Rows
        head={['The message says that', 'What to do']}
        rows={[
          ['the lanes have different markers, or none', 'Use a tolerance in % of the weight of each band.'],
          ['some lanes were imported from a band table', 'Use a band-based measure, such as Dice: these lanes have no curve.'],
          ['some lanes have positions instead of weights', 'Compare them only with lanes of the same table, with a tolerance in % of the lane length.'],
        ]}
      />
    ),
  },
  {
    title: 'My table of isolates finds no lanes',
    summary: '“0 of … lanes found in the table”.',
    words: 'import CSV strain match isolate not found',
    body: (
      <p>
        The names must be the same in the table and in the lanes, except for capitals and spaces. In the dialog, choose the right column and lane field.
        If your lanes have no strain number yet, fill it in <i>Lane metadata</i> on the experiment page. Isolates with several rows in the table are left
        out.
      </p>
    ),
  },
  {
    title: 'My experiments have disappeared',
    summary: 'Each browser, and each address, has its own data.',
    words: 'lost empty missing deleted recover',
    body: (
      <p>
        Check that you are in the same browser, profile and address as always, and not in a private window. If the site data was cleared, import your last
        backup{driveEnabled() ? ', or sign in to Google Drive if you used the sync' : ''}. An analysis that you did not finish is in <i>Unfinished
        changes</i>, on the Experiments page.
      </p>
    ),
  },
];

const REFERENCE: HelpTopic[] = [
  {
    title: 'Keyboard shortcuts',
    summary: 'To edit lanes and bands faster.',
    words: 'Ctrl+C Ctrl+V Ctrl+A Ctrl+Z',
    body: (
      <Rows
        rows={[
          [<Key>a</Key>, 'Add mode on or off (lanes or bands)'],
          ['Double-click', 'Add a band there (band-picking steps)'],
          [<Key>Del</Key>, 'Delete the selected lane or bands'],
          [<Key>d</Key>, 'Mark the selected bands as doubtful, or as firm again (step 4.3)'],
          [<Key>f</Key>, 'Set or unset the selected lane as reference'],
          [<><Key>Ctrl+Z</Key> / <Key>r</Key></>, 'Undo / redo'],
          [<><Key>Shift</Key>/<Key>Ctrl</Key>+click, <Key>Shift</Key>+drag</>, 'Select several bands of a lane'],
          [<Key>Ctrl+A</Key>, 'Select every band of the lane'],
          [<><Key>Ctrl+C</Key> / <Key>Ctrl+V</Key></>, 'Copy the selected bands (all if none) / paste them into the selected lane'],
          [<><Key>↑</Key> / <Key>↓</Key></>, 'In the band table, move the band 1 px on the gel (10 px with Shift). In the lane table, change the value'],
          [<Key>Alt</Key>, 'On the profile, place or move a band without going to a peak'],
        ]}
      />
    ),
  },
  {
    title: 'How to cite GelJ',
    summary: 'The article, and the version you used.',
    words: 'reference publication citation paper',
    body: (
      <>
        <p>
          {ARTICLE.text} <Link to={ARTICLE.doi}>{ARTICLE.doi}</Link>
        </p>
        <p>Give also the version: {buildLabel()}. Reports include it.</p>
      </>
    ),
  },
  { title: 'Report a problem', summary: 'Or ask for something that is missing.', words: 'bug error issue GitHub contact suggestion', body: <ReportProblem /> },
  {
    title: 'Light and dark themes',
    summary: 'The button at the right of the top bar.',
    words: 'colour appearance system',
    body: (
      <p>
        Choose <i>System</i>, <i>Light</i> or <i>Dark</i>. Dendrograms and the band table are always on white, like their exports.
      </p>
    ),
  },
];

export function helpSections(): HelpSection[] {
  return [
    { id: 'analyse', title: 'Analyse a gel', topics: ANALYSIS },
    { id: 'compare', title: 'Compare lanes', topics: COMPARISON },
    { id: 'epidemiology', title: 'Types, resistances and genes', topics: EPIDEMIOLOGY },
    { id: 'exports', title: 'Figures and exports', topics: OUTPUT },
    { id: 'library', title: 'Identify with a library', topics: LIBRARY },
    { id: 'import', title: 'Bring data from other programs', topics: BRING },
    { id: 'data', title: 'Your data', topics: DATA },
    ...(driveEnabled() ? [{ id: 'drive', title: 'Google Drive', topics: DRIVE }] : []),
    { id: 'problems', title: 'Common problems', topics: PROBLEMS },
    { id: 'reference', title: 'Shortcuts, citation and contact', topics: REFERENCE },
  ];
}
