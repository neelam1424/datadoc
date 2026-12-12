# DataDoc — Data Autopsy

**When data breaks, DataDoc finds it, traces it and explains why, using PostgreSQL itself.**

[![Live demo](https://img.shields.io/badge/live%20demo-datadoc--ylo1.onrender.com-4f46e5)](https://datadoc-ylo1.onrender.com)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-18-336791?logo=postgresql&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-Python%203.9-009688?logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React-18%20%2B%20TypeScript-61dafb?logo=react&logoColor=black)
![Docker](https://img.shields.io/badge/Docker-ready-2496ed?logo=docker&logoColor=white)

> **Live demo:** https://datadoc-ylo1.onrender.com
> It runs on a free tier, so the first visit after a quiet period can take up to a minute while the server wakes up.

---

## Contents

1. [The story](#the-story)
2. [Try it yourself](#try-it-yourself)
3. [How to run it](#how-to-run-it)
4. [Data engineering concepts](#data-engineering-concepts)
5. [Technical reference](#technical-reference)

---

## The story

### A report nobody can trust

Olist is a Brazilian e-commerce marketplace. Its public dataset holds about **100,000 orders** placed between 2016 and 2018, along with the customers, items, payments, products and sellers behind them.

Picture the analyst who owns the revenue dashboard. One morning the numbers look wrong. Is it a real business drop? A duplicated batch? Payments pointing to orders that no longer exist? Usually the answer takes hours of ad-hoc queries, and nobody can say which other reports are affected.

**DataDoc was built to answer those questions systematically.** It is a data quality monitoring and root-cause investigation platform, and almost all of its logic lives inside the database.

### Chapter 1: The data lands

The raw CSV files are streamed into PostgreSQL with `COPY`, into a **`raw`** schema where every column is plain `TEXT`. Nothing is rejected at this stage. The raw layer is a faithful copy of what the source sent, so problems can always be traced back to the original record.

### Chapter 2: The data gets cleaned

A transformation step builds the **`core`** schema from `raw`. Values are trimmed, empty strings become `NULL`, text becomes proper timestamps and numbers, and state codes are normalised. `core` enforces **primary keys, foreign keys and `CHECK` constraints**, so a price can never be negative and an order item can never point to a missing order.

Records that fail basic checks, such as an order with no `order_id`, are not silently dropped. They are **quarantined** in `monitoring.rejected_records` as JSONB, together with the reason they were rejected.

### Chapter 3: The data becomes useful

On top of `core`, the **`analytics`** schema provides business views: an order summary, daily KPIs (orders, delivered and canceled counts, revenue, average order value) and a **materialized view** of monthly revenue. These views power the Business Analytics page.

### Chapter 4: Can we trust it?

Cleaning is not the same as correctness. So DataDoc defines **data contracts**: declarative rules stored as rows in the database, not hard-coded in scripts.

- Every order has an `order_id` and a `customer_id` (**NOT NULL**).
- `order_id` appears only once (**UNIQUE**).
- `order_status` is one of the known statuses (**ACCEPTED VALUES**).
- Every order's customer actually exists (**FOREIGN KEY**).

A PL/pgSQL rule engine evaluates each rule. It records the run, stores every offending record as a violation, and calculates a **quality score** for the contract. A trigger writes every status change to an **audit trail**.

### Chapter 5: Something breaks

Now suppose a batch is loaded twice and two orders share one ID, or a customer record goes missing.

The next check run catches it. The rule fails, and the exact rows involved are stored as evidence. For numbers that should stay stable, such as a table's row count, DataDoc keeps a **statistical baseline** and flags any observation more than three standard deviations away (`|z| > 3`) as an **anomaly**.

### Chapter 6: Who is affected?

A failure in one table rarely stays there. DataDoc stores the **lineage** of every dataset: `raw.orders` feeds `core.orders`, which feeds `analytics.order_summary`, which feeds the daily KPIs. Recursive SQL walks this graph to show the **downstream impact** of a failure, meaning every view and report that may now be wrong.

### Chapter 7: Why did it happen?

Detection says *what* broke. Investigation says *why*. DataDoc's **root-cause engine** opens an investigation case and runs a diagnostic for that kind of failure. Each diagnostic tests competing **hypotheses**, such as "a duplicate load" versus "a key collision", and marks each one **supported**, **rejected** or **inconclusive**, attaching JSONB **evidence** to every conclusion. The result is a complete case report that can be downloaded as JSON or PDF.

### Chapter 8: Explaining it to people

All of this is presented in a **read-only web dashboard**: every check with its latest status, the violations and the SQL behind them, an interactive lineage graph, and each investigation told as a step-by-step story.

An optional **AI Data Doctor** explains results in plain language. It receives only the stored evidence, cites it (for example `run:34`), separates facts from interpretation, and never runs anything. The public demo uses a clearly labelled demo mode instead of a real AI model.

### Chapter 9: See it happen live

Reading about a failure is not the same as watching one. The **Demo Lab** injects a real fault (a missing customer, a duplicate order or an orphan payment) into an **isolated copy** of the database. You watch DataDoc detect it, investigate it and show the evidence, then you **fix it and verify** that the same check passes again. One click resets the copy. The real data is never touched.

---

## Try it yourself

Open the **[live demo](https://datadoc-ylo1.onrender.com)** and follow the story:

| Step | Where | What to look at |
|---|---|---|
| 1 | **Overview** | The raw → core → analytics flow, then the **Dataset Quality Checks** table. Click any check to see its SQL logic, its violations and its history. |
| 2 | **Overview → lineage graph** | Click a dataset to see what it depends on and what depends on it. |
| 3 | **Investigations** | Open a case and read it top to bottom: what failed, the hypotheses tested, the evidence and the downstream impact. Download the PDF report. |
| 4 | **Demo Lab** | Choose **Duplicate Order**, click **Inject error**, follow the detection and evidence, then click **Apply fix and re-check** and watch the check pass again. Finish with **Reset demo data**. |
| 5 | **Business Analytics** | Revenue and order trends from the analytics views and the materialized view. |

---

## How to run it

### Prerequisites

- Docker and Docker Compose
- Python 3.9+
- Node.js 20+
- The Olist CSV files (see [Dataset](#dataset)) in `data/raw/`

### 1. Start PostgreSQL

Create a `.env` file in the project root:

```env
POSTGRES_DB=datadoc
POSTGRES_USER=datadoc_admin
POSTGRES_PASSWORD=<choose-a-password>
POSTGRES_PORT=5434
```

```bash
docker compose up -d          # starts "datadoc-postgres" on 127.0.0.1:5434
docker ps                     # wait until it shows (healthy)
```

### 2. Build the database and load the data

Run the SQL scripts in `database/` in file-name order. Load the CSVs once the raw and core tables exist:

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python -m pipelines.ingest_raw      # streams data/raw/*.csv into raw.* with COPY
```

### 3. Start the backend

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt -r requirements-dashboard.txt
cp .env.example .env                          # then set DATABASE_URL
.venv/bin/uvicorn dashboard.main:app --host 127.0.0.1 --port 8001 --reload
.venv/bin/uvicorn demo_lab.main:app  --host 127.0.0.1 --port 8002 --reload   # Demo Lab (optional)
```

- Health check: http://127.0.0.1:8001/api/health
- Interactive API docs: http://127.0.0.1:8001/docs

### 4. Start the frontend

```bash
cd frontend
npm install
npm run dev                                   # http://127.0.0.1:5173
```

The development server proxies `/api` to port 8001 and `/demo-api` to port 8002.

### 5. Run the tests

```bash
cd backend  && .venv/bin/python -m pytest tests_dashboard -q   # 100 tests
cd backend  && .venv/bin/python -m pytest tests_demo -q        # 27 tests (live ones need datadoc_demo)
cd frontend && npm test                                        # 28 tests
```

---

## Data engineering concepts

| Concept | How DataDoc applies it | Where |
|---|---|---|
| **Layered architecture (raw → core → analytics)** | Data moves through landing, cleaned and serving layers, each in its own schema with a clear contract. This is the same idea as bronze/silver/gold in a medallion architecture. | `raw`, `core`, `analytics` schemas |
| **Batch ingestion** | CSV files are streamed in chunks with PostgreSQL `COPY`, the fastest bulk-load path, after a `TRUNCATE` for a clean full reload. | `pipelines/ingest_raw.py` |
| **Schema-on-read landing zone** | Every raw column is `TEXT`, so a malformed source value can never block ingestion. Typing happens later, where it can be validated. | `raw.*` tables |
| **ELT transformation** | Data is loaded first, then transformed inside the database with SQL: trimming, `NULLIF`, type casting and normalisation. | raw-to-core SQL script |
| **Idempotent, atomic loads** | The raw → core step runs in one transaction with `TRUNCATE` and `INSERT … ON CONFLICT DO NOTHING`, so a re-run gives the same result and a failure leaves nothing half-loaded. | raw-to-core SQL script |
| **Data quarantine (dead-letter records)** | Rows that fail basic checks are kept with their reason as JSONB instead of being silently dropped. | `monitoring.rejected_records` |
| **Constraints as quality gates** | `core` enforces primary keys, foreign keys, `NOT NULL` and `CHECK` (for example, no negative prices). | `core.*` tables |
| **Data contracts** | Expectations for a dataset are declared as data: rule type, column, parameters and severity. They are evaluated by a generic engine. | `monitoring.data_contracts`, `contract_rules`, `evaluate_contract_rule` |
| **Data quality dimensions** | Completeness (NOT NULL), uniqueness (UNIQUE), validity (ACCEPTED VALUES, RANGE) and referential integrity (FOREIGN KEY). | rule types |
| **Quality scoring** | Each contract run produces a score from the share of rules that passed. | `monitoring.quality_scores`, `calculate_contract_score` |
| **Data observability** | Every run, its status, its violation count and the violating records are persisted, so the quality history can be queried. | `monitoring.rule_runs`, `rule_violations` |
| **Audit trail** | A trigger records every rule-run status change automatically. | `monitoring.rule_run_audit` + trigger |
| **Data lineage and impact analysis** | Datasets and their dependencies are stored as a graph. Recursive CTEs find upstream sources and downstream consumers. | `monitoring.lineage_nodes`, `lineage_edges`, `get_downstream_impact` |
| **Statistical anomaly detection** | Metric observations are compared with a baseline (mean and standard deviation), and `abs(z) > 3` is flagged. | `monitoring.metric_baselines`, `detect_metric_anomaly` |
| **Root-cause analysis** | Hypothesis-driven diagnostics record supported, rejected or inconclusive findings with evidence. | `monitoring.investigation_*`, `run_investigation` |
| **Semi-structured data** | Violation details, evidence and rejected records are stored as JSONB, so different failures fit one schema. | JSONB columns |
| **Serving layer and caching** | Business views for live queries, and a materialized view (refreshed explicitly) for heavier aggregates. | `analytics.daily_kpis`, `monthly_revenue_mv` |
| **Database programming** | PL/pgSQL functions, procedures, triggers and exception handling keep the logic next to the data. | `monitoring.*` routines |
| **Least privilege and read-only serving** | The dashboard connects with sessions forced to `default_transaction_read_only=on`, and an SQL guard allows only `SELECT`. | `backend/dashboard/db.py`, `sql_guard.py` |
| **Environment isolation** | Fault injection runs only on `datadoc_demo`, cloned from a frozen baseline using PostgreSQL template databases. | `backend/demo_lab/` |
| **Reproducible infrastructure** | PostgreSQL runs in Docker Compose, and the application ships as one Docker image described by a Render Blueprint. | `docker-compose.yml`, `Dockerfile`, `render.yaml` |
| **Testing data systems** | Unit, API and live-database tests, including a check that the source database is never modified. | `backend/tests_*`, `frontend/src/test` |

---

## Technical reference

### Architecture

```mermaid
flowchart LR
    CSV[Olist CSV files] -->|COPY| RAW[(raw<br/>landing zone)]
    RAW -->|clean · type · dedupe| CORE[(core<br/>constrained models)]
    RAW -. rejected rows .-> Q[(rejected_records)]
    CORE --> AN[(analytics<br/>views + materialized view)]
    subgraph PG[PostgreSQL 18]
      RAW
      CORE
      AN
      Q
      MON[(monitoring<br/>contracts · runs · violations · scores<br/>lineage · anomalies · investigations)]
    end
    MON -. validates .-> RAW
    MON -. validates .-> CORE
    PG -->|read-only sessions| API[Dashboard API<br/>FastAPI]
    DEMO[(datadoc_demo<br/>isolated copy)] --> LAB[Demo Lab API<br/>FastAPI]
    API --> UI[React dashboard]
    LAB --> UI
    API -. evidence only .-> AI[AI Data Doctor]
```

### Database objects

| Area | Key objects |
|---|---|
| Landing | `raw.customers`, `raw.orders`, `raw.order_items`, `raw.order_payments`, `raw.products`, `raw.sellers` |
| Cleaned models | The same six entities in `core`, with primary keys, foreign keys and `CHECK` constraints |
| Serving | `analytics.order_summary`, `analytics.daily_kpis`, `analytics.monthly_revenue_mv` |
| Quarantine | `monitoring.rejected_records` |
| Rule engine | `monitoring.data_contracts`, `contract_rules`, `rule_runs`, `rule_violations`, `rule_run_audit`, `quality_scores`; `evaluate_contract_rule`, `run_contract_checks`, `run_basic_checks`, `calculate_contract_score` |
| Lineage | `monitoring.lineage_nodes`, `lineage_edges`; `get_upstream_lineage`, `get_downstream_impact`, `get_rule_run_impact` |
| Anomalies | `monitoring.metric_observations`, `metric_baselines`, `metric_anomalies`; `refresh_metric_baseline`, `detect_metric_anomaly` |
| Investigations | `monitoring.investigation_cases`, `investigation_hypotheses`, `investigation_evidence`; `run_investigation`, `diagnose_duplicate_orders`, `diagnose_missing_customers`, `diagnose_payment_integrity`, `diagnose_revenue_anomaly`, `run_metric_investigation`, `get_investigation_report` |

### Rule types

| Rule type | Checks that… | Configured example |
|---|---|---|
| `NOT_NULL` | a required column is filled | `order_id`, `customer_id` on orders |
| `UNIQUE` | a key appears only once | `order_id` |
| `ACCEPTED_VALUES` | a column only uses allowed values | `order_status` ∈ delivered, shipped, processing, approved, created, invoiced, canceled, unavailable |
| `FOREIGN_KEY` | a reference points to an existing row | order `customer_id` → `core.customers` |
| `RANGE` | a numeric value lies within bounds | supported by the engine; not configured yet |

### Tech stack

| Layer | Technologies |
|---|---|
| Database | PostgreSQL 18, PL/pgSQL, recursive CTEs, JSONB, materialized views, triggers |
| Ingestion | Python, psycopg 3 (`COPY`) |
| Backend | FastAPI, psycopg 3 + psycopg_pool, Pydantic, ReportLab (PDF reports) |
| AI (optional) | Anthropic Claude API |
| Frontend | React 18, TypeScript, Vite, Tailwind CSS, TanStack Query, Recharts, React Flow |
| Testing | pytest, Vitest, Testing Library |
| Infrastructure | Docker, Docker Compose, Render |

### Project structure

```text
DataDoc/
├── database/              # SQL scripts, run in file-name order (+ practice/ exercises)
├── pipelines/             # CSV → raw ingestion
├── backend/
│   ├── dashboard/         # read-only API, AI Data Doctor, PDF/JSON reports
│   ├── demo_lab/          # Demo Lab API (datadoc_demo only)
│   ├── tests_dashboard/   # API, SQL guard, AI and report tests
│   ├── tests_demo/        # Demo Lab safety and integration tests
│   └── deploy_app.py      # single-process entry point for hosting
├── frontend/              # React + TypeScript dashboard
├── demo/sql/              # Demo Lab schema (environment marker, run log)
├── data/raw/              # Olist CSV files (not committed)
├── docker-compose.yml     # local PostgreSQL
├── Dockerfile             # production image: UI + both APIs
└── render.yaml            # Render Blueprint
```

### Configuration

Backend environment variables (`backend/.env`):

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | — | Connection string for the `datadoc` database |
| `DASHBOARD_DATABASE_URL` | — | Optional dedicated read-only role for the dashboard |
| `DB_STATEMENT_TIMEOUT_MS` | `15000` | Statement timeout for dashboard queries |
| `AI_PROVIDER` | `anthropic` | `anthropic` (real AI), `demo` (deterministic digest labelled "not AI") or `none` |
| `ANTHROPIC_API_KEY` | — | Needed only when `AI_PROVIDER=anthropic` |
| `AI_MODEL` / `AI_EFFORT` | `claude-opus-5-5` / `medium` | Model and reasoning effort for AI explanations |

Never commit `.env` files. Only the `.env.example` templates belong in the repository.

### Deployment

The live demo runs on **Render** from this repository:

- **`Dockerfile`** builds the React app and starts `backend/deploy_app.py`. That single process serves the UI, `/api/*` and `/demo-api/*` on one URL.
- **`render.yaml`** is a Render Blueprint: a free PostgreSQL database and a free Docker web service, with `AI_PROVIDER=demo` so no API key is stored on the server.
- **Data** was copied with `pg_dump` and `pg_restore --no-owner --no-acl`. `datadoc_demo` is created from `datadoc_demo_baseline` using a template database, exactly as it is locally.

### Safety guarantees

- The dashboard runs only parameterised `SELECT` statements and a small set of verified `STABLE` functions.
- Every dashboard session is read-only at the PostgreSQL level, and every query passes an SQL guard first.
- The AI assistant has no tools and cannot run SQL. It sees stored evidence only, and its suggestions are text for human review.
- The Demo Lab writes only to the isolated `datadoc_demo` database and refuses any other target.

### Dataset

[Brazilian E-Commerce Public Dataset by Olist](https://www.kaggle.com/datasets/olistbr/brazilian-ecommerce) (Kaggle): about 100,000 orders from 2016–2018, with customers, items, payments, products and sellers. Monetary values are in Brazilian reais (R$). The CSV files are not included in this repository. Download them from Kaggle into `data/raw/`.

---

**Author:** Neelam More. Developed as a database and data engineering course project.
