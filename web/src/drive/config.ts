// Google Drive configuration, fixed at build time (see docs/drive.md). Without a client ID every Drive
// feature is hidden and GelJ Web works exactly as a local-only app.

/** OAuth 2.0 client ID of the Google Cloud project (VITE_GOOGLE_CLIENT_ID). */
export const GOOGLE_CLIENT_ID: string = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();
/** Browser API key restricted to the Picker and Drive APIs (VITE_GOOGLE_API_KEY); needed only to open files shared by others. */
export const GOOGLE_API_KEY: string = (import.meta.env.VITE_GOOGLE_API_KEY ?? '').trim();

/**
 * The only scope requested: access to the files GelJ Web creates and to the files the user opens with it
 * (through the Google Picker). It is a non-sensitive scope; GelJ Web cannot see anything else in Drive.
 */
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

export const driveEnabled = (): boolean => GOOGLE_CLIENT_ID !== '' && typeof window !== 'undefined';
/** Opening shared files needs the Picker, which needs an API key. */
export const pickerEnabled = (): boolean => driveEnabled() && GOOGLE_API_KEY !== '';

/** The Cloud project number (the Picker's app ID), which is the first part of the client ID. */
export const googleAppId = (): string => GOOGLE_CLIENT_ID.split('-')[0];

/** Address of the app, to put in share messages (the page without its hash). */
export const appUrl = (): string => window.location.href.replace(/#.*$/, '').replace(/index\.html$/, '');
