// Export of a comparison to R: the tree and its tables, which share the identifiers of the lanes, and a script that
// reads them and draws the dendrogram.
import { formatMw, UNKNOWN_BAND, type BandMatching } from './bandmatch';
import { leafOrder, toNewick, type ClusterNode } from './cluster';
import { itolIds, type TextFile } from './itol';
import { contrastText } from './palette';
import type { PanelColours, PanelColumn, PanelState } from './panel';

/**
 * A quoted CSV cell with the value exactly as it is. Unlike `csvCell`, text that a spreadsheet would run as a formula
 * gets no apostrophe: R would read it as part of the value (a strain "-12a" would become "'-12a"). README.txt says so.
 */
const cell = (s: string) => `"${s.replace(/"/g, '""')}"`;

/** Headers without line ends and all different: R finds columns by name. */
function uniqueHeaders(headers: string[]): string[] {
  const all = headers.map((h) => h.replace(/\s+/g, ' ').trim() || 'column');
  const used = new Set<string>();
  return all.map((h, i) => {
    let name = h;
    // A suffix must not take the name of a later column either.
    for (let k = 2; used.has(name) || (name !== h && all.indexOf(name, i) >= 0); k++) name = `${h}_${k}`;
    used.add(name);
    return name;
  });
}

const table = (headers: string[], rows: string[][]) => [headers.map(cell).join(','), ...rows.map((r) => r.join(',')), ''].join('\n');

/** Not understood values are missing too: their text is in metadata.csv. */
function panelCell(state: PanelState): string {
  if (state === 'present') return '1';
  if (state === 'absent') return '0';
  return state === null || state === 'other' ? 'NA' : cell(state);
}

const readme = (panel: boolean) => `Dendrogram and tables for R

tree.nwk       the dendrogram (Newick), with the bootstrap values if they were computed. Two lanes are joined at half
               their distance from the leaves, so the length of the path between them is the distance at which they join.
metadata.csv   one row per lane: identifier, name, experiment, laboratory, cluster (if a cut-off was set), metadata and
               your own fields that have some value.
distances.csv  distances between the lanes; 1 - similarity for coefficients such as Dice.
bands.csv      band classes, headed by their mean weight: 1 = band, 0 = no band, NA = doubtful band.
${panel ? 'panel.csv      susceptibilities (S, I, R) and genes (1 = present, 0 = absent); NA = no value, or one that was not understood\n               (its text is in metadata.csv).\n' : ''}analysis.R     reads the files, checks them and draws the dendrogram in dendrogram.pdf.

The first column, id, is the name of the lane in tree.nwk: letters, digits, dots, hyphens and underscores, all different.
The real names are in the column "name" of metadata.csv. The rows follow the dendrogram from top to bottom.

To run the script, unzip the files, set the working directory of R to their folder and use source("analysis.R"), or run
"Rscript analysis.R" there. It installs nothing: it draws with ggtree and ape if you have both, and with base R if not.

The files are UTF-8, and the values are written exactly as they are in GelJ Web. Spreadsheets run text that starts with
=, +, - or @ as a formula: to open these files in one, import them with all the columns as text.
`;

