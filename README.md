# Satellite Mission Control System (`ORBITTRACK`)

A distributed microservice mission control and telemetry observability platform simulating an autonomous 5-satellite orbital constellation (`SAT-01` through `SAT-05`), multi-protocol middleware communication, failure detection, consensus election, mutual exclusion, global snapshots, and automated task recovery.

---

## Overview & Problem Statement

In orbital satellite constellations, centralized monolithic control architectures introduce single points of failure, brittle hardcoded addressing, delayed fault detection, and inconsistent state across partial network failures.

**`ORBITTRACK` solves this by providing:**
- **Autonomous Containerized Satellites (`SAT-01`..`SAT-05`)**: Independent Python processes computing sensor telemetry, managing power modes (`NORMAL`, `POWER_SAVING`, `THERMAL_PROTECTION`), serving binary gRPC interfaces, and linking peer-to-peer over HTTP/TCP.
- **Dynamic Service Discovery & Heartbeat Liveness**: Self-registering nodes monitored by an asynchronous sweeper marking delayed heartbeats (`> 5s`) `SUSPECTED` and lost heartbeats (`> 10s`) `DISCONNECTED`.
- **Multi-Protocol Communication Fabric**: Synchronous gRPC calls, asynchronous RabbitMQ AMQP fanout queues (`telemetry.exchange` -> `telemetry.queue`), real-time WebSocket `/ws` streams, direct inter-satellite P2P links, and WebRTC signaling.
- **Distributed Coordination & Recovery Engines**: Christian's physical clock synchronization, Lamport logical clocks, 5-node Vector Clocks ($A \parallel B$ causality), Ring Leader Election with failed-node bypass, Ricart-Agrawala mutual exclusion, Chandy-Lamport global state snapshots, deterministic capability-scored task reallocation, network partition reconciliation, and persisted incident timeline replay in PostgreSQL.

---

## Visual Tour

### Main Mission Control Dashboard (`/`)
![Mission Control Dashboard](screenshots/dashboard/mission-control-dashboard.png)

### Live WebSocket Telemetry Charts (`/telemetry`)
![Live Telemetry Dashboard](screenshots/telemetry/telemetry-dashboard.png)

### Constellation Topology (`/topology`) & Communication Observatory (`/observatory`)
![Constellation Topology](screenshots/visualization/constellation-topology.png)
![Communication Observatory](screenshots/monitoring/communication-observatory.png)

> See all 21 screen captures and step-by-step workflows in [Features & User Guide](docs/FEATURES_AND_USER_GUIDE.md).

---

## System Architecture & Technology Stack

```mermaid
graph LR
    UI["React 18 / Vite UI<br/>(smcs1-frontend-1 :3100)"] -->|"/api/* & /ws"| MC["FastAPI Mission Control<br/>(smcs1-mission-control-1 :8100)"]
    MC <-->|"AsyncPG / Psycopg2"| PG[("PostgreSQL 15<br/>(smcs1-postgres-1)")]
    MC <-->|"AMQP Telemetry Bus"| RMQ[("RabbitMQ 3<br/>(smcs1-rabbitmq-1 :15673)")]
    SATS["Satellites SAT-01..05<br/>gRPC :500x | P2P :600x"] -->|"2.0s Heartbeats"| MC
    MC <-->|"Binary gRPC / HTTP RPC"| SATS
```

| Layer | Technologies |
| :--- | :--- |
| **Frontend UI** | React 18, Vite 5, Tailwind CSS, Recharts, Lucide React |
| **Backend Orchestrator** | Python 3.11, FastAPI, Uvicorn, Pydantic v2, SQLAlchemy 2, `grpcio`, `aio-pika`, `httpx` |
| **Database & Messaging** | PostgreSQL 15 (`asyncpg` / `psycopg2-binary`), RabbitMQ 3 (`telemetry.exchange` / `telemetry.queue`), WebSockets `/ws`, SQLite fallback for standalone dev |
| **Container Runtime** | Docker Compose (`smcs1` isolated stack, `smcs1-network` bridge, `smcs1-database-data`, `smcs1-rabbitmq-data`) |

---

## Repository Structure

```text
Satellite-Mission-Control-System-1/
├── backend/                     # FastAPI control plane, registry, faults, database ORM & 20 domain engines
├── satellites/                  # Autonomous SAT-01..05 gRPC + HTTP P2P node runtime
├── frontend/                    # React 18 / Vite SPA (21 routed views)
├── proto/                       # satellite.proto & compiled gRPC Protobuf stubs
├── docker/                      # Dockerfiles (backend, frontend, satellite)
├── k8s/                         # Illustrative Kubernetes manifests (namespace: orbital-mission)
├── scripts/                     # phase1_baseline.py smoke runner & run_local.py dev launcher
├── tests/                       # pytest unit/integration + unittest telemetry schema suite (16 tests)
├── docs/                        # Comprehensive 6-document technical manual suite
├── screenshots/                 # Real browser screenshots across all major features
├── docker-compose.yml           # Isolated 9-service stack (Compose project: smcs1)
└── README.md
```

---

## Quick Start (Isolated Docker Setup — `smcs1`)

