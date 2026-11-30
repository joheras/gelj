# Usage map: where is GelJ Web used?

Study for the TODO item *"Estudiar cómo incorporar un mapa de uso de la aplicación web para ver
estadísticas de en qué países se está utilizando"* (find out how to add a usage map that shows the
countries where the web app is used).

This is a study only: **no tracking code has been added to the app.** The recommendation below is
something to decide on, and its privacy-policy text must be agreed with whoever is responsible for
data protection at the owner's institution (its DPO) before anything ships.

Sources were checked in November 2026. Prices and free tiers change often, so check the vendor's
page before signing up.

## Contents

- [Summary](#summary)
- [Constraints of GelJ Web](#constraints-of-gelj-web)
- [Legal background (GDPR and ePrivacy)](#legal-background-gdpr-and-eprivacy)
- [Options](#options)
- [Comparison table](#comparison-table)
- [Recommendation](#recommendation)
- [Integration steps (GoatCounter)](#integration-steps-goatcounter)
- [Publishing the map](#publishing-the-map)
- [Text for the privacy policy](#text-for-the-privacy-policy)
- [Alternative: opt-in or self-hosted](#alternative-opt-in-or-self-hosted)
- [Sources](#sources)

## Summary

- **Recommended:** hosted **[GoatCounter](https://www.goatcounter.com/)**. It is open source, free
  for reasonable non-commercial use, hosted in the EU (Hetzner, Finland and Germany), sets no cookies
  and stores nothing in the browser, and never stores IP addresses. Configure it to count **one
  anonymous pageview per app launch**. Do not count individual views, file names, experiment data,
  referrers or screen sizes, and keep only the country. Load it only on the production host. Turn it
  off when the browser sends Do Not Track or Global Privacy Control, and offer an opt-out switch in
  the Help page.
- **The map:** GoatCounter's dashboard lists countries but does not draw a map. Make the dashboard
  public (a one-click setting), then have a scheduled step in the existing GitHub Pages workflow
  fetch the per-country totals from the GoatCounter API. That step writes an aggregated
  `usage/countries.json` and renders `usage/map.svg`, which the README and the Help page show.
  Countries with very few visitors are grouped into "other" so that no single lab can be singled
  out.
- **Alternative:** the same set-up as **opt-in** ("Help count GelJ Web users: send my country
  once per launch"). Use it if the institution's DPO considers that the audience-measurement
  exemption does not apply. For full control, self-host GoatCounter or Umami on a university
  server. Free cloud services with US-based processing (Cloudflare Web Analytics) or cookies
  (Google Analytics 4) are not recommended.
- **Not recommended:** Google Analytics 4 (cookies, consent banner, transfers to Google, out of
  character with the app's promise); using the Google Drive sign-in (wrong purpose, counts only
  Drive users); GitHub's repository traffic (no countries, does not see the site at all).

## Constraints of GelJ Web

| Constraint | Consequence for usage counting |
|---|---|
| Static site on GitHub Pages, no server of our own | GitHub gives no access logs or visitor statistics for Pages sites. Any count has to come from the browser (a script or a request) sent to a third-party service or a serverless endpoint. |
| The Help page promises "everything runs in your browser… never uploaded" | Only a minimal count is acceptable, with nothing about the user's images, experiments or file names. The promise must be updated to mention it. |
| Hash routes (`#/compare`, `#/library`…) | Analytics scripts count `location.pathname`, which is always `/gelj/`. That suits us: we count launches, not screens. |
| PWA with a service worker (`web/pwa/sw.js`) | After the first visit the app starts from the cache, and GitHub Pages never sees the request. The service worker only handles requests inside its own scope (`if (... !request.url.startsWith(self.registration.scope)) return;`), so a request to an analytics domain goes straight to the network: it is neither cached nor blocked. Offline launches are not counted, because the request fails silently. Usage is therefore slightly **under-counted**, which is acceptable. A script loaded from a CDN would not be available offline. Bundle it under `public/` so it is precached, and it then simply finds no network. |
| Users include research and clinical labs, some in the EU | GDPR and the ePrivacy rules apply (next section). Many labs browse through institutional proxies or NAT: several people may share one IP address and be counted as one visitor, and the country is the proxy's. |
| Several sessions are adding Google Drive sync and a privacy policy page | The privacy policy has a section reserved for analytics (text [below](#text-for-the-privacy-policy)). The Drive sign-in should not be reused for counting ([why](#5-google-drive-sign-in)). |

## Legal background (GDPR and ePrivacy)

This is not legal advice. Have the institution's DPO confirm it.

- **ePrivacy, Art. 5(3)** requires consent before storing or reading information on the user's
  device, unless it is strictly necessary for the service the user asked for. The EDPB's
  [Guidelines 2/2023 (v2.0, October 2024)](https://edpb.europa.eu/system/files/2024-10/edpb_guidelines_202302_technical_scope_art_53_eprivacydirective_v2_en_0.pdf)
  read it broadly: tracking pixels, URL tracking and scripts that make the browser send
  information can fall under it **even without cookies**. "Cookieless" therefore does not mean
  "no consent question". It does remove the stored identifier, which is what makes the
  exemptions below plausible.
- **The audience-measurement exemption.** Several regulators accept that strictly limited
  first-party audience measurement needs no consent. The conditions are a single purpose
  (aggregated statistics), no cross-site tracking, no reuse of the data, the user is informed and
  can object, and the data stays with the publisher or its processor. Examples are the French
  [CNIL's exemption](https://ppc.land/french-data-regulator-updates-cookie-exemption-rules-for-websites/) and the Spanish AEPD's
  [guide on audience-measurement cookies (January 2024)](https://www.iubenda.com/es/blog/understanding-the-spanish-dpa-guide-on-audience-measurement-cookies/),
  which lists aggregated per-page audience measurement among the exempt uses and requires that data
  is not passed on to third parties for other purposes.
  - The recommended set-up is designed to fit these conditions: one aggregated count, country only,
    an EU-hosted processor, no identifier stored on the device, an opt-out, and DNT/GPC respected.
  - Google Analytics 4 does not fit them.
- **Pending reform.** The EU "Digital Omnibus" negotiations (2026) would write consent-free purposes
  into the law, including first-party audience counting. As of the last sources found (September
  2026) this was not adopted, so do not rely on it yet.
- **GDPR.** The IP address is personal data even if it is only processed in memory to look up the
  country. The legal basis would be legitimate interest: knowing where a free research tool is used,
  in order to report its impact and prioritise support. The tool must be a processor with EU data
  location. Use data minimisation (country only) and say all of this in the privacy policy.

## Options

### 1. GitHub repository traffic insights

- **What it gives:** *Insights → Traffic* (and the REST endpoints `traffic/views`,
  `traffic/clones` and `traffic/popular/referrers`) show views and clones of the **repository pages
  on github.com** for the last **14 days**, with the top referrers and paths. It needs push access.
- **Countries:** none, either in the UI or in the API.
- **Verdict:** it does not see visits to `joheras.github.io/gelj/` at all. Useful only as a
  complement (interest in the code), for example by archiving the 14-day figures weekly with an
  Action. **It cannot produce a usage map.**

### 2. Privacy-friendly analytics services

All of these work on a static site with one `<script>` tag and resolve the country from the IP
address at the server, which then discards the IP.

- **[GoatCounter](https://www.goatcounter.com/)** (open source, EUPL)
  - Hosted service: free for "reasonable public usage", funded by donations. Run by an individual
    in Ireland, with data at Hetzner in Finland and Germany.
  - Privacy: no cookies or localStorage. IP address and User-Agent are only hashed in memory to
    tell visits apart (8 hours) and are never written to disk. Data is kept as daily or hourly
    aggregates, and each dimension (referrers, browsers, systems, sizes, locations…) can be switched
    off.
  - Country: from MaxMind GeoLite2-Country. Regions need the City database and self-hosting.
  - Dashboard: can be made private, secret-link or **public**. Locations are shown as a bar list,
    not a map. There is a JSON API (`/api/v0/stats/locations`).
  - Do Not Track: ignored by default, but trivially handled in our loader. Localhost is skipped by
    default.
  - Opt-out: `#toggle-goatcounter` (stored as `localStorage.skipgc`).
  - Self-hosting: a single Go binary with SQLite or PostgreSQL.
- **[Plausible](https://plausible.io/)**
  - Hosted service: EU company and EU hosting, no cookies, country from DB-IP. Paid only, from
    about €9/month (Starter, 10k pageviews). **Public or shared dashboards need Growth, about
    $14/month.** Has a world-map view.
  - Community Edition: free (AGPL) but needs a server running ClickHouse and PostgreSQL (≈2 GB
    RAM).
- **[Umami](https://umami.is/)**
  - Cloud: **free Hobby plan (100k events/month, 1 site, 6 months retention)**. Paid Pro from
    $20/month.
  - Privacy: no cookies. Has a world map and public share links.
  - Self-hosting: MIT licence, Node and PostgreSQL. A good self-hosting candidate.
  - Data location of Umami Cloud: check at sign-up.
- **[Simple Analytics](https://www.simpleanalytics.com/)** (Netherlands): no cookies, public
  dashboards. A free plan exists but keeps only 30 days of history, which is too short to build a
  cumulative map. Paid plans start at about $15–20/month.
- **[Pirsch](https://pirsch.io/)** (Germany, about €6/month, no free plan) and
  **[Fathom](https://usefathom.com/)** (Canada, EU isolation, about $15/month, no free plan):
  cookieless and fine technically, but paid. They add nothing over the options above for a single
  country map.
- **[Cloudflare Web Analytics](https://www.cloudflare.com/web-analytics/)**
  - Cost: **free with no traffic limit**, and the site does not need to be on Cloudflare.
  - Privacy: claims no client-side state (a third-party review disputes this). It is a US company
    with global processing, has no DNT handling or opt-out, and history is limited.
  - Dashboard: country breakdown, but it cannot be made public and has no API to the per-country
    totals on the free standalone product.
  - Verdict: acceptable technically, weaker on data location and publication.

### 3. Google Analytics 4

- **Collected:** a pseudonymous client ID in the first-party `_ga` cookie (two years), plus
  events, device, location and so on. Google says GA4 does not log IP addresses. Data goes to
  Google LLC, which relies on the EU-US Data Privacy Framework (still being challenged).
- **Consent:** the cookie means a **consent banner is mandatory in the EU** (Consent Mode v2), and
  without consent most EU visits are not counted.
- **Cost:** free. **Map:** built-in.
- **Why it is not suitable:**
  - It contradicts the "nothing leaves your browser" promise and the app's open-source,
    no-third-party character.
  - It would add a banner to a tool used in clinical labs.
  - It loads a large third-party script.
  - Several EU regulators (Austria, France, Italy, 2022) found earlier GA set-ups unlawful.

### 4. Minimal opt-in "count this installation" ping

- **How it works:** a serverless endpoint, for example a Cloudflare Worker with its free daily
  quota, reads the country that the platform already resolves (`request.cf.country`) and
  increments a per-country, per-day counter in KV or D1. **It never stores the IP address.** The
  app sends `POST {v: appVersion}` at most once a day, **only after the user opts in**. The
  "once a day" is remembered locally as a date in localStorage, which is not sent.
- **Pros:**
  - Full control and minimal data.
  - With opt-in there is no doubt about consent.
  - The endpoint can serve the aggregated JSON for the map directly.
- **Cons:**
  - Code and an account to maintain.
  - Abuse protection is needed (rate limiting).
  - Opt-in typically gets a small, biased fraction of users, so the map shows *who agreed*, not
    *who uses it*.
  - An "installation" cannot be counted without a stored identifier, which we want to avoid.
- **Verdict:** a reasonable fallback if no analytics vendor is acceptable. Otherwise more work for
  a worse map.

### 5. Google Drive sign-in

The Drive session adds a Google sign-in for sync and sharing. Google's profile data does not include
a country. Inferring one would mean sending user identity, or locale and IP address, to a
logging endpoint. That would only count the minority who connect Drive, and it would mix a
login used for storing the user's files with statistics, against the GDPR's purpose limitation.
**Not recommended.**

### 6. Effect of the PWA and offline mode (all options)

- Every option counts **launches with a network connection**. Offline launches are lost, and
  nothing should queue them (queuing would mean storing data on the device).
- Installed launches can be told apart from browser tabs without an identifier: count the path
  `/app-installed` when `matchMedia('(display-mode: standalone)')` matches, and `/app` otherwise.
  This gives the share of installed use with no extra data.
- Bundle the counting script in `web/public/` instead of loading it from a CDN. It is then
  precached by the service worker (any file in `public/` is), works with a future
  Content-Security-Policy, and no third-party code is executed.
- GitHub Pages request counts (if they existed) would miss cached launches entirely. This is
  another reason that only a browser-side count works.

## Comparison table

| Option | Collected | Consent/banner (EU) | Cost | Effort | Country data | Map display | Effect on promise / offline |
|---|---|---|---|---|---|---|---|
| GitHub traffic | Repo views/clones (14 d) | No (GitHub's own) | Free | None | **None** | None | None; does not see the app |
| **GoatCounter (hosted)** | 1 count per launch; country (IP used in memory only) | No banner; inform and offer opt-out (audience-measurement exemption, DPO to confirm) | Free (donation welcome) | Low (≈60 lines + 1 Action step) | Good at country level; proxies/VPNs mislocate | Public dashboard (list) + our generated SVG map via API | Small; script bundled and precached; offline launches not counted |
| GoatCounter / Umami self-hosted | Same | Same, and no external processor | Server time | Medium (server, updates, backups) | Same | Same / Umami has a map | Same |
| Plausible (hosted) | Pageviews, referrer, device, country | As GoatCounter | ≈ $14/month for public dashboards | Low | Good (DB-IP) | Built-in world map; public link | Small |
| Umami Cloud (Hobby) | Pageviews, referrer, device, country | As GoatCounter | Free up to 100k events/month | Low | Good | Built-in world map; share link | Small |
| Simple Analytics / Pirsch / Fathom | Pageviews, referrer, device, country | As GoatCounter | Paid (Simple Analytics' free plan keeps 30 days) | Low | Good | Provider dashboard | Small |
| Cloudflare Web Analytics | Pageviews, referrer, device, country | Probably no banner; no opt-out or DNT; US processor | Free, unlimited | Low | Good | Private dashboard only, no public link | Small, but less control |
| Google Analytics 4 | Cookie ID + events, device, location | **Banner required** | Free | Medium (consent mode, banner) | Good, but EU visits missing without consent | Built-in | **Large**: cookies, Google transfer, banner |
| Opt-in ping (Worker) | Country + day + app version | Opt-in: consent by design | Free tier | Medium–high (endpoint, abuse) | Good, but few, biased users | Our own map from the endpoint's JSON | Small |
| Drive sign-in | Identity/locale of Drive users | Separate purpose, so consent | Free | Medium | Poor (no country in profile) | Ours | Mixes storage login with statistics |

## Recommendation

**Hosted GoatCounter, counting one anonymous launch, on by default with a clear opt-out, DNT/GPC
respected, and a generated public map.**

Why GoatCounter:

- It is the only option that is free, open source, cookieless, EU-hosted and has a public dashboard
  and an API.
- Its data model (separate daily aggregates, no IP storage) matches the app's privacy promise.
- Only the country dimension needs to stay on.

**Before switching it on, confirm with the DPO** that "on with opt-out" is acceptable for the
institution. If it is not, use the [opt-in variant](#alternative-opt-in-or-self-hosted), which
only changes one line in the loader. Also check that the institution accepts GoatCounter's terms
as the processor arrangement. If a signed data processing agreement is required, self-host
GoatCounter or Umami at the university instead. The app-side code is identical.

## Integration steps (GoatCounter)

These are the steps for when the owner decides to go ahead. None of this is in the app yet.

### 1. Create and configure the site

1. Sign up at <https://www.goatcounter.com/> with the code `gelj`, which gives
   `https://gelj.goatcounter.com`.
2. Go to **Settings → Data collection** and keep **only *Locations*** (and *Sessions*, which are
   needed for unique visitors).
   - Untick *Referrers*, *User-Agent / Browsers / Systems*, *Screen size* and *Language*.
   - Leave *Regions* off: country only.
   - Leave *Individual pageviews* off (the default).
3. Go to **Settings → Dashboard viewable by** and choose **Anyone**. The dashboard then shows only
   totals and countries, because nothing else is collected.
4. Go to **Settings → Ignore IPs** if you want the owner's own lab excluded.
5. Create an API key with **read statistics** permission only (*user menu → API*). Store it as
   the repository secret `GOATCOUNTER_TOKEN`. Store the count URL
   `https://gelj.goatcounter.com/count` as the repository **variable** `GOATCOUNTER_URL`.

### 2. Bundle the script

Download a versioned copy of `count.js` (see GoatCounter's *countjs-versions* help page, which
includes SRI hashes) into `web/public/vendor/goatcounter-count.js`.

- It is about 3 KB, open source, and is precached by the service worker.
- GoatCounter guarantees that the `/count` endpoint stays compatible with older copies.

### 3. Add the loader

Create `web/src/analytics.ts`:

```ts
// Anonymous usage counting (see docs/usage-map.md). Sends one pageview per app launch to
// GoatCounter: no cookies, nothing about the user's data, country resolved and IP discarded
// by GoatCounter. Off in development, on forks, with Do Not Track / Global Privacy Control,
// and when the user opts out.
const ENDPOINT = import.meta.env.VITE_GOATCOUNTER_URL as string | undefined; // set only in the Pages build
const PRODUCTION_HOST = 'joheras.github.io';
const OPT_OUT_KEY = 'gelj-analytics-opt-out';
const OPT_IN = false; // true = count only after the user ticks the box (opt-in variant)

type GoatCounter = { no_onload?: boolean; no_events?: boolean; count?: (v: { path: string; title?: string }) => void };

export function browserBlocksTracking(): boolean {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  return nav.globalPrivacyControl === true || nav.doNotTrack === '1';
}

export function analyticsChoice(): 'on' | 'off' | null {
  try {
    const v = localStorage.getItem(OPT_OUT_KEY);
    return v === '1' ? 'off' : v === '0' ? 'on' : null;
  } catch {
    return null;
  }
}

export function setAnalyticsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(OPT_OUT_KEY, enabled ? '0' : '1');
    // Also honoured by count.js itself.
    if (enabled) localStorage.removeItem('skipgc');
    else localStorage.setItem('skipgc', 't');
  } catch {
    /* storage blocked: the choice cannot be remembered */
  }
}

export function analyticsActive(): boolean {
  if (!import.meta.env.PROD || !ENDPOINT || location.hostname !== PRODUCTION_HOST) return false;
  if (browserBlocksTracking()) return false;
  const choice = analyticsChoice();
  return OPT_IN ? choice === 'on' : choice !== 'off';
}

export function initAnalytics(): void {
  if (!analyticsActive() || !navigator.onLine) return;
  const w = window as Window & { goatcounter?: GoatCounter };
  w.goatcounter = { no_onload: true, no_events: true };
  const script = document.createElement('script');
  script.async = true;
  script.src = `${import.meta.env.BASE_URL}vendor/goatcounter-count.js`;
  script.dataset.goatcounter = ENDPOINT;
  script.onload = () => {
    const installed = matchMedia('(display-mode: standalone)').matches;
    // A fixed path: we count launches, never screens, experiments or file names.
    w.goatcounter?.count?.({ path: installed ? '/app-installed' : '/app', title: 'GelJ Web' });
  };
  document.head.appendChild(script);
}
```

Then:

- In `web/src/main.tsx`, call `initAnalytics()` after `initPwa()`.
- In `.github/workflows/deploy-web.yml`, give the build step the variable:

  ```yaml
  - run: npm run build
    env:
      VITE_GOATCOUNTER_URL: ${{ vars.GOATCOUNTER_URL }}
  ```

### 4. How it stays off in development and on forks

Four independent guards keep it off:

- `import.meta.env.PROD` is false under `npm run dev` and in vitest.
- `VITE_GOATCOUNTER_URL` is empty in local builds and on forks, which lack the repository
  variable.
- The hostname check only allows `joheras.github.io`.
- `count.js` itself ignores `localhost` and private networks unless `allow_local` is set.

### 5. Respecting Do Not Track and Global Privacy Control

- `browserBlocksTracking()` checks `navigator.globalPrivacyControl === true` and
  `navigator.doNotTrack === '1'`.
- When either is set, the script is not even loaded. GoatCounter ignores DNT on its own, so this
  check is ours to do.

### 6. Letting users opt out

- Add a checkbox to the Help page's *Privacy* card, next to the "everything runs in your browser"
  sentence: **"Count my visits anonymously (country only)"**, bound to `analyticsActive()` and
  `setAnalyticsEnabled()`.
- When `browserBlocksTracking()` is true, show it ticked off and disabled, with *"Off: your browser
  sends Do Not Track / Global Privacy Control."*
- The choice is stored only in this browser. That storage is strictly necessary to honour the
  user's request and is not sent anywhere.
- Do not rely on GoatCounter's `#toggle-goatcounter` link. It would clash with the app's hash
  routes, and our checkbox sets the same `skipgc` flag anyway.

### 7. Tell users

- Update the Help *Privacy* sentence to say: *"Images and results are never uploaded. When online,
  the app sends one anonymous launch count (no cookies, country only) to GoatCounter, which you can
  turn off below."*
- Add the [privacy policy section](#text-for-the-privacy-policy).
- If a Content-Security-Policy is added later, allow `connect-src` and `img-src` for
  `https://gelj.goatcounter.com`.

## Publishing the map

There are two layers.

1. **Immediately:** link the public dashboard `https://gelj.goatcounter.com` from the README and
   the Help page ("Where GelJ Web is used"). It shows totals and a country list.
2. **The map:** add a step to the existing Pages workflow and a weekly schedule, so that the map
   is rebuilt even when nobody pushes. Nothing is committed back to the repository:

   ```yaml
   on:
     schedule:
       - cron: '0 6 * * 1'   # Mondays 06:00 UTC
   # ... in the build job, before `npm run build`:
     - run: node scripts/usage-map.mjs   # exits quietly when the token is missing (forks)
       env:
         GOATCOUNTER_TOKEN: ${{ secrets.GOATCOUNTER_TOKEN }}
   ```

   `web/scripts/usage-map.mjs` would:

   1. Call `GET https://gelj.goatcounter.com/api/v0/stats/locations?start=<launch date>&limit=100`
      with `Authorization: Bearer $GOATCOUNTER_TOKEN`. Page with `offset` while `more` is true.
      Each row has `id`, `name` and `count` (visitors); check on the first run that `id` is the
      ISO 3166-1 alpha-2 code.
   2. **Suppress small cells:** countries with fewer than 5 visitors in the period are added to
      "Other countries". With a niche tool, one lab can be the only user in a small country.
   3. Write `web/public/usage/countries.json`: `{period, generated, countries: [{code, name,
      visitors}], other}`.
   4. Render `web/public/usage/map.svg`, a choropleth in a few lines with `d3-geo` and the
      `world-atlas` 110m TopoJSON. These are dev dependencies only, never shipped in the app.
      world-atlas uses ISO numeric codes, so map alpha-2 to numeric with a small table.
   5. Fail softly: if the API is down, keep the build going without the map.

Because the files are in `public/`, they are deployed with the site:

- They are available at `https://joheras.github.io/gelj/usage/map.svg` and `…/countries.json`.
- The service worker precaches them, so the map also works offline and is refreshed on the next
  update.
- The README embeds it:

  ```markdown
  ## Where GelJ Web is used
  ![Countries where GelJ Web was used since <date>](https://joheras.github.io/gelj/usage/map.svg)
  Anonymous launch counts by country, updated weekly ([details](web/docs/usage-map.md), [live dashboard](https://gelj.goatcounter.com)).
  ```

- The Help page can show the same image with an `<img src="usage/map.svg">`.

An in-app page (`#/usage`) drawing an interactive map from `countries.json` is possible later. The
static SVG is enough, though, and keeps the app bundle unchanged.

## Text for the privacy policy

For the analytics section that the privacy-policy page reserves. Adjust the controller's name and
contact.

> **Usage statistics**
>
> To know in which countries GelJ Web is used, so that we can report the impact of this free tool
> and decide where to focus support, the app sends **one anonymous count each time it is started
> with an internet connection** to [GoatCounter](https://www.goatcounter.com/), an open-source
> statistics service hosted in the European Union (Finland and Germany) that acts on our behalf.
>
> - **What is sent:** the request itself (which necessarily includes your IP address and browser
>   identification), the fixed page name `/app` or `/app-installed` (whether the app is installed),
>   and the title "GelJ Web". **No images, experiments, file names, lane data, Google Drive
>   information or anything you enter in the app is ever sent.**
> - **What is kept:** only the country, derived from the IP address, as daily totals. GoatCounter
>   does not store IP addresses or browser details. It uses them in memory for up to 8 hours to
>   avoid counting the same visitor twice, and then discards them.
> - **No cookies:** nothing is stored on your device for statistics. If you opt out, that choice
>   itself is saved in your browser so that it can be respected.
> - **Your choice:** counting is off if your browser sends *Do Not Track* or *Global Privacy
>   Control*, and you can turn it off at any time in **Help → Privacy**. Offline use is never
>   counted.
> - **Legal basis:** our legitimate interest in aggregate, anonymous audience measurement (GDPR Art.
>   6(1)(f)), within the limits that European data-protection authorities set for consent-free
>   audience measurement.
> - **Publication:** the totals per country are public at <https://gelj.goatcounter.com> and as a map
>   in the project README. Countries with fewer than 5 visitors are grouped together.

If the opt-in variant is chosen, replace the last three bullets with *"Counting is off unless you
turn it on in Help → Privacy (legal basis: your consent, GDPR Art. 6(1)(a)); you can withdraw it at
any time"*.

## Alternative: opt-in or self-hosted

- **Opt-in:** set `OPT_IN = true` in `analytics.ts` and show a one-time, non-blocking notice:
  *"Help us map where GelJ Web is used: count my launches anonymously (country only). Yes / No"*.
  Store the answer with `setAnalyticsEnabled`. Everything else stays the same. The map will then
  show only the users who agreed, so caption it accordingly.
- **Self-hosted GoatCounter or Umami** on a university server: same loader, only the endpoint URL
  changes. There is no third-party processor, and region-level data becomes possible (GeoLite2-City),
  although country is enough. Self-hosting costs server maintenance (updates, TLS, backups).
- **Cloudflare Web Analytics** is the zero-maintenance free fallback. It has no opt-out hook of its
  own (use the same loader), no public dashboard and no API for the map, and it is US-based.

## Sources

- GoatCounter: [home and terms](https://www.goatcounter.com/),
  [privacy](https://www.goatcounter.com/help/privacy), [GDPR](https://www.goatcounter.com/help/gdpr),
  [JavaScript API](https://www.goatcounter.com/help/js),
  [self-hosting count.js](https://www.goatcounter.com/help/countjs-host),
  [skipping your own visits](https://www.goatcounter.com/help/skip-dev),
  [sessions](https://www.goatcounter.com/help/sessions), [API](https://www.goatcounter.com/help/api)
  and [OpenAPI spec](https://www.goatcounter.com/api.json),
  [source code](https://github.com/arp242/goatcounter) (settings `public`, GeoLite2, `skipgc`),
  [public demo dashboard](https://stats.arp242.net/).
- GitHub: [REST API, repository traffic](https://docs.github.com/en/rest/metrics/traffic),
  [viewing traffic to a repository](https://docs.github.com/en/repositories/viewing-activity-and-data-for-your-repository/viewing-traffic-to-a-repository).
- Plausible: [self-hosting](https://plausible.io/docs/self-hosting),
  [Community Edition](https://github.com/plausible/community-edition),
  [pricing summary](https://seline.com/blog/plausible-analytics-pricing).
- Umami: [Cloud FAQ](https://docs.umami.is/docs/cloud/faq),
  [pricing summary (Nov 2026)](https://www.toolpick.dev/pricing/umami).
- Cloudflare Web Analytics: [product page](https://www.cloudflare.com/web-analytics/),
  [launch post](https://blog.cloudflare.com/free-privacy-first-analytics-for-a-better-web/),
  [data origin](https://developers.cloudflare.com/web-analytics/data-metrics/data-origin-and-collection/),
  [independent review](https://www.ctrl.blog/entry/review-cloudflare-analytics/).
- Simple Analytics, Pirsch, Fathom: [Simple Analytics pricing](https://www.simpleanalytics.com/pricing),
  [Pirsch pricing](https://pirsch.io/pricing), [Fathom pricing](https://usefathom.com/pricing).
- Google Analytics 4: [Matomo on GA4 and GDPR](https://matomo.org/blog/2022/09/google-analytics-4-gdpr/),
  [rulings overview](https://usercentrics.com/knowledge-hub/google-analytics-and-gdpr-compliance-rulings/).
- EU law:
  [EDPB Guidelines 2/2023 v2.0](https://edpb.europa.eu/system/files/2024-10/edpb_guidelines_202302_technical_scope_art_53_eprivacydirective_v2_en_0.pdf),
  [EDPB press release](https://www.edpb.europa.eu/news/news/2023/edpb-provides-clarity-tracking-techniques-covered-eprivacy-directive_en),
  [AEPD guide on audience-measurement cookies (summary)](https://www.iubenda.com/es/blog/understanding-the-spanish-dpa-guide-on-audience-measurement-cookies/),
  [CNIL exemption update (summary)](https://ppc.land/french-data-regulator-updates-cookie-exemption-rules-for-websites/),
  [Digital Omnibus and cookies](https://www.taylorwessing.com/de/global-data-hub/2026/the-digital-omnibus-proposal/gdh---the-digital-omnibus---cookies).
