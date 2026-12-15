import type { MemoryContext } from '@parenting/contracts';
import type { Dispatch, SetStateAction } from 'react';
import { useOutletContext } from 'react-router';

export type InitialQuestion = {
  conversationId: string;
  memory?: MemoryContext;
};

type Workspace = {
  initialQuestion: InitialQuestion | null;
  setInitialQuestion: Dispatch<SetStateAction<InitialQuestion | null>>;
};

export function useInitialQuestion() {
  return useOutletContext<Workspace>();
}
