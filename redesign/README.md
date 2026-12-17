# CashLedger redesign (Unslop)

Static redesign preview of https://dxacashbook.vercel.app/ — CashLedger Pro,
the DXA double-entry cashbook for Ticket Counter and Supermarket registers.

**This folder does not change the live app.** It is a self-contained
`index.html` (no build step, no external assets) that mirrors the app's
screens with sample data, so the new look can be reviewed before porting it
into the React codebase. Open `index.html` in a browser to view it.

## Direction

A dispatch-desk ledger: cream paper (`#FAF6F0`), ink navy (`#0B1E33`),
one rust accent (`#C2410C`, the DXA brand colour). Chrome stays quiet;
the numbers carry the colour — green for receipts, red for payments, both
toned down to sit in the palette. Tabular figures everywhere, one format.

## What changed vs the live app

Audit findings in the current UI: uppercase tracked labels throughout
(136 uses), five competing accent colours (emerald/rose/amber/indigo/sky
in many shades), dark slate panels mixed with light ones, pill shapes,
glow/blur effects, and no shared spacing rhythm.

The redesign applies the nine Unslop passes
(https://heydamir.design/unslop, CC BY 4.0):

1. **Spacing** — 4px grid, equal rows/cards share padding, nav rows one height.
2. **Colour** — one tinted neutral ramp, three text roles, rust as the only
   accent; green/red kept only as receipt/payment meaning.
3. **Icons** — one line-icon set, 16px, 1.5 stroke, no emoji, no coloured tiles.
4. **Copy** — sentence case, plain labels ("New transaction", "Posted",
   "Pending sync"), no hype, no exclamation marks.
5. **Type** — Plus Jakarta Sans (already the DXA brand face), weights
   400–600, hierarchy from size and colour, tabular numbers.
6. **Layout** — quiet navy sidebar with grouped nav, register balances as
   three cards with the combined total leading, one chart with one accent.
7. **Details** — nested radii (8px controls, 14px cards), hairline borders,
   status as quiet dotted tags, today's tally as a ruled ledger list with a
   dashed "double-entry check · balanced" stamp.
8. **Visuals** — no decorative filler; the 14-day cash-flow chart is the
   one rich element.
9. **Motion** — one short entrance, 160ms hovers, no pulsing/looping,
   `prefers-reduced-motion` respected.

All existing screens and navigation are preserved: Dashboard, Ticket
Counter, Supermarket, All Transactions, Master Excel Sheet, Staff Payroll,
Counter Sales, Chart of Accounts, Bank Payments, Bank & Collections,
Expenses (VAT), Comprehensive Report, Combined Expense Report, Physical
Cash Tally, Excel vs Database Sync, Audit & Tests, Help & Tutorial.
Dashboard and Cashbook are built out in full; the remaining views inherit
the same shell, type, colour and table system when ported.

## Porting into the React app

- Tokens are CSS variables at the top of `index.html` — map them to
  Tailwind theme values or keep as variables in `src/index.css`.
- Sidebar, cards, table, tags, toolbar and modal are plain HTML/CSS with
  class names that translate directly to components.
- Figures in the preview are sample data only.
