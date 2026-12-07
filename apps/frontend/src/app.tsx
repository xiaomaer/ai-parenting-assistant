import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
} from 'react-router';
import { AuthProvider } from '@/features/auth/auth-context';
import { AuthLayout, ProtectedLayout } from '@/features/navigation/layouts';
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
import { AccountPage } from '@/features/auth/account-page';
import { NotFoundPage } from '@/features/navigation/page';
import { childDialogBackground } from '@/lib/child-dialog-routes';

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
        <Route element={<ProtectedLayout />}>
          <Route index element={<Navigate to="/ask" replace />} />
          <Route path="/ask" element={<AskPage />} />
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
          <Route path="/account" element={<AccountPage />} />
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
