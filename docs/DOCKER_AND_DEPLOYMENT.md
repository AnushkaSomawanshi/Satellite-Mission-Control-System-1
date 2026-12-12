# Docker Isolation, Infrastructure & Deployment Guide

Operational manual for building, running, verifying, and troubleshooting the **Satellite Mission Control System (`smcs1`)** using isolated Docker Compose orchestration.

---

## 1. Docker Architecture & Project Isolation Strategy

The stack deploys **9 containerized microservices** defined in [`docker-compose.yml`](../docker-compose.yml) using dedicated Compose project isolation so it never conflicts with other projects or local services on the same host machine:

- **Compose Project Name**: `smcs1` (`name: smcs1` in [`docker-compose.yml`](../docker-compose.yml) and explicit `docker compose -p smcs1` commands)
- **Container Naming**: Compose-generated scoped names (`smcs1-<service>-1`, no fixed global `container_name:` overrides)
- **Isolated Bridge Network**: `smcs1-network` (`driver: bridge`)
- **Scoped Persistent Volumes**:
  - `smcs1-database-data` -> mounted at `/var/lib/postgresql/data` in `postgres`
  - `smcs1-rabbitmq-data` -> mounted at `/var/lib/rabbitmq` in `rabbitmq`

```mermaid
graph TD
    subgraph Infra["Infrastructure Layer"]
        PG["smcs1-postgres-1<br/>PostgreSQL 15 (:5432 internal)<br/>Vol: smcs1-database-data"]
        RMQ["smcs1-rabbitmq-1<br/>RabbitMQ 3 Mgmt (:5672 internal, :15673->15672)<br/>Vol: smcs1-rabbitmq-data"]
    end

    subgraph ControlPlane["Core Platform"]
        MC["smcs1-mission-control-1<br/>FastAPI (:8100->8000)"]
        FE["smcs1-frontend-1<br/>React 18 / Vite (:3100->3000)"]
    end

    subgraph Fleet["Satellite Microservices (:500x gRPC, :600x P2P internal only)"]
        S1["smcs1-satellite-01-1 (SAT-01)"]
        S2["smcs1-satellite-02-1 (SAT-02)"]
        S3["smcs1-satellite-03-1 (SAT-03)"]
        S4["smcs1-satellite-04-1 (SAT-04)"]
        S5["smcs1-satellite-05-1 (SAT-05)"]
    end

    MC -->|depends_on: service_healthy| PG
    MC -->|depends_on: service_healthy| RMQ
    FE -->|depends_on: service_healthy| MC
    S1 -->|depends_on: service_healthy| MC
    S2 -->|depends_on: service_healthy| MC
    S3 -->|depends_on: service_healthy| MC
    S4 -->|depends_on: service_healthy| MC
    S5 -->|depends_on: service_healthy| MC
```

---

## 2. Host Port & Service Allocation Matrix

Only user-facing or operator-diagnostic ports are published to the host; database, AMQP broker, and inter-satellite RPC/P2P ports remain private inside `smcs1-network`:

| Compose Service | Container Name | Internal Port(s) | Host Port | Exposure Policy | Purpose |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `frontend` | `smcs1-frontend-1` | `3000` | `3100` | Published | React / Vite SPA & API/WS reverse proxy |
| `mission-control` | `smcs1-mission-control-1` | `8000` | `8100` | Published | FastAPI REST API, Swagger UI (`/docs`), WebSockets (`/ws`) |
| `rabbitmq` | `smcs1-rabbitmq-1` | `5672`, `15672` | `15673` (`-> 15672`) | AMQP internal; Mgmt published | RabbitMQ AMQP broker & Management Console |
| `postgres` | `smcs1-postgres-1` | `5432` | Internal only | `expose` only | PostgreSQL 15 relational persistence |
| `satellite-01` | `smcs1-satellite-01-1` | `5001`, `6001` | Internal only | `expose` only | Autonomous node `SAT-01` (gRPC / P2P) |
| `satellite-02` | `smcs1-satellite-02-1` | `5002`, `6002` | Internal only | `expose` only | Autonomous node `SAT-02` (gRPC / P2P) |
| `satellite-03` | `smcs1-satellite-03-1` | `5003`, `6003` | Internal only | `expose` only | Autonomous node `SAT-03` (gRPC / P2P) |
| `satellite-04` | `smcs1-satellite-04-1` | `5004`, `6004` | Internal only | `expose` only | Autonomous node `SAT-04` (gRPC / P2P) |
| `satellite-05` | `smcs1-satellite-05-1` | `5005`, `6005` | Internal only | `expose` only | Autonomous node `SAT-05` (gRPC / P2P) |

