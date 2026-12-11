import { sql } from 'drizzle-orm';
import { type ActivityKind, type ActivityStatus } from '@parenting/contracts';
import { runs } from '../db/schema.js';

export type ActivityOutcome = {
  status?: Exclude<ActivityStatus, 'running'>;
  summary?: string;
};
export type ActivityReporter = {
  run<T>(
    kind: ActivityKind,
    operation: () => Promise<T>,
    outcome?: (value: T) => ActivityOutcome,
  ): Promise<T>;
};

export function terminalActivity(status: Exclude<ActivityStatus, 'running'>) {
  return sql`coalesce((select jsonb_agg(case when item->>'status' = 'running' then item || jsonb_build_object('status', ${status}::text, 'endedAt', current_timestamp, 'durationMs', null) else item end order by position) from jsonb_array_elements(${runs.activity}) with ordinality as steps(item, position)), '[]'::jsonb)`;
}
