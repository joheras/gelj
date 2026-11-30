import ij.IJ;
import ij.ImagePlus;
import ij.gui.Roi;
import ij.io.FileSaver;
import ij.io.RoiEncoder;
import ij.measure.CurveFitter;
import ij.process.ImageProcessor;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.io.PrintWriter;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * Builds the sample archives of desktop GelJ used by GelJ Web's importer tests (web/public/samples/).
 *
 * It writes the files the desktop writes, with the same code: lane images with ImageJ's FileSaver, lane
 * ROIs with RoiEncoder, numbers with PrintWriter.println, molecular weights with ImageJ's CurveFitter
 * (as ComputeStandards.computemwlanes), and ZIP files with java.util.zip.ZipOutputStream (as
 * BackupQueries.writeZipFile and ExperimentQueries.writeZipFileExperiment). Only the Derby CSV files
 * (SYSCS_EXPORT_QUERY / SYSCS_EXPORT_TABLE) are written by hand, following Derby's export format.
 *
 * See README.md in this folder to run it.
 */
public class GenerateDesktopFixtures {

    static File work;

    static class MarkerDef {
        int id;
        String name;
        double[] mw;
        double[] info;
        double[] pos;
    }

    static class LaneDef {
        int id;
        String genus = "", species = "", strain, country = "", mlst = "", comments = "";
        boolean isMarker;
        double[] mw; // reference lanes: MW assigned to their bands
        int[] bands;
        String[][] added = {};
    }

    static class ExpDef {
        int id;
        String name, date, imageName, comments;
        int calibration;
        MarkerDef marker;
        boolean invert;
        List<LaneDef> lanes = new ArrayList<>();
    }

    static final int STUDY = 1;
    static final String USER = "agarcia";