> **Internal Service DNS Rule**: Inside `smcs1-network`, containers resolve service names (`http://mission-control:8000`, `postgres:5432`, `rabbitmq:5672`, `satellite-01:5001`) instead of `localhost`.

---

## 3. Environment Configuration & Dockerfiles

### 3.1 Docker Build Files
- **[`docker/Dockerfile.backend`](../docker/Dockerfile.backend)**: Based on `python:3.11-slim`, copies `proto/` and `backend/`, installs runtime packages (`fastapi`, `uvicorn[standard]`, `pydantic`, `pydantic-settings`, `sqlalchemy`, `greenlet`, `aiosqlite`, `grpcio`, `grpcio-tools`, `httpx`, `aio-pika`, `asyncpg`, `psycopg2-binary`), exposes `8000`, runs `uvicorn backend.main:app --host 0.0.0.0 --port 8000`.
- **[`docker/Dockerfile.satellite`](../docker/Dockerfile.satellite)**: Based on `python:3.11-slim`, copies `proto/` and `satellites/`, installs `fastapi`, `uvicorn`, `grpcio`, `grpcio-tools`, `httpx`, launches `satellites/satellite_node.py` with container env args.
- **[`docker/Dockerfile.frontend`](../docker/Dockerfile.frontend)**: Based on `node:18-alpine`, copies `package*.json`, runs `npm install`, copies frontend source (excluding host `node_modules` and `dist` via [`frontend/.dockerignore`](../frontend/.dockerignore)), exposes `3000`, runs `npm run dev`.

### 3.2 Service Environment Variables
| Variable | Service(s) | Configured Value | Purpose |
| :--- | :--- | :--- | :--- |
| `POSTGRES_DB` / `POSTGRES_USER` | `postgres` | `satellite_db` / `postgres` | Initializes database schema container |
| `DATABASE_URL` | `mission-control` | `postgresql+asyncpg://postgres:<password>@postgres:5432/satellite_db` | Async + sync SQLAlchemy PostgreSQL connection |
| `RABBITMQ_URL` | `mission-control` | `amqp://guest:guest@rabbitmq:5672/` | AMQP broker URI (dev defaults inside private Compose network) |
| `SAT_ID` / `SAT_ADDRESS` | `satellite-01..05` | `SAT-01..05` / `satellite-01..05` | Satellite identity and Compose DNS hostname |
| `GRPC_PORT` / `P2P_PORT` | `satellite-01..05` | `5001..5005` / `6001..6005` | Internal listening ports |
| `REGISTRY_URL` | `satellite-01..05` | `http://mission-control:8000` | Registration and heartbeat target |
| `VITE_BACKEND_TARGET` | `frontend` | `http://mission-control:8000` | Vite dev-server proxy target for `/api` and `/ws` |

*(Security Note: Default Compose database and RabbitMQ credentials are intended strictly for isolated local/development orchestration and should be replaced via `.env` / secrets injection prior to shared network deployment.)*

---

## 4. Health Checks & Startup Sequence

1. `postgres` starts and must pass `pg_isready -U postgres -d satellite_db` (interval `5s`, `5` retries).
2. `rabbitmq` starts and must pass `rabbitmq-diagnostics -q check_port_connectivity` (interval `10s`, `5` retries).
3. `mission-control` waits on both `postgres` and `rabbitmq` (`condition: service_healthy`), initializes tables, binds `telemetry.exchange`, starts `heartbeat_sweeper_task`, and passes its HTTP check against `http://127.0.0.1:8000/api/health`.
4. `satellite-01`..`satellite-05` and `frontend` start after `mission-control` reports `healthy`. Satellites register over `http://mission-control:8000/api/satellites/register` and begin emitting 2.0s heartbeats.

---

## 5. Exact Operational Commands (`smcs1`)

Always include `-p smcs1` when running Compose operations so only this project's containers, network, and volumes are targeted:

### Check Docker & Validate Compose Config
```powershell
docker --version
docker compose version
docker compose -p smcs1 config -q
```

### Build & Start All Services
```powershell
docker compose -p smcs1 build
docker compose -p smcs1 up -d
```

### Inspect Running Containers & Health
```powershell
docker compose -p smcs1 ps
```

