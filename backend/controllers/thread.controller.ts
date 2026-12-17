import type { Request, Response } from 'express';
import { z } from 'zod';
import { BrowserWorkerError, fetchPageContext, type PageContext } from '../utility/browserWorker.js';
import { DeepSeekError } from '../utility/deepseekClient.js';
import { runSaveLoop } from '../utility/graphEngine.js';

const bodySchema = z.object({
  content: z.string().trim().min(1).max(10_000),
  source: z.enum(['thread', 'voice', 'import']).default('thread'),
  url: z.url().max(2048).optional(),
});

export async function postThread(req: Request, res: Response): Promise<void> {
  const body = bodySchema.safeParse(req.body);

  if (!body.success) {
    res.status(400).json({ error: z.prettifyError(body.error) });
    return;
  }

  let web: PageContext | undefined;
  if (body.data.url) {
    try {
      web = await fetchPageContext({ url: body.data.url });
    } catch (err) {
      if (err instanceof BrowserWorkerError) {
        console.error(`web fetch ${err.kind}: ${err.message}`);
        res.status(err.kind === 'fetch' ? 502 : 400).json({ error: err.message });
        return;
      }
      throw err;
    }
  }

  try {
    res.json(await runSaveLoop(req.userId!, body.data.content, body.data.source, web));
  } catch (err) {
    if (err instanceof DeepSeekError) {
      console.error(err.message);
      res.status(502).json({ error: 'The AI request failed. Nothing was saved.' });
      return;
    }
    throw err;
  }
}