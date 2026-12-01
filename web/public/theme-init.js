// Applies the colour theme chosen in GelJ Web (src/ui/theme.ts) before the page is painted, so that it never
// flashes in the wrong theme. Shared by the app and the static privacy/terms pages. No stored choice = follow
// the operating system.
(function () {
  try {
    var theme = localStorage.getItem('gelj.theme');
    if (theme === 'light' || theme === 'dark') document.documentElement.setAttribute('data-theme', theme);
  } catch (e) {
    // Storage unavailable: follow the operating system.
  }
})();
