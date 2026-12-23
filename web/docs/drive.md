# Google Drive sync and sharing

GelJ Web can optionally keep its data in the user's own Google Drive, so that the same Google account sees
its experiments on several computers, and can share experiments with other people through Drive. There is
still no server: the browser talks directly to Google's APIs. Without a Google OAuth client ID in the build
(see [Setup](#setup-for-the-owner)) all Drive features are hidden and the app works exactly as before.

- [Design](#design)
  - [Scope](#scope)
  - [Sign-in](#sign-in)
  - [Where the data lives](#where-the-data-lives)
  - [Sync algorithm](#sync-algorithm)
  - [Conflicts](#conflicts)
  - [Offline and queueing](#offline-and-queueing)
  - [Sharing](#sharing)
  - [Shared-with-me notifications](#shared-with-me-notifications)
  - [Code](#code)
- [Setup for the owner](#setup-for-the-owner)
- [Testing](#testing)
- [Limitations and possible improvements](#limitations-and-possible-improvements)

## Design

### Scope

Only one scope is requested: **`https://www.googleapis.com/auth/drive.file`** — access to the files the app
creates and the files the user opens with the app (through the Google Picker). It is a *non-sensitive*
scope, so the OAuth app needs no security assessment and only the standard brand verification to show the
app name and logo on the consent screen.

Alternatives considered:

| Scope | Classification | Why not |
| --- | --- | --- |
| `drive.appdata` | non-sensitive | Hidden folder: the user cannot see, back up or share the files, and shared files cannot live there. |
| `drive.readonly`, `drive` | restricted | Read the whole Drive. Need Google's restricted-scope verification and an annual third-party security assessment; far more access than needed. |

`drive.file` is enough for everything GelJ Web does:

- Files created by GelJ Web are visible to GelJ Web on every computer where the same account signs in (the
  grant is per Google Cloud project, not per browser), which is what the sync needs.
- To open a file *someone else* created (a shared experiment), the recipient picks it in the **Google
  Picker**; picking grants the app access to that one file.

The user's name and e-mail are read from `about.get` of the Drive API, which works with `drive.file`, so no
`openid`/`email`/`profile` scopes are needed.

### Sign-in

[Google Identity Services, token model](https://developers.google.com/identity/oauth2/web/guides/use-token-model):
`google.accounts.oauth2.initTokenClient` + `requestAccessToken`. The browser gets an access token valid for
about one hour; there is no refresh token and no client secret (both would need a server).

- The GIS script (`https://accounts.google.com/gsi/client`) and, for the Picker, `https://apis.google.com/js/api.js`
  are loaded **only** when the user clicks *Sign in with Google*, *Sync now*, *Share* or *Open shared from
  Drive* — never for users who do not opt in.
- The token is kept in `sessionStorage` (lost when the tab/app window closes), so reloading the page does
  not ask again within the hour.
- **Renewal without asking.** Google gives a browser-only app no refresh token (it needs a client secret,
  i.e. a server), and its sign-in window may only be opened from a user action. GelJ Web therefore renews the
  token on the user's **next click anywhere in the app** once the token has less than 10 minutes left (or
  has expired): since access was already granted, Google's window opens and closes by itself and syncing
  continues; nobody has to press *Sync now*. The GIS script is preloaded for users who turned sync on, so the
  request is made inside the click. Clicks on the gel canvas (editing lanes and bands) and inside dialogs are
  not used. A cancelled or failed renewal is not retried for 10 minutes. The option *Keep syncing without
  asking* in the Drive panel (on by default) turns this off; then *Sync now* renews the token by hand.
- While nobody uses the app (no clicks) for more than an hour, changes made meanwhile on other computers are
  not pulled; the first click catches up. Local changes cannot happen without clicks, so nothing local is
  ever left unsent while the app is in use.
- *Sign out* turns sync off, forgets the token and revokes the access (`google.accounts.oauth2.revoke`). That needs a valid
  token and a connection: otherwise the app says that the access has to be removed in the Google account. It deletes nothing,
  locally or in Drive; signing in again with the same account resumes incrementally.

### Where the data lives

```
My Drive/
└── GelJ Web/                                   folder, appProperties {gelj: root}
    ├── experiment - Gel 12 - <id>.json         one file per record, appProperties
    ├── comparison - PFGE 2026 - <id>.json        {gelj: record, kind, rid, hash}
    ├── marker - …, lab - …, library - …
    ├── image - <hash>.png                      experiment images (binary), appProperties {gelj: image, hash}
    └── Gel 12.gelj.json                        share files, appProperties {gelj: share}
```

- **One file per record** (experiment, comparison, custom marker, laboratory, reference-library entry), so
  only what changed is transferred.
- **Images are separate binary files**, named by the hash of their content. In the experiment's JSON each
  image (original, processed and every normalised lane image) is replaced by `gelj-image:<hash>`. So:
  - an experiment's JSON is small (lanes, bands, metadata), and editing lanes, bands or metadata re-uploads
    only that JSON, never the images;
  - an image is uploaded once, as a binary PNG (a third smaller than the base64 text it was in the JSON),
    and shared by every experiment that uses it (e.g. conflict copies);
  - on download, images this computer already has (same hash) are taken from the local database instead of
    being downloaded again;
  - images that no record uses any more (deleted experiment, re-processed image) are moved to the Drive trash
    by a later sync, but only after 24 hours (another computer may be uploading an experiment that uses
    them) and only when every record in Drive is known at its current version.

  An experiment whose image is missing in Drive is skipped with a note and retried on the next sync. Large
  images use resumable uploads, so there is no size limit beyond the user's Drive quota.
- Each file is a regular **GelJ Web backup** (`format: "gelj-web"`) holding just that record. Downloads go
  through the same validation as *Import* (`parseBackup` in `src/storage/backup.ts`), so a corrupt or
  hand-edited file is rejected (and skipped, with a note) instead of breaking the local database. Record files
  of markers, labs, comparisons and the library can be imported by hand; experiment files need their image
  files, so to move experiments by hand use *Export* or the share files, which are self-contained. Everything a backup carries is synced, including
  user-defined lane fields (`laneFields`, `Lane.extra`), dendrogram colours of comparisons and the reference
  library; new fields added to records later are carried automatically as long as `parseBackup` keeps them.
- `appProperties` (private to the app) identify the files: the record kind and id (`rid`) and a content
  hash. Listing uses a query on these properties, so files moved to another folder are still found.
- Built-in markers are not synced (every copy of the app has them). The default laboratory ("my lab") is a
  per-browser setting and is not synced.

### Sync algorithm

`src/drive/sync.ts`, `syncOnce()`. For every record key (`kind:id`) it compares three things:

- the **local** record (hash of its canonical JSON),
- the **remote** file (the hash written in its `appProperties` by the device that uploaded it),
- the **base**: the local and remote hashes recorded after the last successful sync of that record
  (kept in `localStorage`, `gelj.drive.state`, per Google account).

| Local vs base | Remote vs base | Action |
| --- | --- | --- |
| same | same | nothing |
| changed | same | upload (or move the Drive file to the trash if deleted locally) |
| same | changed | download (or delete locally if the Drive file was deleted) |
| changed | changed | conflict, see below (no conflict if both now hold the same content) |
| new | absent | upload |
| absent | new | download |

Only the metadata of the files is listed on every sync (one `files.list` call per 1000 files); contents are
transferred only for records that changed. Progress is saved after every record, so an interrupted sync
resumes without repeating work.

Safety rules ("never lose local data"):

- A local record is overwritten or deleted only if it is unchanged since the last sync. If it is saved again
  while the sync is downloading it, the download is discarded and the next sync treats it as a conflict.
- Deletions in Drive move files to the **Drive trash** (recoverable for 30 days), never delete them.
- If the GelJ Web folder has been deleted or trashed, or Drive holds none of the previously synced records,
  the local data is uploaded again instead of being deleted.
- A modification always wins over a deletion: a record deleted on one computer and changed on the other is
  restored, with a note.
- Several tabs of the app never sync at the same time (Web Locks API).

### Conflicts

When a record changed on two computers before either synced, **both versions are kept**:

- **Experiments**: the version saved most recently (`updatedAt`) keeps the id; the other one is saved as a
  new experiment named `<name> (conflict copy from … <date>)`.
- **Comparisons, markers and laboratories** have no modification time: the Drive version keeps the id and
  the local version becomes a conflict copy.
- **Reference-library entries** (a lane's type name and a comment) cannot be duplicated, since their id is
  the lane: this computer's version wins; the previous one remains in the file's Drive revision history.

The copy and the version that replaces the local one are written in a single database transaction, and the id of the
copy depends on its contents, so an interrupted sync neither loses a version nor adds repeated copies. Just before
replacing a Drive file its hash is read again: if another computer changed it after the listing, nothing is uploaded and
the next sync resolves the conflict. Likewise, a file missing from the listing is looked up by its id before the local
record is deleted.

Conflict copies are uploaded on the next sync, so every computer ends up with both. Each conflict adds a
note to *Sync notes* in the Drive panel.

Last-writer-wins without copies was rejected because a gel analysis is hours of manual work; a duplicate is
easy to delete, lost edits are not.

### Offline and queueing

There is no separate queue: local changes *are* the queue. Anything that differs from the base is pending,
the count is shown in the top bar (*3 to sync*, *3 waiting* offline) and everything pending is sent by the
next sync. A sync runs:

- 5 s after the last local change (a burst of saves is sent once),
- when the connection comes back (`online` event) and when the app returns to the foreground,
- every 5 minutes, and on *Sync now*.

Only one sync runs at a time; a change made during a sync triggers one more (`src/drive/scheduler.ts`).
Offline, the app keeps working as before; Google's scripts and APIs are simply not reached. The service
worker only handles requests to the app's own origin, so Google requests are never cached or intercepted.

### Sharing

*Share* (per experiment, or *Share…* on the Experiments page for several) writes one backup file with the
selected experiments and their markers, laboratories and reference-library entries
(`exportBackup(ids)`, the same as *Export*) into the GelJ Web folder, and then:

- adds a **reader** permission for each e-mail address typed — Google e-mails them, with the optional message
  and a link `https://joheras.github.io/gelj/#open=<fileId>`; and/or
- adds an **anyone with the link** reader permission, if ticked.

The share file is a snapshot: later edits are not propagated (share again to send a new version). Access is
managed or removed in Google Drive.

The **recipient** opens the link. If the file is shared with *anyone with the link*, GelJ Web reads it
directly with the API key (`files.get?alt=media&key=…`): no sign-in and no Picker. Otherwise (shared with
specific people), or with *Open shared from Drive…* in the Drive panel, GelJ Web asks them to
sign in and opens the **Google Picker** — on that file when the link carries its id
(`DocsView.setFileIds`), otherwise on files shared with them. Picking the file grants GelJ Web access to it
under `drive.file`; it is downloaded, validated with `parseBackup`, summarised, and imported with the
existing import (`importBackup`). If the recipient syncs, the imported experiments become theirs and are
synced to their own Drive.

Without a Picker API key the *Open shared from Drive* button is hidden; recipients can still download the
file from Drive and use *Import*.

### Shared-with-me notifications

A bell next to the Drive button (only while sync is on and an account is signed in) shows how many share
files were shared with this account and not looked at yet. Its list says *"Ana shared Gel 12 (3 experiments)
with you · date"* with **Import** (download, validate and import directly), **Open preview** (the open-shared
dialog, with the file already read) and **Dismiss** (hide it; the file stays in Drive). Opening the list marks
everything as seen; dismissed and imported files are never announced again. A file imported from an `#open=`
link or the Picker is also marked imported. *Check now* lists again; *Find in Google Drive…* opens the Picker.
An opt-in checkbox shows a browser notification (`Notification` API, permission asked on that click) for new
shares.

**Detection.** After every successful sync (so on sign-in, a few seconds after local changes, when the app
returns to the foreground or comes back online, and every 5 minutes), inside the same Web Lock, GelJ Web calls

```
files.list  q = sharedWithMe and appProperties has { key='gelj' and value='share' } and trashed=false
            fields = id, name, createdTime, sharedWithMeTime, appProperties, sharingUser, owners
```

Share files carry `appProperties` `{gelj: share, title, n}` (title truncated to Drive's 124-byte limit,
number of experiments), so the list is shown without downloading anything. Older share files have no
`title`/`n`; their file name is shown. A failed listing (offline, expired token, refused) never fails the
sync: the last list is kept.

**Dedup.** `src/drive/inbox.ts` (pure, unit-tested in `inbox.test.ts`) merges each listing into a state kept
in `localStorage` (`gelj.drive.inbox`, by Google account e-mail): a mark per file id — `new` (counted on the
bell), `seen`, `dismissed`, `imported` — and the last listing, so the list is also shown offline. Files no
longer listed (unshared, trashed) are forgotten. Each tab re-reads the saved state before checking (inside the
sync lock) and listens to `storage` events, so a share is announced, and a system notification shown, once.
Signing out hides the bell but keeps the marks, so signing in again does not repeat old announcements.

**What `drive.file` allows — to be confirmed with real accounts.** Google documents `drive.file` only as
access to files "that you open with an app or that the user shares with an app while using the Google Picker
API or the app's file picker" ([Choose Google Drive API scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth));
it says nothing about files that *the same app* created in *another user's* Drive. `appProperties` are
private to the Cloud project that wrote them, and both instances of GelJ Web are the same project, so two
outcomes are possible:

1. Drive returns the sharer's share files to the recipient's GelJ Web (created by the same app and readable by
   the recipient): the bell works fully, before the recipient picks anything.
2. Drive returns only files the recipient already opened with GelJ Web: the listing is empty for new shares,
   nothing is announced and nothing breaks. Recipients keep the existing routes: Google's e-mail with the
   `#open=` link (which now also marks the share as imported) or *Find in Google Drive…* (the Picker).

If (2) is what Google does, the remaining options on non-sensitive scopes are a Drive UI integration (*Open
with → GelJ Web*, which grants `drive.file` access to that file and opens the app with its id; it must be
configured in the Cloud console's *Drive UI integration*), or relying on Google's own e-mail and Drive
notifications. Restricted scopes (`drive.readonly`, `drive.metadata.readonly`) would allow listing but need
Google's security assessment and are not used.

**Experiment for the owner (two accounts: A shares, B receives).** If the app is still in *Testing*, both
must be test users.

1. In one browser profile, sign in to GelJ Web (production, or `npm run dev` with `web/.env.local`) with **A**,
   then *Share* an experiment with **B**'s e-mail *without* ticking "anyone with the link". Share files made
   before this version have no title or count; share a new one.
2. In another browser profile, open GelJ Web and sign in with **B**, but do **not** open the link in Google's
   e-mail. Wait for the first sync, or open the bell and press *Check now*.
3. Outcome 1: the bell shows **1**, the list says *"A shared … with you"*, and *Open preview* shows the
   experiment without Google's file picker. Outcome 2: the bell has no number and the list is empty.
4. To see Google's raw answer: in B's tab open the developer tools → *Network*, filter `sharedWithMe`, and read
   the response of the `files?q=sharedWithMe…` request (`"files": [ … ]` or `"files": []`).
5. If outcome 1: *Import* it and check that it is not announced again after a reload; share a second
   experiment from A and check that it appears within about 5 minutes (or on *Check now*); tick the system
   notification option and share a third while B's window is in the background; *Dismiss* one and reload;
   sign out and in again (nothing announced again); try the installed app.

### Code

| File | Role |
| --- | --- |
| `src/drive/config.ts` | Build-time configuration (`VITE_GOOGLE_CLIENT_ID`, `VITE_GOOGLE_API_KEY`), scope. |
| `src/drive/auth.ts` | On-demand script loading, GIS token client, token storage and revocation. |
| `src/drive/client.ts` | Drive API v3 over `fetch` (list, multipart/resumable upload, download, trash, permissions). |
| `src/drive/sync.ts` | Sync algorithm on abstract `LocalStore` / `DriveClient` interfaces (unit-tested). |
| `src/drive/scheduler.ts` | Debounced, non-overlapping sync runs and when to renew the token on a click (unit-tested). |
| `src/drive/service.ts` | State for the UI, sign-in/out, wiring to IndexedDB (`syncStore` in `db.ts`) and events. |
| `src/drive/share.ts` | Share files, permissions, Picker, reading shared files. |
| `src/drive/inbox.ts` | Shared-with-me notifications: which shares are new, seen, dismissed or imported (unit-tested). |
| `src/ui/DrivePanel.tsx` | Top-bar button, Drive panel, share dialog, open-shared dialog, *Shared with you* bell and list. |
| `public/privacy.html`, `public/terms.html` | Privacy policy and terms of use (static pages for the consent screen). |

## Setup for the owner

Everything below is done once, in the Google account that will own the project (ideally an institutional
account, not a personal one). Google's console changes its layout often; the names below are those of
late 2026 ("Google Auth Platform").

1. **Privacy policy and terms** — `web/public/privacy.html` and `web/public/terms.html` state the maintainer,
   contact e-mail, effective date, licence (GPL-3.0-or-later) and governing law (Spain, courts of Logroño).
   Keep them up to date and publish any change (merge to `main`). Check that <https://joheras.github.io/gelj/privacy.html> and
   <https://joheras.github.io/gelj/terms.html> load.
2. **Create a project** at <https://console.cloud.google.com/> → project selector → *New project* (e.g.
   "GelJ Web"). Note the **project number** (Dashboard / project settings).
3. **Enable the APIs**: *APIs & Services → Library* → enable **Google Drive API** and **Google Picker API**.
4. **Consent screen**: *Google Auth Platform → Branding* (formerly *OAuth consent screen*):
   - App name `GelJ Web`, user support e-mail, logo (optional; `web/public/icons/icon-512.png`; a logo
     requires brand verification).
   - App home page `https://joheras.github.io/gelj/`, privacy policy
     `https://joheras.github.io/gelj/privacy.html`, terms of service `https://joheras.github.io/gelj/terms.html`.
   - Authorised domain: `joheras.github.io` (you may be asked to verify ownership of the domain in Google
     Search Console; for `github.io` subdomains this is done by adding the Search Console HTML file or meta
     tag to the site — ask if it is needed and it can be added to `web/public/`).
   - Developer contact e-mail.
5. **Audience**: user type **External**. While the app is in *Testing*, only the test users listed there
   (up to 100) can sign in, and their grants expire after 7 days — add your own accounts to try it. When it
   works, press **Publish app** (*In production*). Because `drive.file` is non-sensitive, publishing needs no
   security assessment; Google may still review the branding (app name, logo, links), which usually takes a
   few days.
6. **Data access** (scopes): *Add or remove scopes* → add `.../auth/drive.file` only. Save.
7. **Client**: *Google Auth Platform → Clients → Create client* → type **Web application**, name
   `GelJ Web (GitHub Pages)`:
   - *Authorised JavaScript origins*: `https://joheras.github.io`, and for development
     `http://localhost:5173` and `http://localhost:4173` (`npm run dev` / `npm run preview`). Origins have no
     path, so the `/gelj/` part is not entered.
   - *Authorised redirect URIs*: none (the token model uses a popup).
   - Copy the **Client ID** (`<project number>-xxxx.apps.googleusercontent.com`). There is no client secret
     to use: a browser app cannot keep one.
8. **API key** for the Picker: *APIs & Services → Credentials → Create credentials → API key*, in the same
   project as the OAuth client. **Leave it without restrictions** (*Don't restrict key*).
   - Tested on GelJ Web (December 2026): with the key restricted to the websites above and to the Picker
     and Drive APIs, the Drive API calls worked but the Picker showed *"The API developer key is invalid"*.
     With no restrictions it works. The Picker runs in a `docs.google.com` frame, which a website
     restriction does not cover.
   - Why it is acceptable: the key only identifies the project to Google. It gives no access to anyone's
     files (that needs the user's OAuth sign-in), and it ends up in the public JavaScript anyway. Keep
     **only the Google Drive API and Google Picker API enabled** in the project, so the key cannot be used
     for anything else. The worst misuse is someone spending those APIs' free quota.
   - Restricting the key again is untested. To try, set *Websites* to `https://joheras.github.io/*`,
     `http://localhost:5173/*`, `http://localhost:4173/*` and `https://docs.google.com/*`, and the APIs to
     Picker + Drive. Then check that a file shared with a specific person still opens. Changes to a key take
     a few minutes to apply.
9. **GitHub**: repository *Settings → Secrets and variables → Actions → Variables* → *New repository
   variable*:
   - `GOOGLE_CLIENT_ID` = the client ID,
   - `GOOGLE_API_KEY` = the API key.
   (Variables rather than secrets because both are public in the built site anyway; secrets also work —
   change `vars.` to `secrets.` in `.github/workflows/deploy-web.yml`.) The workflow passes them to the build
   as `VITE_GOOGLE_CLIENT_ID` and `VITE_GOOGLE_API_KEY`. Re-run the *Deploy GelJ Web* workflow.
10. **Local development**: create `web/.env.local` (ignored by git) with
    ```
    VITE_GOOGLE_CLIENT_ID=…apps.googleusercontent.com
    VITE_GOOGLE_API_KEY=…
    ```
    and run `npm run dev`.

The project number used by the Picker (`setAppId`) is taken from the client ID, so it needs no setting.
To remove Drive from the site, delete the variables and redeploy: the buttons disappear and the app goes
back to local-only (users' data stays in their browsers and Drives).

There is no Content-Security-Policy on the site today. If one is added, it must allow
`script-src https://accounts.google.com/gsi/client https://apis.google.com`,
`connect-src https://www.googleapis.com https://accounts.google.com`,
`frame-src https://accounts.google.com https://docs.google.com https://drive.google.com` and
`style-src https://accounts.google.com`.

## Testing

Automated (`npm test`): `src/drive/sync.test.ts` runs the sync between several simulated computers
sharing an in-memory Drive (first upload/download, incremental transfers, edits and deletions both ways,
conflicts with copies, identical changes, delete-vs-edit, folder or files removed in Drive, malformed files,
interrupted syncs, changes made during a download, pending counts, new record fields, images uploaded once
and reused, unused images trashed after the grace time, missing images).
`src/drive/scheduler.test.ts` covers debouncing, non-overlapping runs, retries and when a click renews the
token. `src/drive/inbox.test.ts` covers the shared-with-me inbox with a fake Drive holding several people's
share files (each share announced once and only to its recipients, seen/dismissed/imported marks, unshared
files, failed and empty listings, titles within the `appProperties` limit).

Needs a real Google account and client ID (not possible in development of this feature):

- consent screen, sign-in popup, token expiry after an hour, renewal on the next click (that Google's
  window really closes by itself with `prompt: ''` and an already granted scope, in Chrome, Firefox, Safari
  and the installed app) and *Sync now* re-authorisation, sign-out and revocation;
- real uploads (multipart, and resumable for images over 4 MB), binary image upload and download
  (`alt=media` with the right `Content-Type`), listing by `appProperties`, trash;
- two browsers/computers on the same account; offline → online;
- sharing by e-mail and by link, the e-mail Google sends, the recipient's Picker (in particular
  `setFileIds` preselecting the file of an `#open=` link, and picking a link-only file that is not in the
  recipient's *Shared with me*);
- the installed (standalone) app: GIS popups in an installed PWA window;
- whether `files.list` with `sharedWithMe` returns the sharer's share files to the recipient under `drive.file`
  (the experiment in [Shared-with-me notifications](#shared-with-me-notifications)), and the browser
  notification in Chrome, Firefox, Safari and the installed app.

## Limitations and possible improvements

- Without a server there is no refresh token: renewal needs a click (any click in the app, see
  [Sign-in](#sign-in)), so an app left untouched for more than an hour does not pull remote changes until
  the next click. Fully unattended sync would need a small token server holding a client secret.
- Conflicts are resolved per record, not per field (two people editing different lanes of the same
  experiment get two copies).
- Shared files are snapshots; live collaborative editing of one experiment is not supported.
- The Drive `changes` API could replace the full metadata listing for accounts with thousands of records.
