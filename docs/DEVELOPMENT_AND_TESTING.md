# Development, Testing & CI/CD Guide

Engineering handbook for setting up local development, running unit/integration/runtime test suites, inspecting GitHub Actions workflows, and extending **Satellite Mission Control System (`ORBITTRACK`)**.

---

## 1. Prerequisites & Tooling

- **Python**: `3.11+` (container runtime uses `python:3.11-slim`; a repository-tracked Windows environment exists under `.venv/` for convenience with `scripts/run_local.py`).
- **Node.js & npm**: `Node 18+` (container build uses `node:18-alpine`; Vite 5 + React 18).
- **Docker & Docker Compose V2**: Recommended for full 9-service runtime validation with PostgreSQL and RabbitMQ (`docker compose -p smcs1`).

---

## 2. Repository Layout & Code Organization

```text
Satellite-Mission-Control-System-1/
├── .github/workflows/
│   ├── phase1-runtime-baseline.yml     # CI full-stack Docker Compose smoke workflow
│   └── phase2-telemetry-tests.yml      # CI telemetry Pydantic schema unit checks
├── backend/
│   ├── communication/                  # grpc_client.py, rabbitmq_manager.py, webrtc_signaling.py, websocket_manager.py
│   ├── database/                       # db.py (async + sync SQLAlchemy), models.py (10 tables)
│   ├── fa2_extensions/                 # Abstract base contracts (interfaces.py)
│   ├── faults/                         # fault_simulator.py
│   ├── models/                         # schemas.py (TelemetryObservation, HeartbeatRequest, etc.)
│   ├── registry/                       # service_registry.py (discovery + ring election + sweeper)
│   ├── services/                       # 20 domain engines (health_engine, clocks, mutex, snapshots, etc.)
│   ├── config.py                       # Pydantic settings (DB, RabbitMQ, sweeper TTLs)
│   └── main.py                         # FastAPI app, lifespan, 50 REST routes, /ws WebSocket
├── satellites/
│   └── satellite_node.py               # Autonomous satellite process (HTTP + gRPC + P2P)
├── proto/
│   ├── satellite.proto                 # Protobuf v3 contract
│   ├── satellite_pb2.py                # Generated message bindings
│   └── satellite_pb2_grpc.py           # Generated gRPC stubs/servicers
├── frontend/
│   ├── src/
│   │   ├── components/                 # Header, Sidebar, SatelliteDetailModal, EventTraceDrawer, ExecutionTrace, FaultScenarioPanel
│   │   ├── pages/                      # 20 page components + routes in App.jsx
│   │   ├── App.jsx                     # Router, polling, WebSocket listener
│   │   └── index.css                   # OrbitTrack styling & Tailwind config
│   ├── .dockerignore                   # Excludes host node_modules/dist from Docker context
│   ├── package.json
│   └── vite.config.js                  # Dev server & proxy (/api, /ws)
├── docker/                             # Dockerfile.backend, Dockerfile.frontend, Dockerfile.satellite
├── k8s/                                # Illustrative Kubernetes manifests (namespace: orbital-mission)
├── scripts/
│   ├── phase1_baseline.py              # End-to-end runtime smoke test runner
│   └── run_local.py                    # Local multi-process launcher (SQLite + In-Memory RabbitMQ fallback)
├── tests/
│   ├── test_unit.py                    # 9 unit tests (HealthEngine, clocks, reallocation, snapshots, resilience)
│   ├── test_integration.py             # 2 integration tests (fault recovery + coordinator failure scenario)
│   └── test_telemetry_schema.py        # 5 unittest schema validation tests
├── docs/                               # Consolidated 6-file technical documentation suite
├── screenshots/                        # Categorized real browser captures
├── docker-compose.yml                  # Isolated 9-service stack (project: smcs1)
└── README.md                           # Main entry point
```

> **Note on `.venv/` and `.gitignore`**: `.gitignore` ignores `.env`, `.venv/`, `venv/`, `__pycache__/`, `node_modules/`, `dist/`, `frontend/dist/`, `*.db`, and `*.log`. However, this repository already tracks a `.venv/` directory from earlier commits used by `scripts/run_local.py`. Do not commit additional temporary caches, `.pyc` modifications, or new virtual environments.

---

## 3. Local Development Workflow

### 3.1 Full Docker Development Stack (`smcs1` — Recommended)
Using Docker Compose guarantees real PostgreSQL 15 and RabbitMQ 3 containers:
```powershell
docker compose -p smcs1 up -d --build
```
- Frontend hot-reloads on `http://localhost:3100/` (Vite dev server inside `smcs1-frontend-1`).
- Backend serves API & Swagger on `http://localhost:8100/docs`.

### 3.2 Lightweight Local Python Mode (Without Docker)
`scripts/run_local.py` starts FastAPI on `:8000` (falling back to local SQLite `satellite_system.db` + async `asyncio.Queue` event bus when PostgreSQL/RabbitMQ are absent) and spawns satellite subprocesses:
```powershell
.\.venv\Scripts\python.exe scripts\run_local.py
```
In a separate terminal for the Vite UI:
```powershell
cd frontend
$env:VITE_BACKEND_TARGET="http://127.0.0.1:8000"
npm install
npm run dev
```

---

## 4. Automated Test Suites

