/**
 * Exports the zod model-metadata contract as JSON Schema for the Python pipeline.
 *   npm run contract:schema         # write contracts/model-metadata.schema.json
 *   npm run contract:check          # fail if the committed schema is stale
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { ModelMetadataSchema } from '../src/inference/metadata.ts';

const target = new URL('../../contracts/model-metadata.schema.json', import.meta.url);
const schema = {
  ...z.toJSONSchema(ModelMetadataSchema, { target: 'draft-2020-12', unrepresentable: 'any' }),
  $id: 'https://github.com/christenjacquottet/ripecheck/contracts/model-metadata.schema.json',
  title: 'RipeCheck model metadata v1',
  description:
    'Generated from web/src/inference/metadata.ts — do not edit by hand. Cross-field rules (unique class ids, release gate) are enforced in code on both sides.',
};
const text = `${JSON.stringify(schema, null, 2)}\n`;

if (process.argv.includes('--check')) {
  let current = '';
  try {
    current = readFileSync(target, 'utf8');
  } catch {
    /* missing file is stale */
  }
  if (current !== text) {
    console.error('contracts/model-metadata.schema.json is stale. Run: npm run contract:schema');
    process.exit(1);
  }
  console.log('model-metadata schema is up to date');
} else {
  writeFileSync(target, text);
  console.log(`wrote ${target.pathname}`);
}