    public static void main(String[] args) throws Exception {
        File repo = new File(args[0]);
        File out = new File(args[1]);
        work = Files.createTempDirectory("gelj-fixtures").toFile();

        MarkerDef lambda = readMarker(repo, 0, "Lambda_ladder_PFG_Marker");
        MarkerDef custom = new MarkerDef();
        custom.id = 5;
        custom.name = "MyLadder";
        custom.mw = new double[]{500, 400, 300, 200, 110, 50};
        custom.info = new double[]{40, 320, 2};
        custom.pos = new double[]{30, 70, 110, 170, 230, 290};

        ExpDef e2 = new ExpDef();
        e2.id = 2;
        e2.name = "Experiment-2";
        e2.date = "2015-03-10";
        e2.imageName = "gel2.jpg";
        e2.comments = "";
        e2.calibration = 9;
        e2.marker = lambda;
        e2.invert = false;
        double[] refMw2 = {679.0, 582.0, 485.0, 388.0, 291.0, 194.0, 97.0};
        e2.lanes.add(ref(1, "1", refMw2, lambda));
        e2.lanes.add(sample(2, "2", new int[]{60, 140, 200, 310, 400}));
        e2.lanes.add(sample(3, "3", new int[]{45, 140, 260, 310, 470}));
        e2.lanes.add(sample(4, "4", new int[]{60, 150, 200, 330, 400, 520}));

        ExpDef e3 = new ExpDef();
        e3.id = 3;
        e3.name = "Salmonella outbreak 2016";
        e3.date = "2016-06-21";
        e3.imageName = "outbreak.tif";
        e3.comments = "PFGE XbaI, run 1";
        e3.calibration = 2;
        e3.marker = custom;
        e3.invert = true;
        e3.lanes.add(ref(5, "1", custom.mw, custom));
        LaneDef l6 = sample(6, "SE-101", new int[]{50, 90, 150, 200, 260});
        l6.genus = "Salmonella";
        l6.species = "enterica";
        l6.country = "Spain";
        l6.mlst = "ST11";
        l6.comments = "Patient 1, stool";
        l6.added = new String[][]{{"Population", "Hospital A"}, {"Serovar", "Enteritidis"}};
        LaneDef l7 = sample(7, "SE-102", new int[]{50, 95, 150, 210});
        l7.genus = "Salmonella";
        l7.species = "enterica";
        l7.country = "Spain";
        l7.comments = "Said \"urgent\"";
        l7.added = new String[][]{{"Population", "Hospital B"}};
        LaneDef l8 = sample(8, "SE-103, repeat", new int[]{40, 90, 150, 200, 260, 300});
        l8.genus = "Salmonella";
        l8.species = "enterica";
        l8.country = "Portugal";
        e3.lanes.add(l6);
        e3.lanes.add(l7);
        e3.lanes.add(l8);
        e3.lanes.add(ref(9, "5", custom.mw, custom));

        writeMarkerFiles(repo, custom);
        writeExperimentFiles(e2);
        writeExperimentFiles(e3);

        // Experiment export (ExperimentQueries.exportexperiment), as made on Windows: CRLF line ends,
        // a Windows path in Marker.file and backslashes in the ZIP entry names.
        List<String[]> exp = new ArrayList<>();
        exp.add(experimentRow(e3));
        List<String[]> lanes = new ArrayList<>();
        List<String[]> adds = new ArrayList<>();
        int addId = 1;
        for (LaneDef l : e3.lanes) {
            lanes.add(concat(laneRow(l, e3), experimentRow(e3)));
            for (String[] a : l.added) {
                adds.add(concat(new String[]{"" + addId++, q(a[0]), q(a[1]), "" + l.id}, laneRow(l, e3), experimentRow(e3)));
            }
        }
        List<String[]> marker = new ArrayList<>();
        marker.add(concat(new String[]{"" + custom.id, q(custom.name), q("C:\\Users\\ana\\GelJ\\standardfiles\\" + custom.name + ".marker")}, experimentRow(e3)));
        List<String[]> user = new ArrayList<>();
        user.add(concat(userRow(), labRow(), experimentRow(e3)));
        writeCsv(new File(work, "experiment.exp"), exp, "\r\n");
        writeCsv(new File(work, "experiment.lanes"), lanes, "\r\n");
        writeCsv(new File(work, "experiment.marker"), marker, "\r\n");
        writeCsv(new File(work, "experiment.user"), user, "\r\n");
        writeCsv(new File(work, "experiment.adds"), adds, "\r\n");

        List<String> entries = new ArrayList<>();
        for (String f : new String[]{"experiment.exp", "experiment.lanes", "experiment.marker", "experiment.user", "experiment.adds"}) {
            entries.add(f);
        }
        entries.add("standardfiles/" + custom.name + ".marker");
        entries.add("standardfiles/info/" + custom.name + ".info");
        entries.add("standardfiles/info/" + custom.name + ".pos");
        // The desktop adds every experiment folder of the user in that study, not only the exported one.
        entries.addAll(listFiles("GelJDBImages/" + STUDY + "/" + USER + "/experiments"));
        zip(new File(out, "gelj-desktop-experiment.zip"), entries, true);

        // Full backup (BackupQueries.createbackup): the Derby database, the images and the markers, plus
        // the CSV copy of the tables written by exporttablesascsv().
        File db = new File(work, "geljdb");
        new File(db, "seg0").mkdirs();
        new File(db, "log").mkdirs();
        Files.write(new File(db, "service.properties").toPath(), "derby.serviceProtocol=org.apache.derby.database.Database\n".getBytes(StandardCharsets.UTF_8));
        byte[] junk = new byte[2048];
        new Random(1).nextBytes(junk);
        Files.write(new File(db, "seg0/c10.dat").toPath(), junk);
        Files.write(new File(db, "log/log1.dat").toPath(), junk);
        File comp = new File(work, "GelJDBImages/" + STUDY + "/" + USER + "/comparisons/1");
        comp.mkdirs();
        Files.write(new File(comp, "simmatrix.xls").toPath(), "\t2\t3\t4\n".getBytes(StandardCharsets.UTF_8));
        for (File f : new File(repo, "standardfiles").listFiles()) {
            if (f.isFile() && f.getName().startsWith("Lambda")) {
                Files.copy(f.toPath(), new File(work, "standardfiles/" + f.getName()).toPath());
                Files.copy(new File(repo, "standardfiles/info/" + base(f) + ".info").toPath(), new File(work, "standardfiles/info/" + base(f) + ".info").toPath());
                Files.copy(new File(repo, "standardfiles/info/" + base(f) + ".pos").toPath(), new File(work, "standardfiles/info/" + base(f) + ".pos").toPath());
            }
        }
        File csv = new File(work, "geljdb-csv");
        csv.mkdir();
        List<String[]> t = new ArrayList<>();
        t.add(labRow());
        writeCsv(new File(csv, "LAB.csv"), t, "\n");
        t = new ArrayList<>();
        t.add(userRow());
        writeCsv(new File(csv, "USER0.csv"), t, "\n");
        t = new ArrayList<>();
        t.add(new String[]{"" + STUDY, q("Outbreak study"), "2015-01-12", q("/home/ana/GelJ"), q("Hospital surveillance"), "1"});
        writeCsv(new File(csv, "STUDY.csv"), t, "\n");
        t = new ArrayList<>();
        t.add(new String[]{"0", q("Lambda_ladder_PFG_Marker"), q("/home/ana/GelJ/standardfiles/Lambda_ladder_PFG_Marker.marker")});
        t.add(new String[]{"1", q("Midrange_PFG_Marker_I"), q("/home/ana/GelJ/standardfiles/Midrange_PFG_Marker_I.marker")});
        t.add(new String[]{"2", q("Low_Range_PFG_Marker"), q("/home/ana/GelJ/standardfiles/Low_Range_PFG_Marker.marker")});
        t.add(new String[]{"5", q("MyLadder"), q("/home/ana/GelJ/standardfiles/MyLadder.marker")});
        writeCsv(new File(csv, "MARKER.csv"), t, "\n");
        t = new ArrayList<>();
        t.add(experimentRow(e2));
        t.add(experimentRow(e3));
        writeCsv(new File(csv, "EXPERIMENT.csv"), t, "\n");
        t = new ArrayList<>();
        List<String[]> ta = new ArrayList<>();
        addId = 1;
        for (ExpDef e : new ExpDef[]{e2, e3}) {
            for (LaneDef l : e.lanes) {
                t.add(laneRow(l, e));
                for (String[] a : l.added) {
                    ta.add(new String[]{"" + addId++, q(a[0]), q(a[1]), "" + l.id});
                }
            }
        }
        writeCsv(new File(csv, "LANE.csv"), t, "\n");
        writeCsv(new File(csv, "LANEADDEDINFO.csv"), ta, "\n");
        t = new ArrayList<>();
        t.add(new String[]{"1", q("Comparison-1"), "2016-07-01", q("Dice"), q("UPGMA"), "1.5", q("All isolates"), "" + STUDY});
        writeCsv(new File(csv, "COMPARISON.csv"), t, "\n");
        t = new ArrayList<>();
        for (int lane : new int[]{2, 3, 4, 6, 7, 8}) {
            t.add(new String[]{"1", "" + lane});
        }
        writeCsv(new File(csv, "COMPARISONLANE.csv"), t, "\n");
        t = new ArrayList<>();
        t.add(new String[]{"7", q("Experiment-7"), "3", q("/home/ana/GelJ/GelJDBImages/1/agarcia/unfinished/7.zip"), "" + STUDY});
        writeCsv(new File(csv, "UNFINISHEDEXPERIMENT.csv"), t, "\n");
        File unfinished = new File(work, "GelJDBImages/" + STUDY + "/" + USER + "/unfinished");
        unfinished.mkdirs();
        Files.write(new File(unfinished, "7.zip").toPath(), junk);

        entries = new ArrayList<>();
        entries.addAll(listFiles("geljdb"));
        entries.addAll(listFiles("GelJDBImages"));
        entries.addAll(listFiles("standardfiles"));
        entries.addAll(listFiles("geljdb-csv"));
        zip(new File(out, "gelj-desktop-backup.zip"), entries, false);
        System.out.println("Fixtures written to " + out);
    }

