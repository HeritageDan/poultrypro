# PoultryPro
Broiler farm management, profit reporting and selling-price decision support. Currency: FCFA (XAF). Language: English (French planned).

## Setup
1. Create a Supabase project (Authentication > Providers: Email is enough).
2. In the SQL editor run, in order, every file in `supabase/migrations/` (`001` to `007`).
3. Copy `.env.example` to `.env` and set the two variables below.
4. `npm install`, then `npm run dev`. Sign up, name your farm, and optionally create the sample farm in Settings.

## Environment variables
| Name | Purpose |
|---|---|
| `VITE_SUPABASE_URL` | Your Supabase project URL (Project Settings > API) |
| `VITE_SUPABASE_ANON_KEY` | Public anon key. Safe in the browser: Row Level Security protects the data |

Never put the `service_role` key in this app.

## Commands
- `npm run dev` / `npm run build` (typecheck + production build)
- `npm test`: unit tests for the financial, pricing, reporting, analytics and health logic (`src/lib`, `tests/`)
- `pip install pgserver && python supabase/tests/db_tests.py`: applies every migration to a throwaway PostgreSQL and checks isolation between farms, roles, money rules, reports and the sample farm. It stubs Supabase's `auth` schema.

## Structure
- `supabase/migrations`: schema, row-level security, triggers and functions
- `src/lib/finance`: pure, tested calculations (population, mortality, FCR, costs, sales, break-even, pricing engine, health dates)
- `src/lib/analytics.ts`: one calculation shared by dashboard, comparison and data reports; `reports.ts`/`reportPdf.ts` for the end-of-batch report
- `src/pages`: one screen per menu item

## Rules the system enforces
- **No double counting:** chicks are an expense created with the batch. Feed and Inventory items are costed to a batch when used. Capital items are depreciated by days in use. Do not also enter feed or tracked inventory as expenses.
- **Money records are append-only:** sales, sale lines and payments cannot be edited or deleted. Fix mistakes by cancelling the sale (owner/manager), which records a refund.
- **Birds:** you cannot sell more birds than are available; reserved birds are held back but are not revenue.
- **Roles:** workers record data; only owners/managers delete financial rows, cancel sales and approve prices; only owners manage the team.
- **Prices:** the engine only recommends. It uses market prices and demand you enter, flags anything below break-even, and the app never changes a sales price itself.
- **Health:** the app never recommends medicines or doses. Medication withdrawal periods you enter warn on the Health page and must be confirmed on a sale.
- **Sample farm:** a separate farm flagged as sample data; deleting it cannot touch your real farm.

## Known limits
- Editing an old daily record does not recalculate later opening populations.
- Data reports read all of a farm's rows in pages of 1,000; very large farms may need database summaries.
- Saved end-of-batch reports are calculated in the browser from facts supplied by the database.
- Adding a team member requires them to have an account already (the app has no email invitations).
