import { ValueTransformer } from 'typeorm';

/** PostgreSQL returns bigint and numeric as strings; expose them as numbers. */
export const numericTransformer: ValueTransformer = {
  to: (value?: number | null) => value,
  from: (value: string | null) => (value === null ? null : Number(value)),
};
