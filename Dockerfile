# One container: React build + dashboard API + Demo Lab API (see backend/deploy_app.py).

# ---- 1. build the frontend
FROM node:20-slim AS frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npx vite build

# ---- 2. Python runtime (3.9 matches the pinned requirements)
FROM python:3.9-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app/backend
COPY backend/requirements.txt backend/requirements-dashboard.txt ./
RUN pip install --no-cache-dir -r requirements.txt -r requirements-dashboard.txt
COPY backend/dashboard ./dashboard
COPY backend/demo_lab ./demo_lab
COPY backend/deploy_app.py ./
COPY --from=frontend /app/frontend/dist /app/frontend/dist

EXPOSE 8000
CMD ["sh", "-c", "uvicorn deploy_app:app --host 0.0.0.0 --port ${PORT:-8000}"]
