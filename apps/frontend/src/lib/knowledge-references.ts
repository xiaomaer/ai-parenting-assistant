import type { RunView } from '@parenting/contracts';

export function visibleReferences(run?: RunView, reviewing = false) {
  if (
    reviewing ||
    run?.status !== 'completed' ||
    run.knowledge?.state !== 'verified'
  )
    return [];
  return run.references ?? [];
}
