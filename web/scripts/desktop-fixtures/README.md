# Desktop GelJ sample archives

`GenerateDesktopFixtures.java` writes `public/samples/gelj-desktop-experiment.zip` and
`public/samples/gelj-desktop-backup.zip`, used by `src/core/desktop.test.ts` and offered as samples on the
*Import from GelJ desktop* screen. It compiles against the ImageJ sources of the desktop GelJ (`src/ij`), so
lane images, ROIs and molecular weights are produced by the same code as in the desktop. Format notes:
[docs/desktop-import.md](../../docs/desktop-import.md).

From the repository root (Java 11 or later):

```bash
mkdir -p /tmp/gelj-fixtures && javac -nowarn -d /tmp/gelj-fixtures -sourcepath src -cp "dependencies/*" web/scripts/desktop-fixtures/GenerateDesktopFixtures.java && java -Djava.awt.headless=true -cp /tmp/gelj-fixtures GenerateDesktopFixtures . web/public/samples
```
