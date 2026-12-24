import express from 'express';
import cors from 'cors';
import { env } from './config/env.js';
import brainRoutes from './routes/brain.routes.js';
import healthRoutes from './routes/health.routes.js';
import proactiveRoutes, { proactiveWebhookRouter } from './routes/proactive.routes.js';
import pushRoutes from './routes/push.routes.js';
import threadRoutes from './routes/thread.routes.js';
import { errorHandler } from './utility/errorHandler.js';
import { mcpRouter } from './utility/mcpServer.js';

const app = express();

// MCP and OAuth discovery go first: they set their own CORS headers, and the MCP
// handler must read the raw body before express.json() can consume it.
app.use(mcpRouter);

// The browser sends Origin without a trailing slash, so the allowed value must match exactly.
const allowedOrigin = env.frontendUrl.replace(/\/+$/, '');

app.use(cors({ origin: allowedOrigin, credentials: true }));
// The QStash webhook needs the raw body for signature checks, so it goes before express.json().
app.use(proactiveWebhookRouter);
app.use(express.json({ limit: '1mb' }));
app.use(healthRoutes);
app.use(threadRoutes);
app.use(brainRoutes);
app.use(pushRoutes);
app.use(proactiveRoutes);
app.use(errorHandler);

// Vercel serves this default export. Locally, server.ts calls listen().
export default app;