import { z } from 'zod';
import { callDeepSeekJSON } from './deepseekClient.js';
import { SECOND_SYSTEM_PROMPT } from './prompt.js';

const brainDump = `ok so internship applications, I keep saying they're my top priority
but I spent all weekend redesigning my portfolio colours lol. Rahul needs the API docs
by Friday, I promised. DBMS assignment due tomorrow and I haven't opened it.
Also I want to sleep before 1am, I said that last month too. Should I just start a new side project?`;

const normalize = (s: string) => s.replace(/\s+/g, ' ').toLowerCase();

const schema = z.object({
  priority_order: z.array(z.string().min(1)).min(1),
  pushback_question: z.string().min(1),
  extracted_nodes: z
    .array(
      z.object({
        node_type: z.enum([
          'person',
          'active_thread',
          'rule',
          'preference',
          'outcome',
          'standing_order',
        ]),
        title: z.string().min(1),
        summary: z.string().min(1),
        // A receipt is worthless if the quote is invented, so reject those.
        source_quote: z
          .string()
          .min(1)
          .refine((q) => normalize(brainDump).includes(normalize(q)), {
            message: 'source_quote must be copied exactly from the user message',
          }),
      }),
    )
    .min(1),
});

async function main(): Promise<void> {
  const result = await callDeepSeekJSON({
    system: SECOND_SYSTEM_PROMPT,
    user: brainDump,
    schema,
  });
  console.log(JSON.stringify(result, null, 2));
  console.log('PASS: Level 1.2');
}

main().catch((err) => {
  console.error('FAIL:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});