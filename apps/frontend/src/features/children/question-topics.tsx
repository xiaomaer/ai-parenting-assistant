import {
  Blocks,
  Flower2,
  HeartHandshake,
  MessagesSquare,
  Sun,
} from 'lucide-react';
import { Button } from '@/components/ui/button';

const topics = [
  {
    label: '日常照护',
    icon: Sun,
    prompt: '天气变凉了，带宝宝出门可以怎么安排穿衣？',
  },
  {
    label: '发展与陪伴',
    icon: Blocks,
    prompt: '在家可以和 18 个月的宝宝玩什么？希望材料简单、十分钟左右。',
  },
  {
    label: '亲子沟通',
    icon: MessagesSquare,
    prompt: '每次提醒孩子收玩具，他都会发脾气，我可以怎么说？',
  },
  {
    label: '情绪与社交',
    icon: HeartHandshake,
    prompt: '每天入园分别时孩子都会哭，我想整理一下最近发生的情况。',
  },
  {
    label: '父母成长',
    icon: Flower2,
    prompt: '我刚刚忍不住对孩子发火了，想先理清自己的感受，也想和他好好沟通。',
  },
];

export function QuestionTopics({
  disabled,
  onChoose,
}: {
  disabled: boolean;
  onChoose: (prompt: string) => void;
}) {
  return (
    <section
      className="mt-7 text-center sm:mt-8"
      aria-labelledby="question-topics-heading"
    >
      <h2
        id="question-topics-heading"
        className="text-xs font-normal text-muted-foreground"
      >
        不知道从哪里开始？试试这些话题
      </h2>
      <div className="mt-3.5 flex flex-wrap justify-center gap-2">
        {topics.map(({ label, icon: Icon, prompt }) => (
          <Button
            key={label}
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() => onChoose(prompt)}
          >
            <Icon aria-hidden="true" className="text-primary" />
            {label}
          </Button>
        ))}
      </div>
    </section>
  );
}