/** No value of the user is written in the script, only colours: names and fields could otherwise run as code. */
const script = (c: PanelColours) => `# Reads the comparison exported by GelJ Web, checks it and draws the dendrogram in dendrogram.pdf.
# Run it from the folder of these files: source("analysis.R"), or Rscript analysis.R
# It installs nothing: it draws with ggtree and ape if you have both, and with base R if not.

if (!file.exists("tree.nwk")) stop("Set the working directory to the folder with tree.nwk and the tables.")

# ---- Read the files ----

# Everything is read as text, so that a strain "007" is not changed to 7. Empty cells are NA.
read_table <- function(file) {
  read.csv(file, colClasses = "character", check.names = FALSE, na.strings = "", encoding = "UTF-8")
}

# The columns after the identifier, as a matrix with a row per lane.
as_matrix <- function(d, type) {
  m <- as.matrix(d[-1])
  m[which(m == "NA")] <- NA
  storage.mode(m) <- type
  rownames(m) <- d$id
  m
}

metadata <- read_table("metadata.csv")
distances <- as_matrix(read_table("distances.csv"), "double")
bands <- as_matrix(read_table("bands.csv"), "integer")
panel <- if (file.exists("panel.csv")) {
  as_matrix(read_table("panel.csv"), "character")
} else {
  matrix(character(0), nrow(metadata), 0, dimnames = list(metadata$id, NULL))
}

# A Newick reader for the simple names of tree.nwk, so that ape is not needed: a row per node, parents first.
read_nodes <- function(file) {
  text <- paste(readLines(file), collapse = "")
  parent <- 0
  label <- ""
  len <- 0
  add <- function(p) {
    parent <<- c(parent, p)
    label <<- c(label, "")
    len <<- c(len, 0)
    length(parent)
  }
  at <- 1
  for (token in regmatches(text, gregexpr("[(),;]|[^(),;]+", text))[[1]]) {
    if (token == "(") {
      at <- add(at)
    } else if (token == ",") {
      at <- add(parent[at])
    } else if (token == ")") {
      at <- parent[at]
    } else if (token != ";") {
      part <- strsplit(token, ":", fixed = TRUE)[[1]]
      label[at] <- part[1]
      if (length(part) > 1) len[at] <- as.numeric(part[2])
    }
  }
  nodes <- data.frame(parent, label, x = len, y = 0, tip = !(seq_along(parent) %in% parent), stringsAsFactors = FALSE)
  for (i in seq_along(parent)[-1]) nodes$x[i] <- nodes$x[parent[i]] + len[i]
  nodes$y[nodes$tip] <- rev(seq_len(sum(nodes$tip)))
  for (i in rev(which(!nodes$tip))) nodes$y[i] <- mean(range(nodes$y[parent == i]))
  nodes
}
nodes <- read_nodes("tree.nwk")
tips <- nodes[nodes$tip, ]

# ---- Check that every file has the same lanes ----

check_ids <- function(ids, file) {
  if (anyDuplicated(ids) || !setequal(ids, metadata$id)) stop(file, " and metadata.csv do not have the same lanes.")
}
check_ids(metadata$id, "metadata.csv")
check_ids(tips$label, "tree.nwk")
check_ids(rownames(distances), "distances.csv")
check_ids(colnames(distances), "distances.csv")
check_ids(rownames(bands), "bands.csv")
check_ids(rownames(panel), "panel.csv")

# The same order everywhere: that of the dendrogram, from top to bottom.
metadata <- metadata[match(tips$label, metadata$id), ]
distances <- distances[tips$label, tips$label, drop = FALSE]
bands <- bands[tips$label, , drop = FALSE]
panel <- panel[tips$label, , drop = FALSE]
message(nrow(metadata), " lanes, ", ncol(bands), " band classes and ", ncol(panel), " panel columns read.")

# ---- Draw the dendrogram: tree, panel and names ----

fills <- c(S = "${c.S}", I = "${c.I}", R = "${c.R}", "1" = "${c.present}", "0" = "${c.absent}")
inks <- c(S = "${contrastText(c.S)}", I = "${contrastText(c.I)}", R = "${contrastText(c.R)}")
meanings <- c(S = "S", I = "I", R = "R", "1" = "present", "0" = "absent")

# Sizes in inches: the tree is 4 wide, a panel column 0.25, a row 0.22 and a letter about 0.08.
lane_names <- metadata$name
headings <- colnames(panel)
n <- nrow(tips)
k <- ncol(panel)
depth <- max(nodes$x)
if (depth == 0) depth <- 1
inch <- depth / 4
column_x <- depth + inch * (0.1 + 0.25 * (seq_len(k) - 0.5))
names_x <- depth + inch * (0.2 + 0.25 * k)
width <- 4.3 + 0.25 * k + 0.08 * max(nchar(lane_names))
top <- n + 1 + 0.08 * max(0, nchar(headings)) / 0.22
height <- 0.22 * (top + 1) + 0.4

# The cells of the panel that have a value.
cells <- data.frame(
  x = rep(column_x, each = n),
  id = rep(rownames(panel), k),
  value = as.vector(panel),
  stringsAsFactors = FALSE
)
cells <- cells[!is.na(cells$value), ]
used <- names(fills)[names(fills) %in% cells$value]

draw_ggtree <- function() {
  suppressPackageStartupMessages({
    library(ggplot2)
    library(ggtree)
  })
  # ggtree sorts the branches unless told not to, and draws the first lane at the bottom: keep the order of GelJ Web.
  p <- ggtree(ape::read.tree("tree.nwk"), ladderize = FALSE)
  p$data$y <- n + 1 - p$data$y
  drawn <- as.data.frame(p$data)
  ends <- drawn[drawn$isTip, ]
  row_of <- function(id) ends$y[match(id, ends$label)]
  lanes <- data.frame(x = names_x, y = row_of(metadata$id), text = lane_names)
  support <- drawn[!drawn$isTip & !is.na(drawn$label) & drawn$label != "", ]
  p <- p + geom_text(data = lanes, aes(x = x, y = y, label = text), hjust = 0, size = 3, inherit.aes = FALSE)
  if (nrow(support)) {
    p <- p + geom_text(data = support, aes(x = x, y = y, label = label), hjust = 1.2, vjust = -0.4, size = 2.5, inherit.aes = FALSE)
  }
  if (nrow(cells)) {
    cells$y <- row_of(cells$id)
    p <- p +
      geom_tile(data = cells, aes(x = x, y = y, fill = value), width = 0.23 * inch, height = 0.9, inherit.aes = FALSE) +
      scale_fill_manual(values = fills, breaks = used, labels = unname(meanings[used]), name = NULL)
    sir <- cells[cells$value %in% names(inks), ]
    if (nrow(sir)) {
      p <- p + geom_text(data = sir, aes(x = x, y = y, label = value), colour = unname(inks[sir$value]), size = 2.5, inherit.aes = FALSE)
    }
  }
  if (k) {
    heads <- data.frame(x = column_x, y = n + 0.7, text = headings)
    p <- p + geom_text(data = heads, aes(x = x, y = y, label = text), angle = 90, hjust = 0, size = 3, inherit.aes = FALSE)
  }
  p + coord_cartesian(xlim = c(0, width * inch), ylim = c(0, top), expand = FALSE, clip = "off") + theme(legend.position = "bottom")
}

draw_base <- function() {
  par(mai = rep(0.2, 4), xpd = NA)
  plot.new()
  plot.window(c(0, width * inch), c(-1, top), xaxs = "i", yaxs = "i")
  child <- nodes[-1, ]
  up <- nodes[child$parent, ]
  segments(up$x, child$y, child$x, child$y)
  segments(up$x, up$y, up$x, child$y)
  support <- nodes[!nodes$tip & nodes$label != "", ]
  if (nrow(support)) text(support$x, support$y, support$label, adj = c(1.2, -0.4), cex = 0.6)
  text(names_x, tips$y, lane_names, adj = c(0, 0.5), cex = 0.7)
  if (k) text(column_x, n + 0.7, headings, adj = c(0, 0.5), srt = 90, cex = 0.7)
  if (nrow(cells)) {
    y <- tips$y[match(cells$id, tips$label)]
    rect(cells$x - 0.115 * inch, y - 0.45, cells$x + 0.115 * inch, y + 0.45, col = fills[cells$value], border = NA)
    sir <- cells$value %in% names(inks)
    if (any(sir)) text(cells$x[sir], y[sir], cells$value[sir], col = inks[cells$value[sir]], cex = 0.6)
    legend(0, 0.3, meanings[used], fill = fills[used], horiz = TRUE, bty = "n", cex = 0.7)
  }
}

# If names in other alphabets are not drawn well, use cairo_pdf instead of pdf.
save_plot <- function(draw) {
  pdf("dendrogram.pdf", width = width + 0.4, height = height)
  on.exit(dev.off())
  draw()
  invisible()
}
done <- FALSE
if (requireNamespace("ape", quietly = TRUE) && requireNamespace("ggtree", quietly = TRUE)) {
  done <- tryCatch({
    save_plot(function() print(draw_ggtree()))
    TRUE
  }, error = function(e) {
    message("ggtree could not draw the tree (", conditionMessage(e), "): drawing it with base R.")
    FALSE
  })
}
if (!done) save_plot(draw_base)
message("The dendrogram is in ", file.path(getwd(), "dendrogram.pdf"))

# To go on: as.dist(distances) for other methods (hclust, cmdscale, vegan::adonis2...), and ape::read.tree("tree.nwk").
`;

