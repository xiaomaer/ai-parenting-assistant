import { excerptsHeading, excerptsDescription } from '@/lib/knowledge-excerpts';
import { ChevronDown } from 'lucide-react';
import type { KnowledgeReference } from '@parenting/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from '@/components/ui/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';

export function KnowledgeReferences({
  references,
  excerpts,
}: {
  references: readonly KnowledgeReference[];
  excerpts?: { cards: { id: string; title: string; text: string }[] } | null;
}) {
  if (excerpts)
    return (
      <section aria-label={excerptsHeading} className="mt-4 grid min-w-0 gap-3">
        <div className="grid gap-1">
          <p className="text-sm font-medium">{excerptsHeading}</p>
          <p className="text-sm text-muted-foreground">{excerptsDescription}</p>
        </div>
        {excerpts.cards.map((card) => (
          <Card key={card.id} className="min-w-0">
            <CardHeader>
              <CardTitle>{card.title}</CardTitle>
            </CardHeader>
            <CardContent className="min-w-0">
              <p className="whitespace-pre-wrap text-sm break-words">
                {card.text}
              </p>
            </CardContent>
          </Card>
        ))}
      </section>
    );
  if (!references.length) return null;
  return (
    <section aria-label="参考资料" className="mt-4 grid min-w-0 gap-3">
      <div className="grid gap-1">
        <p className="text-sm font-medium">参考资料 · {references.length}</p>
        <p className="text-sm text-muted-foreground">
          以下片段已提供给模型参考，不代表回答已逐句核验。
        </p>
      </div>
      {references.map((reference) => (
        <Card key={reference.id} className="min-w-0">
          <CardHeader className="min-w-0">
            <CardTitle className="break-words">{reference.title}</CardTitle>
            <CardDescription className="grid min-w-0 gap-2 break-words">
              {reference.testMaterial ? (
                <div>
                  <Badge variant="secondary">
                    项目自编测试资料 · 非权威来源
                  </Badge>
                </div>
              ) : null}
              <span>{reference.organization}</span>
              <span>
                适用月龄：{reference.age.minMonths}–{reference.age.maxMonths}{' '}
                个月
              </span>
            </CardDescription>
          </CardHeader>
          <CardContent className="min-w-0">
            <Collapsible>
              <CollapsibleTrigger asChild>
                <Button type="button" variant="ghost" size="sm">
                  <ChevronDown />
                  查看资料摘录与限制
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="mt-3 grid min-w-0 gap-3 text-sm break-words">
                  <blockquote className="whitespace-pre-wrap">
                    {reference.excerpt}
                  </blockquote>
                  <p className="whitespace-pre-wrap text-muted-foreground">
                    使用限制：{reference.limitations}
                  </p>
                </div>
              </CollapsibleContent>
            </Collapsible>
          </CardContent>
        </Card>
      ))}
    </section>
  );
}
