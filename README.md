# DataDoc — Data Autopsy

A PostgreSQL data-quality monitoring, lineage, anomaly-detection and root-cause investigation platform built on the Olist e-commerce dataset, with a read-only observability dashboard and an AI assistant that explains the results.

- **Modules 01–08 (SQL, `database/`)**: ingestion (`raw`), cleaned models (`core`), analytical views (`analytics`), data contracts, rule runs and violations, quality scores, metric baselines and anomaly detection, lineage, and the root-cause investigation engine (`monitoring`).
- **Dashboard (`backend/dashboard` + `frontend/`)**: 4 pages (Overview, Investigations, Demo Lab, Business Analytics) showing those stored results, an **AI Data Doctor**, and JSON/PDF reports. It is strictly read-only.

## Requirements
macOS/Linux, Docker, Python 3.9+, Node 20+ (tested on 26), and the existing `.env` files.

## 1. Start PostgreSQL
```bash
docker compose up -d            # container datadoc-postgres on 127.0.0.1:5434
docker ps                       # should show (healthy)
```
Database objects are created by the scripts in `database/` (already applied). The dashboard never runs them.

## 2. Backend (read-only dashboard API)
```bash
cd backend
python3 -m venv .venv            # skip if .venv already exists
.venv/bin/pip install -r requirements.txt -r requirements-dashboard.txt
cp -n .env.example .env          # only if backend/.env does not exist yet; otherwise add the AI_* lines
.venv/bin/uvicorn dashboard.main:app --host 127.0.0.1 --port 8001 --reload
```
Check: http://127.0.0.1:8001/api/health (`read_only_session: true`), API docs at http://127.0.0.1:8001/docs.

### Environment (`backend/.env`)
| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Existing connection string (already set) |
| `DASHBOARD_DATABASE_URL` | Optional dedicated read-only role |
| `AI_PROVIDER` | `anthropic` (default), `demo` (labelled, not AI) or `none` |
| `ANTHROPIC_API_KEY` | Enables AI explanations |
| `AI_MODEL` / `AI_EFFORT` | Default `claude-opus-5-5` / `medium` |

## 3. Frontend
```bash
cd frontend
npm install
npm run dev                      # http://127.0.0.1:5173 (proxies /api → 127.0.0.1:8001)
```
Production build: `npm run build` → `frontend/dist/`.

## 4. Using the dashboard
| Page | What you can do |
|---|---|
| **Overview** | What DataDoc is, how data flows raw → core → analytics → monitoring, the rule types and why they exist, the interactive lineage graph, and the PostgreSQL concepts used |
| **Anomalies & Investigations** | Detected problems, how each was detected, investigation cases, a step-by-step case story with evidence, AI Data Doctor, and JSON/PDF reports |
| **Demo Lab** | Inject a controlled fault into the isolated demo copy and watch it be detected and investigated |
| **Business Analytics (Beta)** | KPIs and trends from the `analytics.*` views, with the view SQL |

Look for **Explain with AI** buttons throughout. AI answers cite evidence refs (e.g. `run:34`), separate facts from interpretation, and only suggest actions as text for human review.

## 4b. Demo Lab (controlled fault injection, DEMO / TEST DATA)
Faults are injected only into the isolated copy `datadoc_demo`; the original `datadoc` is never written. Start the demo service as well:
```bash
cd backend && .venv/bin/uvicorn demo_lab.main:app --host 127.0.0.1 --port 8002
```
Open **Demo Lab** in the sidebar, pick a scenario (duplicate order, missing customer, orphan payment, metric anomaly) and click **Run demo**. Use **Reset demo data** to restore the baseline.

## 5. AI provider
Without a key, the UI shows "AI explanations unavailable". `AI_PROVIDER=demo` gives a deterministic evidence digest that is clearly labelled as not AI.

## 6. Tests
```bash
cd backend && .venv/bin/python -m pytest tests_dashboard -q     # 100 tests; live-DB tests auto-skip if Postgres is down
cd backend && .venv/bin/python -m pytest tests_demo -q           # 27 Demo Lab tests (live ones need datadoc_demo)
cd frontend && npm test                                          # 28 tests
```

## Deployment (Render)
Live: https://datadoc-ylo1.onrender.com (free tier: the first visit after ~15 idle minutes takes up to a minute to wake up).

- `Dockerfile` builds one container: the React build plus both APIs, served by `backend/deploy_app.py` on one URL.
- `render.yaml` is a Render Blueprint: one free PostgreSQL (`datadoc-db`) and one free Docker web service, with `AI_PROVIDER=demo`.
- Data was copied with `pg_dump`/`pg_restore` (`--no-owner --no-acl`); `datadoc_demo` is created from `datadoc_demo_baseline`, as locally.

## Safety guarantees
The dashboard executes only parameterised `SELECT` statements and four verified STABLE functions, on sessions forced to `default_transaction_read_only=on`. The AI has no tools and cannot run SQL. No dashboard workflow modifies PostgreSQL; this was verified with `pg_stat_user_tables` write counters.