    static String base(File f) {
        return f.getName().replaceFirst("\\.marker$", "");
    }

    static MarkerDef readMarker(File repo, int id, String name) throws IOException {
        MarkerDef m = new MarkerDef();
        m.id = id;
        m.name = name;
        m.mw = readDoubles(new File(repo, "standardfiles/" + name + ".marker"));
        m.info = readDoubles(new File(repo, "standardfiles/info/" + name + ".info"));
        m.pos = readDoubles(new File(repo, "standardfiles/info/" + name + ".pos"));
        return m;
    }

    static double[] readDoubles(File f) throws IOException {
        List<String> ls = Files.readAllLines(f.toPath());
        List<Double> v = new ArrayList<>();
        for (String s : ls) {
            if (!s.trim().isEmpty()) {
                v.add(Double.parseDouble(s.trim()));
            }
        }
        double[] r = new double[v.size()];
        for (int i = 0; i < r.length; i++) {
            r[i] = v.get(i);
        }
        return r;
    }

    static LaneDef ref(int id, String strain, double[] mw, MarkerDef m) {
        LaneDef l = new LaneDef();
        l.id = id;
        l.strain = strain;
        l.isMarker = true;
        l.mw = mw;
        l.bands = new int[mw.length];
        for (int i = 0; i < mw.length; i++) {
            for (int j = 0; j < m.mw.length; j++) {
                if (m.mw[j] == mw[i]) {
                    l.bands[i] = (int) m.pos[j] + (id % 2);
                }
            }
        }
        return l;
    }

