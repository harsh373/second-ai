import { pool } from '../config/db.js';
import { env } from '../config/env.js';
import { embedNodeLiteral } from '../utility/embeddingClient.js';

const PACE_MS = 150; // stay under free-tier rate limits

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Row {
  id: string;
  node_type: string;
  title: string;
  summary: string;
}

async function main(): Promise<void> {
  if (!env.embeddingApiKey) {
    console.error('EMBEDDING_API_KEY is not set in backend/.env. Nothing was embedded.');
    process.exitCode = 1;
    return;
  }

  const { rows } = await pool.query<Row>(
    `SELECT id, node_type, title, summary
       FROM graph_nodes
      WHERE expired_at IS NULL AND embedding IS NULL
      ORDER BY created_at`,
  );

  const result = { total: rows.length, updated: 0, failed: 0 };

  for (const row of rows) {
    const literal = await embedNodeLiteral(row);
    if (literal) {
      await pool.query(
        `UPDATE graph_nodes SET embedding = $2::vector WHERE id = $1 AND embedding IS NULL`,
        [row.id, literal],
      );
      result.updated++;
    } else {
      result.failed++;
    }
    await sleep(PACE_MS);
  }

  console.log(result);
  if (result.failed > 0) {
    console.log('Some nodes failed. Run `npm run backfill:embeddings` again, it only retries the missing ones.');
  }
}

main()
  .catch((err) => {
    console.error('Backfill failed:', err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());