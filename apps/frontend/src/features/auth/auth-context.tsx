import { createContext, useContext, type ReactNode } from 'react';
import { useAuth } from './use-auth';

const AuthContext = createContext<ReturnType<typeof useAuth> | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  return <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>;
}

export function useAccount() {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error('账号上下文未初始化');
  return auth;
}
