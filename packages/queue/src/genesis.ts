/**
 * The one file of this package that imports Genesis. A Genesis API change lands here.
 */
import * as core from '@xerilium/genesis-core';

/**
 * The only Genesis pieces this package uses: config, logging, errors, and i18n.
 */
export const { Config, Logger, AppError, ExternalError, initI18n } = core;
export type LoggerInstance = core.LoggerInstance;
