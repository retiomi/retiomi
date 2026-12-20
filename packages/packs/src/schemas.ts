// The ten pack file kinds, their file names and their JSON Schemas (../schema/*.schema.json).
// The schemas are imported as data so the same validator runs in Node (CI, pack-check) and in the browser (start-up).
import commonSchema from '../schema/common.schema.json' with { type: 'json' };
import packSchema from '../schema/pack.schema.json' with { type: 'json' };
import pricesSchema from '../schema/prices.schema.json' with { type: 'json' };
import housingSchema from '../schema/housing.schema.json' with { type: 'json' };
import healthcareSchema from '../schema/healthcare.schema.json' with { type: 'json' };
import inflationSchema from '../schema/inflation.schema.json' with { type: 'json' };
import taxesSchema from '../schema/taxes.schema.json' with { type: 'json' };
import ltcSchema from '../schema/ltc.schema.json' with { type: 'json' };
import socialInsuranceSchema from '../schema/social-insurance.schema.json' with { type: 'json' };
import returnsSchema from '../schema/returns.schema.json' with { type: 'json' };
import factsSchema from '../schema/facts.schema.json' with { type: 'json' };

export type FileKind = 'pack' | 'prices' | 'housing' | 'healthcare' | 'inflation' | 'taxes' | 'ltc' | 'social-insurance' | 'returns' | 'facts';

export const FILE_KINDS: readonly FileKind[] = ['pack', 'prices', 'housing', 'healthcare', 'inflation', 'taxes', 'ltc', 'social-insurance', 'returns', 'facts'];

/** File kind -> file name inside a pack directory. */
export const FILE_NAMES: Readonly<Record<FileKind, string>> = {
  pack: 'pack.json',
  prices: 'prices.json',
  housing: 'housing.json',
  healthcare: 'healthcare.json',
  inflation: 'inflation.json',
  taxes: 'taxes.json',
  ltc: 'ltc.json',
  'social-insurance': 'social-insurance.json',
  returns: 'returns.json',
  facts: 'facts.json',
};

/** File kind -> the key it occupies on a Pack object. */
export const PACK_KEYS: Readonly<Record<Exclude<FileKind, 'pack'>, 'prices' | 'housing' | 'healthcare' | 'inflation' | 'taxes' | 'ltc' | 'socialInsurance' | 'returns' | 'facts'>> = {
  prices: 'prices',
  housing: 'housing',
  healthcare: 'healthcare',
  inflation: 'inflation',
  taxes: 'taxes',
  ltc: 'ltc',
  'social-insurance': 'socialInsurance',
  returns: 'returns',
  facts: 'facts',
};

/** JSON Schema object type. Schemas are static JSON so the shape is open; ajv validates it at compile time. */
export type JsonSchema = Record<string, unknown>;

const SCHEMAS: Readonly<Record<FileKind, JsonSchema>> = {
  pack: packSchema,
  prices: pricesSchema,
  housing: housingSchema,
  healthcare: healthcareSchema,
  inflation: inflationSchema,
  taxes: taxesSchema,
  ltc: ltcSchema,
  'social-insurance': socialInsuranceSchema,
  returns: returnsSchema,
  facts: factsSchema,
};

/** Shared $defs (licence enum, date, https URL, text caps) referenced by every file schema. */
export const COMMON_SCHEMA: JsonSchema = commonSchema;

export function schemaFor(kind: FileKind): JsonSchema {
  return SCHEMAS[kind];
}

/** The kind for a file name, or undefined when the name is not one of the ten pack files. */
export function fileKindFor(fileName: string): FileKind | undefined {
  return FILE_KINDS.find((k) => FILE_NAMES[k] === fileName);
}
