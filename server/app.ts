import express, { NextFunction, Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';

export interface ExtractedBankPaymentRow {
  date: string;
  payee: string;
  reference: string;
  paymentMethod: string;
  category: string;
  description: string;
  vatAmount: number;
  amount: number;
  confidenceNote?: string;
}

interface ExtractRequestBody {
  imageBase64?: string;
  mimeType?: string;
  fileName?: string;
}

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

function normalizeIsoDate(rawDate: unknown): string {
  const fallback = new Date().toISOString().split('T')[0];
  const value = String(rawDate || '').trim();
  if (!value) return fallback;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().split('T')[0];
  }
  return fallback;
}

function toSafeNumber(val: unknown): number {
  const cleaned = String(val ?? '')
    .replace(/,/g, '')
    .replace(/[^\d.-]/g, '');
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100) / 100;
}

function formatUpstreamError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err || '');
  let message = raw || 'Failed to extract bank payments from image.';
  let status = 500;

  try {
    const parsed = JSON.parse(raw) as {
      error?: { code?: number; message?: string; status?: string };
    };
    if (parsed?.error?.message) {
      message = parsed.error.message;
      const code = Number(parsed.error.code);
      if (code >= 400 && code < 600) {
        status = code;
      }
    }
  } catch {
    if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED')) {
      status = 403;
    } else if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
      status = 429;
    } else if (raw.includes('503') || raw.includes('UNAVAILABLE') || raw.includes('high demand')) {
      status = 503;
    } else if (raw.includes('504') || raw.includes('DEADLINE_EXCEEDED') || raw.includes('timeout')) {
      status = 504;
    } else if (raw.includes('INVALID_ARGUMENT') || raw.includes('400')) {
      status = 400;
    }
  }

  return { status, message };
}

function stripJsonFences(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith('```')) {
    return trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
  }
  return trimmed;
}