    static LaneDef sample(int id, String strain, int[] bands) {
        LaneDef l = new LaneDef();
        l.id = id;
        l.strain = strain;
        l.bands = bands;
        return l;
    }

    static void writeMarkerFiles(File repo, MarkerDef m) throws IOException {
        new File(work, "standardfiles/info").mkdirs();
        println(new File(work, "standardfiles/" + m.name + ".marker"), m.mw);
        // .info and .pos written by the marker editor hold integers.
        println(new File(work, "standardfiles/info/" + m.name + ".info"), toInts(m.info));
        println(new File(work, "standardfiles/info/" + m.name + ".pos"), toInts(m.pos));
    }

    static int[] toInts(double[] v) {
        int[] r = new int[v.length];
        for (int i = 0; i < v.length; i++) {
            r[i] = (int) v[i];
        }
        return r;
    }

    static void println(File f, double[] v) throws IOException {
        try (PrintWriter w = new PrintWriter(f, "UTF-8")) {
            for (double d : v) {
                w.println(d);
            }
        }
    }

    static void println(File f, int[] v) throws IOException {
        try (PrintWriter w = new PrintWriter(f, "UTF-8")) {
            for (int d : v) {
                w.println(d);
            }
        }
    }

    /** Lane folder files, as Menu.updatelanesdb and ComputeStandards (Assistant4 flow). */
    static void writeExperimentFiles(ExpDef e) throws IOException {
        int w = (int) e.marker.info[0];
        int h = (int) e.marker.info[1];
        String dir = "GelJDBImages/" + STUDY + "/" + USER + "/experiments/" + e.id + "/";
        new File(work, dir + "lanes").mkdirs();
        CurveFitter model = new CurveFitter(e.marker.pos, e.marker.mw);
        model.doFit((int) e.marker.info[2]);
        Random rnd = new Random(e.id);
        ImagePlus composite = IJ.createImage("Normalised", "rgb-black", w * e.lanes.size(), h, 1);
        for (int j = 0; j < e.lanes.size(); j++) {
            LaneDef l = e.lanes.get(j);
            String ld = dir + "lanes/" + l.id + "/";
            new File(work, ld).mkdirs();
            ImagePlus imp = IJ.createImage("" + l.id, "8-bit black", w, h, 1);
            ImageProcessor ip = imp.getProcessor();
            double[] curve = new double[h];
            for (int y = 0; y < h; y++) {
                double s = 0;
                for (int x = 0; x < w; x++) {
                    double v = 18 + rnd.nextGaussian() * 3;
                    double edge = Math.min(x, w - 1 - x) < 3 ? 0.4 : 1;
                    for (int b : l.bands) {
                        v += edge * 190 * Math.exp(-((y - b) * (y - b)) / (2 * 2.2 * 2.2));
                    }
                    int p = (int) Math.max(0, Math.min(255, Math.round(v)));
                    if (e.invert) {
                        p = 255 - p;
                    }
                    ip.putPixel(x, y, p);
                    s += p;
                }
                curve[y] = s / w;
            }
            new FileSaver(imp).saveAsTiff(new File(work, ld + l.id + ".tiff").getPath());
            composite.getProcessor().insert(ip.convertToRGB(), j * w, 0);
            double[] mws;
            if (l.isMarker) {
                mws = l.mw;
            } else {
                mws = new double[l.bands.length];
                for (int i = 0; i < mws.length; i++) {
                    mws[i] = model.f(model.getParams(), l.bands[i]);
                }
            }
            println(new File(work, ld + l.id + ".mw"), mws);
            println(new File(work, ld + l.id + ".bands"), l.bands);
            println(new File(work, ld + l.id + ".bands2"), l.bands);
            println(new File(work, ld + l.id + ".curve"), curve);
            RoiEncoder.save(new Roi(j * w, 0, w, h), new File(work, ld + l.id + ".roi").getPath());
        }
        composite.setTitle(e.imageName);
        // IJ.save(imp, path) picks the format from the extension; FileSaver does the same without the GUI.
        String path = new File(work, dir + e.imageName).getPath();
        if (e.imageName.endsWith(".jpg")) {
            new FileSaver(composite).saveAsJpeg(path);
        } else {
            new FileSaver(composite).saveAsTiff(path);
        }
    }

