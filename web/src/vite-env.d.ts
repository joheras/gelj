/// <reference types="vite/client" />

/** Git commit the app was built from ('' when unknown). */
declare const __GELJ_COMMIT__: string;
/** ISO date of the build. */
declare const __GELJ_BUILD_DATE__: string;

interface ImportMetaEnv {
  /** OAuth client ID for Google Drive sync and sharing; Drive features are hidden when empty (docs/drive.md). */
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  /** Browser API key for the Google Picker (opening files shared by others). */
  readonly VITE_GOOGLE_API_KEY?: string;
}
