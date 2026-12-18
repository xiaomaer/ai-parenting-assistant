import { NotFoundPage } from '@/features/navigation/page';
import { Route, Routes } from 'react-router';
import { SourceEditPage } from './source-edit-page';
import { KnowledgeDetailPage } from './detail-page';
import { KnowledgeImportPage } from './import-page';
import { FeaturesPage } from './features-page';
import { KnowledgeAdminLayout } from './layout';
import { KnowledgeLibraryPage } from './library-page';
import { KnowledgeTestPage } from './test-page';

export default function KnowledgeAdminRoutes() {
  return (
    <Routes>
      <Route element={<KnowledgeAdminLayout />}>
        <Route index element={<KnowledgeLibraryPage />} />
        <Route path="sources/:id" element={<KnowledgeDetailPage />} />
        <Route path="sources/:id/edit" element={<SourceEditPage />} />
        <Route path="import" element={<KnowledgeImportPage />} />
        <Route path="features/:id?" element={<FeaturesPage />} />
        <Route path="test" element={<KnowledgeTestPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
