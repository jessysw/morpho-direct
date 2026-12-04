import { mkdir, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { outputSchema, planSchema, positionSchema, operationSchema } from '../dist/output.js';
await mkdir('schemas', { recursive: true });
for (const [name, schema] of Object.entries({
  output: outputSchema,
  plan: planSchema,
  position: positionSchema,
  operation: operationSchema,
})) {
  const json = z.toJSONSchema(schema, { reused: 'ref' });
  json.$id = `urn:morpho-direct:${name}:v1`;
  await writeFile(`schemas/${name}-v1.json`, `${JSON.stringify(json, null, 2)}\n`);
}
