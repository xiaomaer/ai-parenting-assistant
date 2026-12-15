import { Link, useLocation } from 'react-router';
import { describeAge, type Child } from '@parenting/contracts';
import { Button } from '@/components/ui/button';
import {
  PageHeader,
  MutationError,
  RequestState,
} from '@/features/navigation/page';
import { childDialogNavigation } from '@/lib/child-dialog-routes';
import { usePageList } from './use-page-data';

export function ChildrenPage() {
  const location = useLocation();
  return (
    <>
      <PageHeader
        title="孩子档案"
        description="管理昵称和年龄，用于之后的问题。"
        action={
          <Button asChild>
            <Link to="/children/new" {...childDialogNavigation(location)}>
              创建档案
            </Link>
          </Button>
        }
      />
      <ChildrenList />
    </>
  );
}

export function ChildrenList() {
  const page = usePageList<Child>('/children', 'parenting:children-changed');
  const location = useLocation();
  return (
    <>
      <RequestState
        loading={page.loading}
        error={page.error}
        status={page.status}
        retry={page.reload}
      />
      {!page.loading && !page.error ? (
        <>
          {!page.items.length ? (
            <p className="border-t py-10 text-sm leading-7 text-muted-foreground">
              还没有孩子档案。你也可以
              <Link
                to="/ask"
                className="text-primary underline underline-offset-4"
              >
                直接记录一个问题
              </Link>
              。
            </p>
          ) : null}
          <ul className="divide-y border-t">
            {page.items.map((child) => (
              <li
                key={child.id}
                className="flex min-w-0 flex-wrap items-center justify-between gap-4 py-6"
              >
                <div className="min-w-0">
                  <h2 className="break-words font-medium">
                    {child.displayName}
                  </h2>
                  <p className="mt-2 break-words text-sm text-muted-foreground">
                    {describeAge(child.age)}
                  </p>
                </div>
                <div className="flex max-w-full flex-wrap gap-2">
                  <Button asChild variant="ghost" size="sm">
                    <Link
                      to={`/children/${child.id}/edit`}
                      {...childDialogNavigation(location)}
                    >
                      编辑
                    </Link>
                  </Button>
                  <Button asChild variant="outline" size="sm">
                    <Link to={`/ask?child=${child.id}`}>提问</Link>
                  </Button>
                  <Button
                    asChild
                    variant="ghost"
                    size="sm"
                    className="text-destructive hover:bg-destructive-background hover:text-destructive pointer-coarse:min-h-11"
                  >
                    <Link
                      to={`/children/${child.id}/edit?delete=1`}
                      {...childDialogNavigation(location)}
                    >
                      删除
                    </Link>
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          <MutationError message={page.moreError} />
          {page.hasMore ? (
            <div className="mt-6">
              <Button
                variant="outline"
                disabled={page.pending}
                onClick={() => {
                  void page.loadMore();
                }}
              >
                加载更多档案
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </>
  );
}
