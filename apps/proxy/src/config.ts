import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { PROVIDER_NAMES, type ProviderName } from './providers/types.js';

// apps/proxy, whether this file runs from src/ or dist/.
export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export interface Config {
  port: number;
  webDist: string;
  packsDir: string;
  provider: ProviderName;
  modelProviderKey: string | undefined;
  /** A deployer's key source module (Decision 95); unset means the shipped source over MODEL_PROVIDER_KEY. */
  keySource: string | undefined;
  modelSmall: string;
  modelStrong: string;
  allowanceDaily: number;
  allowanceMonthly: number;
  allowanceDeployment: number;
  themeDir: string | undefined;
  guideDir: string | undefined;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  conformanceFile: string;
  version: string | undefined;
}

// Default model ids per provider. The configured provider's pair can be overridden by
// MODEL_SMALL / MODEL_STRONG; the other pairs serve bring-your-own-key calls.
export const DEFAULT_MODELS: Record<ProviderName, { small: string; strong: string }> = {
  anthropic: { small: 'claude-haiku-5-5', strong: 'claude-sonnet-5-5' },
  openai: { small: 'gpt-6-luna', strong: 'gpt-6-astra' },
  gemini: { small: 'gemini-3.8-flash', strong: 'gemini-3.1-pro-preview' },
};

const positiveInt = (name: string) =>
  z
    .string()
    .optional()
    .transform((raw, ctx) => {
      if (raw === undefined || raw === '') return undefined;
      if (!/^\d+$/.test(raw) || Number(raw) <= 0) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${name} must be a positive integer, got "${raw}"` });
        return z.NEVER;
      }
      return Number(raw);
    });

const nonEmpty = (name: string) =>
  z
    .string()
    .optional()
    .transform((raw, ctx) => {
      if (raw === undefined) return undefined;
      if (raw.trim() === '') {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${name} is set but empty` });
        return z.NEVER;
      }
      return raw;
    });

const envSchema = z.object({
  PORT: positiveInt('PORT'),
  WEB_DIST: nonEmpty('WEB_DIST'),
  PACKS_DIR: nonEmpty('PACKS_DIR'),
  PROVIDER: z
    .string()
    .optional()
    .transform((raw, ctx) => {
      if (raw === undefined || raw === '') return undefined;
      if (!(PROVIDER_NAMES as readonly string[]).includes(raw)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `PROVIDER must be one of ${PROVIDER_NAMES.join(', ')}, got "${raw}"` });
        return z.NEVER;
      }
      return raw as ProviderName;
    }),
  MODEL_PROVIDER_KEY: nonEmpty('MODEL_PROVIDER_KEY'),
  KEY_SOURCE: nonEmpty('KEY_SOURCE'),
  MODEL_SMALL: nonEmpty('MODEL_SMALL'),
  MODEL_STRONG: nonEmpty('MODEL_STRONG'),
  ALLOWANCE_DAILY: positiveInt('ALLOWANCE_DAILY'),
  ALLOWANCE_MONTHLY: positiveInt('ALLOWANCE_MONTHLY'),
  ALLOWANCE_DEPLOYMENT: positiveInt('ALLOWANCE_DEPLOYMENT'),
  THEME_DIR: nonEmpty('THEME_DIR'),
  GUIDE_DIR: nonEmpty('GUIDE_DIR'),
  LOG_LEVEL: z
    .string()
    .optional()
    .transform((raw, ctx) => {
      if (raw === undefined || raw === '') return undefined;
      if (!['debug', 'info', 'warn', 'error'].includes(raw)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `LOG_LEVEL must be debug, info, warn or error, got "${raw}"` });
        return z.NEVER;
      }
      return raw as Config['logLevel'];
    }),
  CONFORMANCE_FILE: nonEmpty('CONFORMANCE_FILE'),
  APP_VERSION: nonEmpty('APP_VERSION'),
});

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => i.message);
    throw new ConfigError(`invalid configuration: ${lines.join('; ')}`);
  }
  const e = parsed.data;
  const provider = e.PROVIDER ?? 'anthropic';
  const themeDir = e.THEME_DIR ? path.resolve(e.THEME_DIR) : undefined;
  if (themeDir !== undefined && !existsSync(themeDir)) {
    throw new ConfigError(`THEME_DIR points at a directory that does not exist: ${themeDir}`);
  }
  const guideDir = e.GUIDE_DIR ? path.resolve(e.GUIDE_DIR) : undefined;
  if (guideDir !== undefined && !existsSync(guideDir)) {
    throw new ConfigError(`GUIDE_DIR points at a directory that does not exist: ${guideDir}`);
  }
  const keySource = e.KEY_SOURCE ? path.resolve(e.KEY_SOURCE) : undefined;
  if (keySource !== undefined && !existsSync(keySource)) {
    throw new ConfigError(`KEY_SOURCE points at a module that does not exist: ${keySource}`);
  }
  const packsDir = path.resolve(e.PACKS_DIR ?? path.join(PACKAGE_ROOT, '..', '..', 'packs'));
  if (!existsSync(packsDir)) {
    throw new ConfigError(`PACKS_DIR points at a directory that does not exist: ${packsDir}`);
  }
  return {
    port: e.PORT ?? 8080,
    webDist: path.resolve(e.WEB_DIST ?? path.join(PACKAGE_ROOT, '..', 'web', 'dist')),
    packsDir,
    provider,
    modelProviderKey: e.MODEL_PROVIDER_KEY,
    keySource,
    modelSmall: e.MODEL_SMALL ?? DEFAULT_MODELS[provider].small,
    modelStrong: e.MODEL_STRONG ?? DEFAULT_MODELS[provider].strong,
    allowanceDaily: e.ALLOWANCE_DAILY ?? 40,
    allowanceMonthly: e.ALLOWANCE_MONTHLY ?? 400,
    allowanceDeployment: e.ALLOWANCE_DEPLOYMENT ?? 20000,
    themeDir,
    guideDir,
    logLevel: e.LOG_LEVEL ?? 'info',
    conformanceFile: path.resolve(e.CONFORMANCE_FILE ?? path.join(PACKAGE_ROOT, 'conformance.json')),
    version: e.APP_VERSION,
  };
}
