/** The small part of JSON Schema the commands use. MCP gets the same objects. */
export interface Schema {
  type?: 'object' | 'array' | 'string' | 'number' | 'boolean' | 'integer';
  description?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  enum?: readonly (string | number)[];
  minimum?: number;
  maximum?: number;
}

export function validate(schema: Schema, value: unknown, path = 'params'): void {
  const fail = (what: string): never => {
    throw new Error(`${path} ${what}`);
  };
  if (schema.type === 'object') {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) fail('must be an object');
    const obj = value as Record<string, unknown>;
    for (const key of schema.required ?? []) if (obj[key] === undefined) fail(`is missing "${key}"`);
    if (!schema.properties) return;
    for (const [key, v] of Object.entries(obj)) {
      const sub = schema.properties[key];
      if (!sub) fail(`has unknown field "${key}"`);
      else if (v !== undefined) validate(sub, v, `${path}.${key}`);
    }
    return;
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) fail('must be an array');
    if (schema.items) (value as unknown[]).forEach((v, i) => validate(schema.items!, v, `${path}[${i}]`));
    return;
  }
  if (schema.type === 'number' || schema.type === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value)) fail('must be a finite number');
    if (schema.type === 'integer' && !Number.isInteger(value)) fail('must be a whole number');
    if (schema.minimum !== undefined && (value as number) < schema.minimum) fail(`must be at least ${schema.minimum}`);
    if (schema.maximum !== undefined && (value as number) > schema.maximum) fail(`must be at most ${schema.maximum}`);
  } else if (schema.type && typeof value !== schema.type) {
    fail(`must be a ${schema.type}`);
  }
  if (schema.enum && !schema.enum.includes(value as string)) fail(`must be one of: ${schema.enum.join(', ')}`);
}