    static String q(String s) {
        return "\"" + s.replace("\"", "\"\"") + "\"";
    }

    static String[] experimentRow(ExpDef e) {
        return new String[]{"" + e.id, q(e.name), e.date, q(e.imageName), "" + e.calibration, q(e.comments), "" + STUDY, "" + e.marker.id, "1"};
    }

    static String[] laneRow(LaneDef l, ExpDef e) {
        return new String[]{"" + l.id, q(l.genus), q(l.species), q(l.strain), q(l.country), q(l.mlst), "" + l.isMarker, q(l.comments), "" + e.id};
    }

    static String[] userRow() {
        return new String[]{"1", q(USER), q("Ana"), q("García"), "1"};
    }

    static String[] labRow() {
        return new String[]{"1", q("Microbiology Lab, Univ. of La Rioja"), q("Logroño"), q("Spain")};
    }

    static String[] concat(String[]... parts) {
        List<String> r = new ArrayList<>();
        for (String[] p : parts) {
            for (String s : p) {
                r.add(s);
            }
        }
        return r.toArray(new String[0]);
    }

    static void writeCsv(File f, List<String[]> rows, String eol) throws IOException {
        try (Writer w = new OutputStreamWriter(new FileOutputStream(f), StandardCharsets.UTF_8)) {
            for (String[] r : rows) {
                w.write(String.join(",", r));
                w.write(eol);
            }
        }
    }

    static List<String> listFiles(String rel) {
        List<String> r = new ArrayList<>();
        File f = new File(work, rel);
        if (f.isDirectory()) {
            String[] names = f.list();
            java.util.Arrays.sort(names);
            for (String n : names) {
                r.addAll(listFiles(rel + "/" + n));
            }
        } else if (f.isFile()) {
            r.add(rel);
        }
        return r;
    }

    static void zip(File out, List<String> entries, boolean windowsNames) throws IOException {
        try (ZipOutputStream zos = new ZipOutputStream(new FileOutputStream(out))) {
            for (String e : entries) {
                zos.putNextEntry(new ZipEntry(windowsNames ? e.replace('/', '\\') : e));
                zos.write(Files.readAllBytes(new File(work, e).toPath()));
                zos.closeEntry();
            }
        }
    }
}
