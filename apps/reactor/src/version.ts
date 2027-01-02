import root from '../../../package.json';

/**
 * The Catalyst version: Reactor ships with the suite, so it shows the suite version.
 * @req FR:reactor/app/host.version
 */
export const CATALYST_VERSION: string = root.version;