export function rFiles(input: {
  tree: ClusterNode;
  names: string[];
  experiments: string[];
  laboratories: string[];
  support?: Map<ClusterNode, number>;
  /** Cluster of each lane, when a cut-off is set. */
  clusters?: number[];
  /** The other columns of metadata.csv. */
  fields: { header: string; values: string[] }[];
  distances: number[][];
  bands: BandMatching;
  panel: { columns: PanelColumn[]; colours: PanelColours };
}): TextFile[] {
  const { tree, names, clusters, fields, distances, bands } = input;
  const { columns, colours } = input.panel;
  const ids = itolIds(names);
  const order = leafOrder(tree);
  const rows = (values: (i: number) => string[]) => order.map((i) => [cell(ids[i]), ...values(i)]);
  return [
    { name: 'README.txt', text: readme(columns.length > 0) },
    { name: 'analysis.R', text: script(colours) },
    { name: 'tree.nwk', text: `${toNewick(tree, ids, input.support)}\n` },
    {
      name: 'metadata.csv',
      text: table(
        uniqueHeaders(['id', 'name', 'experiment', 'laboratory', ...(clusters ? ['cluster'] : []), ...fields.map((f) => f.header)]),
        rows((i) => [
          ...[names[i], input.experiments[i], input.laboratories[i]].map(cell),
          ...(clusters ? [String(clusters[i])] : []),
          ...fields.map((f) => cell(f.values[i])),
        ]),
      ),
    },
    { name: 'distances.csv', text: table(['id', ...order.map((i) => ids[i])], rows((i) => order.map((j) => String(distances[i][j])))) },
    {
      name: 'bands.csv',
      text: table(uniqueHeaders(['id', ...bands.classes.map(formatMw)]), rows((i) => bands.matrix[i].map((v) => (v === UNKNOWN_BAND ? 'NA' : String(v))))),
    },
    ...(columns.length
      ? [{ name: 'panel.csv', text: table(uniqueHeaders(['id', ...columns.map((c) => c.header)]), rows((i) => columns.map((c) => panelCell(c.states[i])))) }]
      : []),
  ];
}