### Prerequisites
- Docker Engine & Docker Compose V2
- Free host ports `3100` (Frontend), `8100` (Backend API), and `15673` (RabbitMQ Management UI)

> PostgreSQL (`5432`), RabbitMQ AMQP (`5672`), and satellite ports (`5001–5005`, `6001–6005`) are internal to `smcs1-network` and do not collide with host services or sibling Docker projects.

### Build & Start the Stack
```powershell
docker compose -p smcs1 config -q
docker compose -p smcs1 up -d --build
docker compose -p smcs1 ps
```

### Verify Health & URLs
| Service | URL |
| :--- | :--- |
| **Frontend Mission Control UI** | http://localhost:3100/ |
| **Backend REST API & Health** | http://localhost:8100/api/health |
| **Swagger OpenAPI Docs** | http://localhost:8100/docs |
| **RabbitMQ Management UI** | http://localhost:15673/ |
| **Live WebSocket Stream** | `ws://localhost:3100/ws` (proxied) or `ws://localhost:8100/ws` |

Quick health check:
```powershell
Invoke-RestMethod http://localhost:8100/api/health
```

### Safe Stop (Preserving Persistent Data)
```powershell
docker compose -p smcs1 stop
# Never run `docker compose -p smcs1 down -v` unless wiping Postgres & RabbitMQ volumes intentionally.
```

---

## Local Development (Without Docker)

```powershell
# Backend + simulated satellite processes (SQLite + in-memory queue fallback)
.\.venv\Scripts\python.exe scripts\run_local.py

# Frontend (separate terminal)
cd frontend
$env:VITE_BACKEND_TARGET="http://127.0.0.1:8000"
npm install
npm run dev
```

---

## Key Features & Quick Usage

1. **Fleet Overview (`/`) & Registry (`/registry`)**: Monitor `5 / 5` satellites registering dynamically, inspect health breakdowns via modal, and verify 2.0s heartbeats.
2. **Live Telemetry (`/telemetry`)**: Observe continuous WebSocket-pushed Battery, Core Temperature, CPU Load, and Health Score graphs across `SAT-01..SAT-05`.
3. **Communications (`/observatory`)**: Execute live `gRPC GetHealth()`, dispatch direct inter-satellite `P2P` messages (`SAT-01 -> SAT-04`), and run `Ring Leader Election`.
4. **Fault Controls (`/faults`) & Container Failover**: Inject faults or run `docker compose -p smcs1 stop satellite-02` to watch 5s `SUSPECTED` / 10s `DISCONNECTED` transitions and autonomous recovery upon `start`.
5. **Distributed Subsystems (`/clocks`, `/ring-election`, `/mutex`, `/snapshots`, `/partition`)**: Trigger Christian's clock sync, Lamport & Vector Clocks, Ricart-Agrawala locks, Chandy-Lamport global cuts, and partition vector merges.
6. **Forensics & Benchmarks (`/incidents`, `/failure-intelligence`, `/experiments`)**: Replay persisted coordinator-failure recovery timelines, classify 12 failure modes, and compare Ring vs. Bully election latency.

---

## Automated Testing

```powershell
# Run full unit, telemetry schema, and integration suite (16 tests)
.\.venv\Scripts\python.exe -m pytest tests/ -v

# Run CI Phase 2 telemetry contract suite
.\.venv\Scripts\python.exe -m unittest discover -s tests -p "test_telemetry_schema.py" -v

# Run frontend production build
cd frontend; npm run build
```

---

## Detailed Documentation Suite

| Document | Scope |
| :--- | :--- |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | System architecture, data flows, database schema, isolated `smcs1` topology, 8 Mermaid diagrams |
| [`docs/FEATURES_AND_USER_GUIDE.md`](docs/FEATURES_AND_USER_GUIDE.md) | Complete screen-by-screen user guide with verified application screenshots |
| [`docs/API_REFERENCE.md`](docs/API_REFERENCE.md) | Complete reference for all 50 REST routes, Pydantic schemas, `curl` samples, and `/ws` |
| [`docs/DEVELOPMENT_AND_TESTING.md`](docs/DEVELOPMENT_AND_TESTING.md) | Local dev setup, pytest/unittest/smoke tests, CI workflows, code extension guide |
| [`docs/DOCKER_AND_DEPLOYMENT.md`](docs/DOCKER_AND_DEPLOYMENT.md) | Isolated `smcs1` Docker operations, ports, volumes, troubleshooting, `k8s/` notes |
| [`docs/TECHNICAL_DETAILS.md`](docs/TECHNICAL_DETAILS.md) | Scoring formulas, clocks, consensus, mutex, snapshots, validation bounds, trade-offs |

---

## Security & Implementation Notes

- This platform simulates spacecraft telemetry, faults, and command paths purely in software containers; no physical satellite or RF endpoints are contacted.
- Compose dev credentials and open local CORS/API routes are intended strictly for isolated local testing — configure secret environment variables and operator authentication before exposing ports on untrusted networks.
- Tracked legacy artifacts (such as `.venv/` used by `run_local.py` and template `k8s/` manifests) are documented in [Development & Testing](docs/DEVELOPMENT_AND_TESTING.md) and [Docker & Deployment](docs/DOCKER_AND_DEPLOYMENT.md).
