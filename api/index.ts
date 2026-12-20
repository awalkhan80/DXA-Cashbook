import { createCashbookApp } from '../server/app';
import type { Request, Response } from 'express';

const app = createCashbookApp();

export default function handler(req: Request, res: Response) {
  try {
    return app(req, res);
  } catch (err) {
    console.error('Serverless handler error:', err);
    if (!res.headersSent) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Server error occurred.',
      });
    }
  }
}
