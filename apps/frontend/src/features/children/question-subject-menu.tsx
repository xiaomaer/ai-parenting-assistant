import type { Child } from '@parenting/contracts';
import { ChevronDown, Plus, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export function QuestionSubjectMenu({
  children,
  selected,
  disabled,
  onSelect,
  onCreate,
}: {
  children: Child[];
  selected: string;
  disabled: boolean;
  onSelect: (id: string) => void;
  onCreate: () => void;
}) {
  const child = children.find((row) => row.id === selected);
  const label =
    child?.displayName ??
    (selected ? '当前档案未加载，请重新选择' : '临时对象，不建档');

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          id="question-subject"
          type="button"
          variant="secondary"
          disabled={disabled}
          data-child-dialog-trigger
          aria-label={`讨论对象：${label}`}
          title={label}
          className="max-w-full"
        >
          <UserRound aria-hidden="true" data-icon="inline-start" />
          <span className="min-w-0 max-w-32 truncate">{label}</span>
          <ChevronDown aria-hidden="true" data-icon="inline-end" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        collisionPadding={8}
        className="w-64 max-w-[calc(100vw-1rem)]"
        onCloseAutoFocus={(event) => {
          if (document.querySelector('[data-slot="dialog-content"]'))
            event.preventDefault();
        }}
      >
        <DropdownMenuRadioGroup
          value={selected}
          onValueChange={onSelect}
          aria-label="讨论对象"
        >
          <DropdownMenuRadioItem value="" disabled={disabled}>
            临时对象，不建档
          </DropdownMenuRadioItem>
          {selected && !child ? (
            <DropdownMenuRadioItem value={selected} disabled>
              当前档案未加载，请重新选择
            </DropdownMenuRadioItem>
          ) : null}
          {children.map((row) => (
            <DropdownMenuRadioItem
              key={row.id}
              value={row.id}
              disabled={disabled}
              className="break-all"
            >
              {row.displayName}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem disabled={disabled} onSelect={onCreate}>
            <Plus aria-hidden="true" />
            添加孩子
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
