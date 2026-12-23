import { version } from '../../package.json';

/** Software identification printed in the analysis reports. */
export const BUILD = {
  name: 'GelJ Web',
  version,
  /** Short git commit, or '' when the build does not know it (local builds). */
  commit: __GELJ_COMMIT__.slice(0, 7),
  date: __GELJ_BUILD_DATE__,
  url: 'https://joheras.github.io/gelj/',
  source: 'https://github.com/joheras/gelj',
};

/** Article to cite when GelJ is used. */
export const ARTICLE = {
  text: 'Heras J, Domínguez C, Mata E, Pascual V, Lozano C, Torres C, Zarazaga M. GelJ – a tool for analyzing DNA fingerprint gel images. BMC Bioinformatics 16:270 (2015).',
  doi: 'https://doi.org/10.1186/s12859-015-0703-0',
};

export function buildLabel(): string {
  const parts = [`${BUILD.name} ${BUILD.version}`];
  parts.push(BUILD.commit ? `commit ${BUILD.commit}` : 'local build');
  return parts.join(', ');
}
