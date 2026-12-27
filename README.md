# CREDORA — Agentic AI Debt Collections Platform

**One shared, auditable recovery workspace for every collections role.**

![React](https://img.shields.io/badge/React-UI-61DAFB?logo=react&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-build-646CFF?logo=vite&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-data-3FCF8E?logo=supabase&logoColor=white)
![Vercel](https://img.shields.io/badge/Vercel-deploy-000000?logo=vercel&logoColor=white)
![Quasar 5.0](https://img.shields.io/badge/Quasar-5.0-7C3AED)

**Live demo:** [credora-phi.vercel.app](https://credora-phi.vercel.app/) · **Repository:** [palsulearavapsit/credora](https://github.com/palsulearavapsit/credora)

## Problem & Solution

For the **Quasar 5.0 Hackathon** challenge **PS01: Recover-IQ (FinTech)**, Credora demonstrates how collections teams can replace fragmented spreadsheets and handoffs with one shared, auditable case record. Field Agents capture visits and borrower notes; Managers review exceptions and contact policies; Executives see portfolio, regional sentiment, and activity outcomes. Updates to a case are reflected across the role views.

## Multi-Agent Architecture

The “agents” are named application routines implemented in `src/agents/orchestrator.js` and `src/App.jsx`. They use deterministic rules and demo actions; this repository does not include an LLM agent service. Running the autonomous cycle scores and allocates cases. It does **not** automatically send messages or create payment transactions.

| Implemented agent | Responsibilities | Tools / actions | Guardrails |
|---|---|---|---|
| **Intake & Default Classifier Agent** | Ingest overdue rows, classify defaults, and isolate duplicates. | `ingestBatch`; CSV/JSON upload or sample batch; configurable missed-EMI threshold. | Requires a loan account ID; deduplicates by account ID; rejects invalid input and duplicate records. |
| **Risk & Sentiment Agent** | Calculate an explainable risk score and classify case sentiment. | `scoreCase`, `classifySentiment`; factors include DPD, missed EMIs, amount, contact outcomes, broken PTPs, and note sentiment. | Weighted rules; risk score is capped at 100. |
| **Channel & Allocation Agent** | Route cases to digital self-cure or a field visit and balance field assignments. | `assignChannel`, `rebalanceAssignments`; PIN-code preference, DPD bucket, and workload balancing; manager reassignment. | Field routing for risk score ≥65 or DPD ≥45; preserves the existing case ID. |
| **Compliance & Guardrail Agent** | Apply contact window, quiet-hours, dispute, closed-case, and nudge-frequency checks. | `isContactAllowed`; configurable contact start/end and maximum nudges per rolling 24 hours; quiet-hours demo toggle. | Blocks disallowed contacts before simulated dispatch; defaults are 08:00–20:00 and 2 nudges per 24 hours. |
| **Field Contact Agent** | Record a borrower call attempt. | `log_borrower_call` action in the case view. | Contact guardrails are checked first; call logging is simulated, not a phone integration. |
| **Nudge & Negotiation Agent** | Create localized reminder copy and track promises to pay (PTPs). | `makeNudgeCopy`; WhatsApp/SMS/Email selection; add PTP or simulate a broken PTP. | Contact checks apply; a PTP is recorded as an intent, not a payment; paid cases cannot receive a new PTP. |
| **Field Activity Agent** | Record timestamped field check-ins. | Browser Geolocation API; offline visit queue and replay. | Paid cases cannot receive a new visit; fallback coordinates are labeled as demo GPS; visit sync uses an idempotency key. |
| **Borrower Note & Sentiment Agent** | Preserve a borrower statement and derive a reason, sentiment, and optional promised date. | Typed notes or browser speech recognition; `inferBorrowerNote`; updates risk factors. | Original transcript is retained; speech recognition can be unavailable; derived tags do not replace the statement. |
| **Payment Confirmation Agent** | Create a pending payment intent and process the demo confirmation step. | `create_payment_intent`; `simulateWebhook`; `verify_gateway_webhook`. | A case stays open while payment is pending; duplicate intents and stale callbacks are blocked; only confirmation marks a case paid. |
| **Escalation & Learning Loop Agent** | Escalate a broken PTP, attach a dispute-review route, and update risk. | `detect_broken_ptp_and_escalate`; marks active PTPs broken and raises the broken-PTP risk factor. | Does not close the case; paid cases remain closed. “Learning loop” means rule-based case updates, not model training. |
| **Offline Sync Agent** | Queue local mutations and replay them when Supabase is available. | `enqueueMutation`, `replayMutation`; ordered queue replay. | Stable idempotency keys help prevent duplicate inserts; failed and subsequent mutations remain queued. |

```text
Ingest & Deduplicate → Risk & Sentiment Scoring → Allocation
  → Compliance Guardrails → Nudge / PTP → Escalation & Learning Loop
```

In the UI, the compliance check runs when a contact is requested. The cycle’s quiet-hours trace records a block scenario; it does not dispatch an outbound message.

## Key Features

- **Shared data and local fallback:** Supabase stores shared cases and listens for Realtime changes on `cases`, `audit_logs`, and `payment_events`. The app persists a local `localStorage` cache and queues mutations during offline mode or write failures. Without valid Supabase environment variables, it runs from seeded browser-local data without remote sync.
- **Role views and masked PII:** The role selector exposes `Agent`, `Level-1 Manager`, `Level-2 Manager`, and `Executive`. The Agent demo view is scoped to Nitin Shah’s assignments; Agent and Level-2 Manager views mask account IDs, while phone numbers are masked in case details. These are UI behaviors, not server-enforced authorization.
- **Multilingual borrower notes:** Type or use the browser Web Speech API for voice-to-text in English, Hindi, or Marathi. If speech recognition is not supported or available, users can type the note instead.
- **GPS field check-in:** Uses browser geolocation when available. If permission or API access is unavailable, the demo records clearly labeled fallback coordinates. Offline visits are queued and synced using idempotency keys.
- **Payment confirmation gate:** A payment starts as `Pending Gateway Confirmation`; the case is not closed until the simulated webhook confirmation changes its status to confirmed.
- **Portfolio and activity views:** Sentiment is aggregated by city and state. The leaderboard is computed from case events (verified recoveries, visits, and kept PTPs), rather than static scores.
- **Audit and policy controls:** The trace records reasoning, guardrail, action, and timestamp. Supabase’s schema prevents updates and deletes to `audit_logs`. Managers can change the missed-EMI default threshold, allowed contact hours, and maximum nudges per rolling 24 hours.

## Tech Stack & Project Structure

React, Vite, `@supabase/supabase-js`, and `lucide-react`; Supabase is optional for local fallback mode.

```text
src/
├── agents/
│   └── orchestrator.js
├── components/
│   ├── AgentTracePanel.jsx
│   ├── CaseDrawer.jsx
│   ├── DashboardView.jsx
│   └── SentimentView.jsx
├── data/
│   └── seedCases.js
├── lib/
│   ├── caseRepository.js
│   └── supabase.js
├── App.jsx
├── main.jsx
└── styles.css
supabase/
├── schema.sql
└── seed.sql
```

## Quick Start (Local Development)

Requirements: Node.js and npm.

```bash
npm install
cp .env.example .env
```

Set these values in `.env` to connect a Supabase project:

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
```

Both variables may be left unset for **Local Fallback** mode; the app uses its seeded cases and browser `localStorage` without a shared database.

```bash
npm run dev
npm run build
```

The available package scripts are `dev`, `build`, and `preview` (`npm run preview` serves the built Vite app locally).

## Supabase Setup

1. Create a Supabase project and run [`supabase/schema.sql`](supabase/schema.sql) in the SQL Editor to create the tables, triggers, and prototype RLS policies.
2. Run [`supabase/seed.sql`](supabase/seed.sql) to add the demo cases and default rules. The seed uses conflict handling, so existing account IDs are not inserted again.
3. In **Database → Publications**, enable Realtime replication for `cases`, `audit_logs`, and `payment_events` in the `supabase_realtime` publication. Add the project URL and anon key to `.env`.

The SQL file explicitly grants broad demo access to the anon role. See [Prototype Limitations & Security Notes](#prototype-limitations--security-notes) before using any real data.

## Deployment

1. Import the repository into Vercel and select the **Vite** framework preset.
2. Use `npm run build` as the build command and `dist` as the output directory.
3. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as Vercel environment variables if using Supabase. Deploy; [`vercel.json`](vercel.json) rewrites application routes to `index.html`.

## 90-Second Judge Demo Flow

1. **Autonomous Cycle:** From the Overview, select **Run Autonomous Cycle** and show the updated risk scores, assignments, and agent trace.
2. **Quiet Hours Block:** Turn on **Simulate Quiet Hours**, open a case, and request a nudge. Show the Compliance & Guardrail trace explaining that it was blocked before dispatch.
3. **Multilingual Voice Note & Sentiment:** Open a Hindi- or Marathi-language case, select the note language, and try **Voice to text**. Save the captured or typed statement; show its timestamp, inferred sentiment, and updated risk. If the browser lacks speech recognition, type the note.
4. **Broken PTP Learning Loop:** In the case drawer, select **Simulate broken PTP**. Show the escalation, dispute-review route, and risk update in the trace.
5. **Pending-to-Confirmed Payment Gate:** On a different unpaid case, create a payment link or capture. Show that it remains pending, then select **Simulate Gateway Webhook Confirm** and show the confirmed receipt and closed case.

## Prototype Limitations & Security Notes

- Messaging, calls, payment capture, payment links, and gateway/webhook confirmation are **simulated**. No live messaging provider, telephony service, payment processor, or webhook endpoint is integrated.
- Speech recognition and GPS rely on browser APIs and permissions. Speech falls back to typed notes; GPS can use labeled demo coordinates.
- The included anon RLS policies intentionally allow broad access for a hackathon demo. The role selector, case filtering, and PII masking run in the client and are **not authentication or authorization**.
- Do not use the included policies, UI masking, seeded sample data, or this prototype with real borrower PII. A production system would need authenticated users, server-enforced authorization, appropriately restrictive policies, and production-grade integrations.
- Risk, sentiment, contact copy, and escalation are rule-based demonstrations. The “learning loop” does not train or update a machine-learning model.

## Team

**Team Bitrangers** — Arav Palsule, Tanishq Shelar, Harsh Patil, and Vedant Sawant  
Vasantdada Patil Pratishthan's College of Engineering & Visual Arts · **Quasar 5.0**
