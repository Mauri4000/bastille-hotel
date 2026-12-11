# Bastille Hotel — Management System

Web application used in production to run **Bastille Hotel** (Sucre, Bolivia): a public website with room availability and booking, plus an internal admin panel for reservations, cash, reports and daily operations.

**Stack:** React · TypeScript · Vite · Tailwind CSS · Supabase (PostgreSQL, Auth, Row Level Security) · Vercel

> The end-to-end test suite (Playwright + Cucumber.js + GitHub Actions) lives in its own repository: [playwright-bastille-hotel](https://github.com/Mauri4000/playwright-bastille-hotel).

## Features

**Public site**
- Rooms, gallery and live availability
- Booking request form with WhatsApp contact
- Multi-language (Spanish, English, French)

**Admin panel**
- **Calendar:** room occupancy by day, reservations, check-in / check-out, room changes, payments and guest data
- **Income & expenses:** several cash boxes, running balance and balance snapshots
- **Daily reports:** guest registry export for the authorities (PDF / Excel)
- **Operations:** cleaning log, shift handover, banknote log, minibar/stock (vitrina), guest database
- **Activity log** of who changed what (admin only)
- **Roles:** `admin` and `recepcion`, enforced with RLS policies in the database

## Architecture

```
src/
  admin/
    components/   shared UI (CustomSelect, DatePicker, TimePicker, layout)
    contexts/     AuthContext (profile and role)
    pages/        one page per module (Calendar, Transactions, Reports, ...)
  components/     public site components
  pages/          public site pages
  i18n/           translations (es / en / fr)
  lib/            Supabase client, activity logging
supabase/         SQL: schema, RLS policies, indexes, migrations
```

- Database schema, triggers, indexes and RLS policies are versioned as SQL files in `supabase/`.
- Every new table ships with its RLS policies and `GRANT` statements in the same SQL block.
- Secrets are never committed: configuration comes from environment variables.

## Getting started

Requirements: Node.js 20+ and a Supabase project.

```bash
git clone https://github.com/Mauri4000/bastille-hotel.git
cd bastille-hotel
npm install

npm run dev
```

Create a `.env.local` file in the project root with your Supabase project values (never commit it):

```
VITE_SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_ANON_KEY
```

To create the database, run `supabase/schema.sql` in the Supabase SQL Editor, then the other files in `supabase/` as needed. Create users in Authentication and set their role in the `profiles` table.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the dev server |
| `npm run build` | Type-check and build for production |
| `npm run lint` | Run ESLint |

## Deployment

Deployed on Vercel from GitHub. Set the same variables as in `.env.example` in the Vercel project settings.

## Author

Mauricio Davalos — QA Engineer / test automation · [GitHub](https://github.com/Mauri4000) · [LinkedIn](https://linkedin.com/in/mauriciodavalos-1ba79012a)