export function createCashbookApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '15mb' }));

  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      storage: 'firebase-firestore',
    });
  });

  app.post('/api/extract-bank-payments', async (req: Request, res: Response) => {
    try {
      const requestedWith = String(req.headers['x-requested-with'] || '');
      if (requestedWith !== 'CashLedger') {
        res.status(403).json({ error: 'Invalid request origin header.' });
        return;
      }

      const body = (req.body || {}) as ExtractRequestBody;
      const rawImage = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
      const rawMime = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : 'image/png';
      const fileName = typeof body.fileName === 'string' ? body.fileName.trim() : 'uploaded-image';

      if (!rawImage) {
        res.status(400).json({ error: 'No image data provided for extraction.' });
        return;
      }

      const normalizedMime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
      if (!ALLOWED_IMAGE_MIME_TYPES.has(normalizedMime)) {
        res.status(400).json({
          error: `Unsupported image format "${rawMime}". Please upload PNG, JPG, or WebP.`,
        });
        return;
      }

      const cleanBase64 = rawImage.includes(',') ? rawImage.split(',')[1] : rawImage;
      if (!cleanBase64) {
        res.status(400).json({ error: 'Uploaded image payload is empty.' });
        return;
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(500).json({
          error: 'GEMINI_API_KEY is not configured in environment secrets.',
        });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const prompt = [
        `Extract all OUTGOING BANK PAYMENT / TRANSFER / DEBIT entries shown in this image (${fileName}).`,
        'This image may be a bank transfer confirmation receipt, bank statement screenshot, mobile banking screenshot, cheque copy, or payment summary table.',
        'Rules:',
        '- Only include outgoing bank payments / debits / transfers paid out (ignore incoming deposits or credits unless clearly marked as a reversal/fee payment).',
        '- Format date strictly as YYYY-MM-DD (if the year is 2 digits like 25 or 26, expand it accurately such as 2025 or 2026; if missing year, infer current/statement year).',
        '- Amount must be a positive number in AED (or the main transaction currency figure shown, excluding currency symbols).',
        '- Extract payee/beneficiary/vendor name, bank transfer reference/UTR/IBAN/cheque number, payment method (e.g. Bank Transfer, Wire, WPS, Card, Cheque, Online Transfer), and concise description.',
        '- Assign the most fitting accounting category (examples: Supplier & Inventory Payment, Buggy Station Rent, Staff Salary & Payroll, Utilities & Telecom, Fuel & Petrol, Repairs & Maintenance, Marketing & Fees, Bank Charges, Owner Drawings, VAT & Government Fees, General Bank Payment).',
        '- Extract VAT amount if explicitly listed, otherwise 0.',
        '- Identify bankAccount if visible (e.g. ADCB, Emirates NBD, Mashreq, Wio Business, Main Bank Account).',
      ].join('\n');

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are a meticulous UAE corporate bookkeeper for Desert Extreme Adventure. Extract structured bank payment entries strictly from what is visible in the image. Never invent amounts.',
        input: [
          {
            type: 'image',
            mime_type: normalizedMime as 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif',
            data: cleanBase64,
          },
          {
            type: 'text',
            text: prompt,
          },
        ],
        generation_config: {
          thinking_level: 'minimal',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              bankAccount: {
                type: 'string',
                description: 'Detected bank name or account label if shown, else "Company Bank Account".',
              },
              summaryNote: {
                type: 'string',
                description: 'Brief 1-sentence summary of what document/statement was read.',
              },
              rows: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    date: {
                      type: 'string',
                      description: 'Payment date formatted as YYYY-MM-DD.',
                    },
                    payee: {
                      type: 'string',
                      description: 'Beneficiary, supplier, or recipient name.',
                    },
                    reference: {
                      type: 'string',
                      description: 'Transaction reference, UTR, or cheque number if present.',
                    },
                    paymentMethod: {
                      type: 'string',
                      description: 'Payment method e.g. Bank Transfer, WPS, Cheque, Online Card.',
                    },
                    category: {
                      type: 'string',
                      description: 'Accounting expense category.',
                    },
                    description: {
                      type: 'string',
                      description: 'Clear payment narration / particulars.',
                    },
                    vatAmount: {
                      type: 'number',
                      description: 'VAT amount in AED if stated, else 0.',
                    },
                    amount: {
                      type: 'number',
                      description: 'Positive payment amount in AED.',
                    },
                    confidenceNote: {
                      type: 'string',
                      description: 'Optional note if any text was blurry or assumed.',
                    },
                  },
                  required: ['date', 'description', 'amount'],
                },
              },
            },
            required: ['rows'],
          },
        },
        store: false,
      });

      const rawText = stripJsonFences(interaction.output_text ?? '{}');
      let parsed: {
        bankAccount?: string;
        summaryNote?: string;
        rows?: Record<string, unknown>[];
      } = {};

      try {
        parsed = JSON.parse(rawText);
      } catch {
        res.status(502).json({
          error: 'Could not parse structured payment rows from the uploaded image. Please try a clearer screenshot.',
        });
        return;
      }

      const rawRows = Array.isArray(parsed.rows) ? parsed.rows : [];
      const rows: ExtractedBankPaymentRow[] = rawRows
        .map((item) => {
          const amount = toSafeNumber(item?.amount);
          const vatAmount = Math.min(amount, toSafeNumber(item?.vatAmount));
          return {
            date: normalizeIsoDate(item?.date),
            payee: String(item?.payee || '').trim().slice(0, 120),
            reference: String(item?.reference || '').trim().slice(0, 80),
            paymentMethod: String(item?.paymentMethod || 'Bank Transfer').trim().slice(0, 60),
            category: String(item?.category || 'General Bank Payment').trim().slice(0, 120),
            description: String(item?.description || item?.payee || 'Bank Payment').trim().slice(0, 300),
            vatAmount,
            amount,
            confidenceNote: item?.confidenceNote ? String(item.confidenceNote).trim().slice(0, 140) : undefined,
          };
        })
        .filter((row) => row.amount > 0);

      res.json({
        bankAccount: String(parsed.bankAccount || 'Company Bank Account').trim().slice(0, 120),
        summaryNote: String(parsed.summaryNote || '').trim(),
        rows,
      });
    } catch (err) {
      const { status, message } = formatUpstreamError(err);
      console.error('Error in /api/extract-bank-payments:', err);
      res.status(status).json({ error: message });
    }
  });

  // Always return JSON for Express body-parser / unexpected API errors
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (!req.path?.startsWith('/api/')) {
      next(err);
      return;
    }
    const maybeErr = err as { type?: string; status?: number; message?: string };
    if (maybeErr?.type === 'entity.too.large' || maybeErr?.status === 413) {
      res.status(413).json({
        error: 'The uploaded screenshot is too large. Please try a smaller or cropped image.',
      });
      return;
    }
    if (maybeErr?.type === 'entity.parse.failed') {
      res.status(400).json({
        error: 'Invalid request body sent to server.',
      });
      return;
    }
    console.error('Unhandled API error:', err);
    res.status(maybeErr?.status && maybeErr.status >= 400 ? maybeErr.status : 500).json({
      error: maybeErr?.message || 'Unexpected server error occurred.',
    });
  });

  return app;
}
