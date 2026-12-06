import serverless from 'serverless-http';
import { createApiApp } from './app.ts';

const app = createApiApp({ serverless: true });

export const handler = serverless(app, {
  binary: [
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/octet-stream',
  ],
});