### View Logs
```powershell
docker compose -p smcs1 logs --tail=200
docker compose -p smcs1 logs -f mission-control
docker compose -p smcs1 logs -f satellite-02
```

### Restart Services or Run Tests Inside Container
```powershell
docker compose -p smcs1 restart mission-control
docker compose -p smcs1 exec -T mission-control python -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8000/api/health').read().decode())"
```

### Verify Isolation From Other Host Workloads
```powershell
docker network inspect smcs1-network --format "{{range .Containers}}{{.Name}} {{end}}"
docker volume ls --filter "name=smcs1"
```

### Safely Stop Without Deleting Data
```powershell
# Stops containers while preserving PostgreSQL & RabbitMQ persistent volumes
docker compose -p smcs1 stop

# Stops and removes smcs1 containers and network only (volumes stay intact)
docker compose -p smcs1 down
```

> **DATA-LOSS WARNING**: Never run `docker compose -p smcs1 down -v` or `docker system prune --volumes` unless you intentionally want to permanently erase `smcs1-database-data` (incidents, snapshots, communication events, mission tasks) and `smcs1-rabbitmq-data`.

---

## 6. Application URLs & Verification Endpoints

| Service / Resource | URL | Notes |
| :--- | :--- | :--- |
| **Frontend Mission Control UI** | `http://localhost:3100/` | React 18 Observability UI |
| **Backend Health Check** | `http://localhost:8100/api/health` | Returns constellation, RabbitMQ, and leader status |
| **Backend Swagger OpenAPI** | `http://localhost:8100/docs` | Interactive FastAPI Swagger UI |
| **Backend ReDoc** | `http://localhost:8100/redoc` | Alternative OpenAPI reference |
| **RabbitMQ Management UI** | `http://localhost:15673/` | AMQP queues (`telemetry.queue`) & exchange inspection |
| **WebSocket Live Stream** | `ws://localhost:3100/ws` (or `ws://localhost:8100/ws`) | Full-duplex `TELEMETRY_UPDATED` and event stream |

![Backend OpenAPI Swagger UI](../screenshots/infrastructure/backend-swagger-docs.png)

---

## 7. Troubleshooting Guide

### Host Port Collision (`3100`, `8100`, or `15673` already in use)
Check listening host sockets before changing ports in `docker-compose.yml`:
```powershell
Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -in 3100,8100,15673 }
```
If another workload uses one of those ports, edit only the **left side** (`HOST:CONTAINER`) of `ports:` in [`docker-compose.yml`](../docker-compose.yml) (e.g., `"3101:3000"`) while keeping internal container ports (`3000`, `8000`, `15672`) unchanged.

### Frontend Loads But API Calls Fail (`ECONNREFUSED` / Empty Fleet)
- Confirm `smcs1-mission-control-1` shows `(healthy)` in `docker compose -p smcs1 ps`.
- Confirm `VITE_BACKEND_TARGET=http://mission-control:8000` is set on `frontend` (never `localhost:8000`, because inside the frontend container `localhost` refers to the frontend container itself).

### Satellite Shows `DISCONNECTED` Immediately After Backend Rebuild
If you rebuild only `mission-control`, running satellite containers automatically send heartbeats to `http://mission-control:8000/api/satellites/heartbeat` every `2.0s` and repopulate `SatelliteRegistry` cleanly without restarting satellite containers. Wait 3–5 seconds and refresh `GET /api/satellites`.

### Database Connection Refused on Startup
- Ensure `postgres` passes `pg_isready -U postgres -d satellite_db` before `mission-control` boots (`depends_on: condition: service_healthy`).
- Inspect logs with `docker compose -p smcs1 logs --tail=100 postgres mission-control`.

---

## 8. Kubernetes Reference Manifests (`k8s/`)

Illustrative Kubernetes manifests exist in [`k8s/`](../k8s/):
- [`k8s/configmap.yaml`](../k8s/configmap.yaml): Defines namespace `orbital-mission` and `mission-control-config`.
- [`k8s/backend-deployment.yaml`](../k8s/backend-deployment.yaml): Defines backend Deployment and ClusterIP Service. *(Note: probes target `/health` whereas the active FastAPI health endpoint is `/api/health`.)*
- [`k8s/satellites-deployment.yaml`](../k8s/satellites-deployment.yaml): Template Deployments for `satellite-01` and `satellite-05`.

For complete local/cluster execution, Docker Compose (`smcs1`) is the primary tested runtime.