### 4.1 Complete Pytest Suite (`16 tests`)
Covers unit tests (`tests/test_unit.py`), telemetry schema validation (`tests/test_telemetry_schema.py`), and end-to-end simulation integration tests (`tests/test_integration.py`):
```powershell
.\.venv\Scripts\python.exe -m pytest tests/ -v
```
All 16 tests execute synchronously (no `pytest-asyncio` plugin required):
- **9 tests** in `tests/test_unit.py`: `HealthEngine` optimal & critical scoring, `SatelliteRegistry` registration & TTL timeout, `PhysicalClock` synchronization, `LamportClock` & `VectorClock` monotonicity/concurrency, `TaskReallocationEngine` candidate scoring, `SnapshotManager` Chandy-Lamport state cut, `ResilienceEngine` scorecard.
- **2 tests** in `tests/test_integration.py`: `FaultSimulator` stop/clear recovery and end-to-end `COORDINATOR_FAILURE` scenario execution (`SAT-05` failed -> `SAT-04` elected + task reallocation).
- **5 tests** in `tests/test_telemetry_schema.py`: validates `TelemetryObservation` & `HeartbeatRequest` bounds (`battery`, `temperature`, `cpu_usage`, `memory_usage`, `signal_strength`), ensuring missing/out-of-range measurements are rejected cleanly.

### 4.2 Telemetry Schema `unittest` Command (Matches CI Phase 2)
```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -p "test_telemetry_schema.py" -v
```

### 4.3 Python Bytecode Syntax Compilation Check
```powershell
.\.venv\Scripts\python.exe -m compileall -q backend satellites tests scripts
```

### 4.4 Frontend Production Build Verification
```powershell
cd frontend
npm run build
```

### 4.5 Runtime Smoke Verification (`scripts/phase1_baseline.py`)
Against the isolated `smcs1` stack:
```powershell
python scripts/phase1_baseline.py --base-url http://localhost:8100 --frontend-url http://localhost:3100
```
Verifies `/api/health`, 5 satellite registrations, `/api/observatory/stats`, `/api/tasks`, `/api/election/ring`, `/api/simulation/execute`, frontend HTTP `200`, and `/ws` WebSocket handshake *(note: requires `websockets` package in your Python environment; `.venv` does not pre-bundle `websockets`, whereas the `mission-control` container does)*.

### 4.6 Container Failover & Recovery Verification (`smcs1`)
```powershell
# Simulate real crash-stop of SAT-02
docker compose -p smcs1 stop satellite-02
Start-Sleep -Seconds 12
Invoke-RestMethod http://localhost:8100/api/satellites | Select-Object -ExpandProperty satellites | Format-Table satellite_id,status,health_score,seconds_since_heartbeat

# Verify autonomous re-registration & recovery
docker compose -p smcs1 start satellite-02
Start-Sleep -Seconds 6
Invoke-RestMethod http://localhost:8100/api/satellites | Select-Object -ExpandProperty satellites | Format-Table satellite_id,status,health_score,seconds_since_heartbeat
```

---

## 5. CI/CD Workflows (`.github/workflows/`)

Two GitHub Actions workflows run automatically on `push` and `pull_request` to `main`:

1. **`.github/workflows/phase1-runtime-baseline.yml`** (`Phase 1 Runtime Baseline`):
   - Validates `docker compose config -q` and starts all 9 services via `docker compose up --build -d`.
   - Polls `http://localhost:8000/api/satellites` and `http://localhost:3000/` for readiness (up to 60×2s attempts).
   - Installs `websockets` on the GitHub Actions runner and executes `python scripts/phase1_baseline.py`.
   - Captures `docker compose ps` & `docker compose logs --tail=80`, then tears down cleanly via `docker compose down -v`.
2. **`.github/workflows/phase2-telemetry-tests.yml`** (`Phase 2 Telemetry Validation Tests`):
   - Sets up Python 3.11, installs `pydantic>=1.10,<3`, and executes `python -m unittest discover -s tests -p "test_telemetry_schema.py" -v`.

---

## 6. Historical Evolution & Telemetry Integrity Audit Notes

Prior to the current release (consolidated from PR #10 and Phase 1/2 engineering audits):
- **Honest UI & Telemetry Boundaries**: `LiveTelemetryPage.jsx`, `MissionOverview.jsx`, and `ConstellationMap.jsx` were hardened so disconnected or missing data renders `UNKNOWN` / explicit empty states rather than fabricating synthetic chart series, ground coordinates, or fake healthy defaults.
- **Pydantic Observation Enforcement**: RabbitMQ telemetry ingestion (`handle_incoming_telemetry`) validates observations via `TelemetryObservation` and emits `TELEMETRY_UPDATED` only when all five measurements are valid numbers within physical range.
- **gRPC HTTP Fallback Repair**: `GRPCClientManager` HTTP fallback now accurately routes to `reg.p2p_port` (`600x`) instead of `p2p_port + 1000`.
- **Simulation Incident Persistence**: `SimulationEngine.execute_scenario()` creates persisted `IncidentModel` timelines in PostgreSQL so `/incidents` can replay coordinator failure scenarios end-to-end.

---

## 7. Extending the Codebase

### Adding a New Backend Service & API Route
1. Implement your domain service class under `backend/services/<new_service>.py` and export a singleton instance if stateful.
2. Define Pydantic input schemas in `backend/models/schemas.py`.
3. Import and expose REST routes under `@app.<method>("/api/...")` in `backend/main.py`, broadcasting state changes via `websocket_manager.broadcast(...)` where UI reactivity is needed.
4. Add unit tests in `tests/` and verify via `pytest tests/ -v`.

### Adding a New Frontend Route
1. Create your component under `frontend/src/pages/<FeaturePage>.jsx`.
2. Register its `<Route path="/..." element={<FeaturePage />} />` in `frontend/src/App.jsx`.
3. Add a sidebar entry in `frontend/src/components/Sidebar.jsx` if it belongs in primary navigation, then run `npm run build` to confirm bundle compilation.
