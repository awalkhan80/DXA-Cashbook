import 'dotenv/config';
import express, { Request, Response } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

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

function normalizeIsoDate(rawDate: unknown): string {
  const fallback = new Date().toISOString().split('T')[0];
  const value = String(rawDate || '').trim();
  if (!value) return fallback;

  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value;
  }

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

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.post('/api/extract-bank-payments', async (req: Request, res: Response) => {
    try {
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

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: normalizedMime,
                data: cleanBase64,
              },
            },
            { text: prompt },
          ],
        },
        config: {
          systemInstruction:
            'You are a meticulous UAE corporate bookkeeper for Desert Extreme Adventure. Extract structured bank payment entries strictly from what is visible in the image. Never invent amounts.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              bankAccount: {
                type: Type.STRING,
                description: 'Detected bank name or account label if shown, else "Company Bank Account".',
              },
              summaryNote: {
                type: Type.STRING,
                description: 'Brief 1-sentence summary of what document/statement was read.',
              },
              rows: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    date: {
                      type: Type.STRING,
                      description: 'Payment date formatted as YYYY-MM-DD.',
                    },
                    payee: {
                      type: Type.STRING,
                      description: 'Beneficiary, supplier, or recipient name.',
                    },
                    reference: {
                      type: Type.STRING,
                      description: 'Transaction reference, UTR, or cheque number if present.',
                    },
                    paymentMethod: {
                      type: Type.STRING,
                      description: 'Payment method e.g. Bank Transfer, WPS, Cheque, Online Card.',
                    },
                    category: {
                      type: Type.STRING,
                      description: 'Accounting expense category.',
                    },
                    description: {
                      type: Type.STRING,
                      description: 'Clear payment narration / particulars.',
                    },
                    vatAmount: {
                      type: Type.NUMBER,
                      description: 'VAT amount in AED if stated, else 0.',
                    },
                    amount: {
                      type: Type.NUMBER,
                      description: 'Positive payment amount in AED.',
                    },
                    confidenceNote: {
                      type: Type.STRING,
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
      });

      const rawText = (response.text ?? '{}').trim();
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
      const message =
        err instanceof Error ? err.message : 'Failed to extract bank payments from image.';
      console.error('Error in /api/extract-bank-payments:', err);
      res.status(500).json({ error: message });
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
        ws: {
          server: httpServer,
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get(/^(?!\/api\/).*/, (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`CashLedger Pro server running on http://0.0.0.0:${PORT}`);
  });
}

void createApp();
