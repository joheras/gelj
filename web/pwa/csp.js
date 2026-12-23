/** What the published page may load and contact. Google's addresses are only used by the optional Drive features. */
const POLICY = {
  'default-src': "'self'",
  'script-src': "'self' https://accounts.google.com/gsi/client https://apis.google.com",
  // React and the charts set inline styles.
  'style-src': "'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
  'img-src': "'self' data: blob: https://*.gstatic.com https://*.googleusercontent.com",
  'connect-src': "'self' https://*.googleapis.com https://accounts.google.com/gsi/ https://apis.google.com",
  'frame-src': 'https://accounts.google.com https://docs.google.com https://drive.google.com https://content.googleapis.com',
  'object-src': "'none'",
  'base-uri': "'self'",
  'form-action': "'none'",
};

const CHARSET = '<meta charset="UTF-8" />';

/**
 * Adds a Content Security Policy to index.html (GitHub Pages cannot send headers): a file imported into the app
 * could not make it load code from, or send data to, other sites. Build only: the dev server injects inline scripts.
 * @returns {import('vite').Plugin}
 */
export function csp() {
  return {
    name: 'gelj-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        if (!html.includes(CHARSET)) throw new Error('gelj-csp: <meta charset> not found in index.html');
        const policy = Object.entries(POLICY).map(([k, v]) => `${k} ${v}`).join('; ');
        // The encoding must stay first; everything else in the page comes after the policy.
        return html.replace(CHARSET, `${CHARSET}\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`);
      },
    },
  };
}
