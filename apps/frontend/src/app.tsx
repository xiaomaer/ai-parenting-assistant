import { ActionsPage, ActionPage } from '@/features/action-cards/pages';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
} from 'react-router';
import { AuthProvider } from '@/features/auth/auth-context';
import {
  AccountLayout,
  AuthLayout,
  ProtectedLayout,
} from '@/features/navigation/layouts';
import { AuthPanel } from '@/features/auth/auth-panel';
import { AskPage } from '@/features/children/ask-page';
import { ChildrenPage } from '@/features/children/children-pages';
import {
  ChildDialogGuard,
  ChildDialogPage,
} from '@/features/children/child-dialog';
import {
  ConversationPage,
  HistoryPage,
} from '@/features/children/conversation-pages';
import { AccountReceiptPage } from '@/features/data-deletions/account-receipt-page';
import { accountDeletionReceiptPath } from '@/features/data-deletions/account-receipt-storage';
import { DiscoveryPage } from '@/features/discover/page';
import { MemoriesPage } from '@/features/memories/memories-page';
import { NotFoundPage } from '@/features/navigation/page';
import { childDialogBackground } from '@/lib/child-dialog-routes';
import { lazy, Suspense } from 'react';

const AdminPages = lazy(() => import('@/features/knowledge-admin/routes'));

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  );
}

function AppRoutes() {
  const location = useLocation();
  const background = childDialogBackground(location);
  return (
    <>
      <Routes location={background ?? location}>
        <Route
          path={accountDeletionReceiptPath}
          element={<AccountReceiptPage />}
        />
        <Route element={<AuthLayout />}>
          <Route
            path="/login"
            element={<AuthPanel key="login" mode="login" />}
          />
          <Route
            path="/register"
            element={<AuthPanel key="register" mode="register" />}
          />
        </Route>
        <Route element={<AccountLayout />}>
          <Route element={<ProtectedLayout />}>
            <Route index element={<Navigate to="/ask" replace />} />
            <Route path="/ask" element={<AskPage />} />
            <Route path="/discover" element={<DiscoveryPage />} />
            <Route path="/actions" element={<ActionsPage />} />
            <Route path="/actions/:id" element={<ActionPage />} />
            <Route path="/memories" element={<MemoriesPage />} />
            <Route path="/children" element={<ChildrenPage />} />
            <Route
              path="/children/new"
              element={<ChildDialogPage mode="create" />}
            />
            <Route
              path="/children/:id/edit"
              element={<ChildDialogPage mode="edit" />}
            />
            <Route path="/conversations" element={<HistoryPage />} />
            <Route path="/conversations/:id" element={<ConversationPage />} />
          </Route>
          <Route
            path="/admin/knowledge/*"
            element={
              <Suspense fallback={<p role="status">正在加载管理页面…</p>}>
                <AdminPages />
              </Suspense>
            }
          />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      {background ? (
        <Routes>
          <Route
            path="/children/new"
            element={<ChildDialogGuard mode="create" />}
          />
          <Route
            path="/children/:id/edit"
            element={<ChildDialogGuard mode="edit" />}
          />
        </Routes>
      ) : null}
    </>
  );
}
