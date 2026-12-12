# System Architecture — Satellite Mission Control System (`ORBITTRACK`)

A comprehensive architectural reference covering the end-to-end microservice topology, frontend/backend separation, multi-protocol messaging, database persistence, distributed algorithms, failure detection, and isolated `smcs1` Docker deployment of the **Satellite Mission Control System**.

---

## 1. High-Level Architectural Overview

The platform is engineered as a **9-container distributed microservice architecture** deployed over an isolated Docker bridge network (`smcs1-network`) under Compose project name `smcs1`. Every component runs in an independent container with zero shared process memory and communicates strictly over network protocols:

| Layer | Service(s) | Technology | Primary Responsibilities |
| :--- | :--- | :--- | :--- |
| **Presentation UI** | `frontend` | React 18, Vite 5, Tailwind CSS, Recharts, Lucide | Real-time Mission Control SPA (21 routes), 3s REST polling, live WebSocket `/ws` listener, Vite `/api` and `/ws` proxy to `mission-control:8000` |
| **Control Plane / Orchestrator** | `mission-control` | Python 3.11, FastAPI, Pydantic, SQLAlchemy, gRPC, `aio-pika` | Dynamic Service Registry, 5s/10s Heartbeat Sweeper, `HealthEngine`, AMQP ingestion, `TelemetryObservation` validation, WebSocket broadcaster, gRPC/P2P dispatchers, FA-2 distributed engines |
| **Constellation Nodes** | `satellite-01` .. `satellite-05` | Python 3.11, FastAPI, `grpcio`, `httpx` | Autonomous telemetry generation, adaptive `power_mode`, 2.0s HTTP heartbeats, gRPC Protobuf servicer (`5001`–`5005`), P2P HTTP endpoints (`6001`–`6005`) |
| **Message Broker** | `rabbitmq` | RabbitMQ 3 (`rabbitmq:3-management-alpine`) | AMQP 0-9-1 broker (`5672` internal, `15673` host mgmt UI), fanout exchange `telemetry.exchange` bound to durable queue `telemetry.queue` |
| **Relational Persistence** | `postgres` | PostgreSQL 15 (`postgres:15-alpine`) | Durable storage across 10 ORM tables (`satellites`, `telemetry_logs`, `communication_events`, `fault_logs`, `concept_evidences`, `missions`, `mission_tasks`, `snapshots`, `incidents`, `experiments`) |

---

## 2. Overall System Architecture Diagram

```mermaid
graph TD
    Browser["Web Browser (Host)<br/>http://localhost:3100"]
    UI["frontend (Vite Dev Server / React 18)<br/>Container :3000 -> Host :3100"]
    MC["mission-control (FastAPI Backend)<br/>Container :8000 -> Host :8100"]
    PG[("postgres (PostgreSQL 15)<br/>Internal :5432<br/>Volume: smcs1-database-data")]
    RMQ[("rabbitmq (AMQP Broker)<br/>Internal :5672 | Mgmt Host :15673<br/>Volume: smcs1-rabbitmq-data")]

    SAT1["satellite-01 (SAT-01)<br/>gRPC:5001 | P2P:6001"]
    SAT2["satellite-02 (SAT-02)<br/>gRPC:5002 | P2P:6002"]
    SAT3["satellite-03 (SAT-03)<br/>gRPC:5003 | P2P:6003"]
    SAT4["satellite-04 (SAT-04)<br/>gRPC:5004 | P2P:6004"]
    SAT5["satellite-05 (SAT-05)<br/>gRPC:5005 | P2P:6005"]

    Browser -->|HTTP & WebSocket| UI
    UI -->|"/api/* & /ws Vite Proxy"| MC
    MC <-->|"AsyncPG / Psycopg2 ORM"| PG
    MC <-->|"AMQP Publish & Consume"| RMQ

    SAT1 -->|"POST /register & /heartbeat"| MC
    SAT2 -->|"POST /register & /heartbeat"| MC
    SAT3 -->|"POST /register & /heartbeat"| MC
    SAT4 -->|"POST /register & /heartbeat"| MC
    SAT5 -->|"POST /register & /heartbeat"| MC

    MC <-->|"Binary gRPC / HTTP Fallback"| SAT1
    MC <-->|"Binary gRPC / HTTP Fallback"| SAT2
    MC <-->|"Binary gRPC / HTTP Fallback"| SAT3
    MC <-->|"Binary gRPC / HTTP Fallback"| SAT4
    MC <-->|"Binary gRPC / HTTP Fallback"| SAT5

    SAT1 <==>|"Direct P2P HTTP :600x"| SAT4
    SAT2 <==>|"Direct P2P HTTP :600x"| SAT3
```

---

## 3. Frontend Architecture (`frontend/`)

The frontend is a React 18 Single-Page Application served via Vite (`frontend/vite.config.js`) with reverse-proxy forwarding so browsers only communicate with a single origin (`http://localhost:3100`):

- **Root Controller ([`frontend/src/App.jsx`](../frontend/src/App.jsx))**:
  - Maintains central fleet state (`satellites`, `systemHealth`, `observatoryStats`, `activeFaults`) refreshed on a 3-second polling interval and triggered immediately upon structural WebSocket events (`FAULT_INJECTED`, `FAULTS_CLEARED`, `SATELLITE_STATUS_CHANGED`, `LEADER_ELECTION_COMPLETED`, `HEARTBEAT_TIMEOUT`, `NODE_SUSPECTED`, `NODE_DISCONNECTED`, `TASK_REASSIGNED`, `MUTEX_REQUEST_PROCESSED`, `SNAPSHOT_COMPLETED`, `AUTONOMOUS_REALLOCATION_COMPLETED`).
  - Opens a persistent auto-reconnecting WebSocket connection to `/ws` (3s reconnect backoff) and validates incoming `TELEMETRY_UPDATED` payloads against required numeric measurement keys (`battery`, `temperature`, `cpu_usage`, `memory_usage`, `signal_strength`) before appending up to 35 rolling time-series chart samples (`telemetryHistory`). No synthetic fallback numbers are fabricated if metrics are missing.
  - Renders persistent chrome (`Header.jsx`, `Sidebar.jsx`) alongside global modals (`SatelliteDetailModal.jsx`, `EventTraceDrawer.jsx`).
- **Vite Reverse Proxy ([`frontend/vite.config.js`](../frontend/vite.config.js))**:
  - Reads `VITE_BACKEND_TARGET` (configured as `http://mission-control:8000` in Docker Compose, defaulting cleanly across container DNS).
  - Proxies `/api/*` and WebSocket `/ws` (`ws: true`) to Mission Control, avoiding CORS complexity for browser clients.
- **Navigation & Routed Pages**:
  - **11 Primary Sidebar Routes**: `/`, `/registry`, `/topology`, `/telemetry`, `/tasks`, `/observatory`, `/runtime-observability`, `/incidents`, `/faults`, `/partition`, `/multimedia`.
  - **10 Direct / Specialized Routes**: `/clocks`, `/ring-election`, `/mutex`, `/snapshots`, `/failure-intelligence`, `/experiments`, `/replay`, `/concepts`, `/middleware`, `/demo-center`.

---

## 4. Backend Service Architecture (`backend/`)

The FastAPI backend ([`backend/main.py`](../backend/main.py)) initializes database tables and background tasks during its async `lifespan` startup hook:

1. **`init_db()`** ([`backend/database/db.py`](../backend/database/db.py)): Creates relational tables cleanly at startup using SQLAlchemy `Base.metadata.create_all`.
2. **`rabbitmq_manager.connect()`** & **`rabbitmq_manager.register_listener(handle_incoming_telemetry)`**: Connects with retry/backoff to `amqp://guest:guest@rabbitmq:5672/` (falling back to an internal `asyncio.Queue` only if the AMQP broker is unreachable) and binds `telemetry.exchange` (`fanout`) -> `telemetry.queue` (`durable=True`).
3. **`heartbeat_sweeper_task()`**: Runs continuously every `SWEEP_INTERVAL_SECONDS` (`3.0s`) calling `global_registry.sweep_failures()`, flagging missing heartbeats (`> 5.0s` -> `SUSPECTED`, `> 10.0s` -> `DISCONNECTED`) and broadcasting correlated `NODE_SUSPECTED` / `NODE_DISCONNECTED` events over `/ws`.

```mermaid
graph LR
    subgraph "Backend FastAPI Control Plane"
        API["FastAPI REST + WS Router<br/>backend/main.py (50 REST + /ws)"]
        REG["SatelliteRegistry<br/>In-Memory Registry & Ring Leader"]
        HE["HealthEngine<br/>5-Metric Weighted Scorer"]
        FS["FaultSimulator<br/>Fault Overrides & Partitions"]
        GRPC["GRPCClientManager<br/>Proto Stub + HTTP Fallback"]
        RMQ_MGR["RabbitMQManager<br/>AMQP Producer/Consumer"]
        WS_MGR["ConnectionManager<br/>WebSocket Fanout Pool"]
    end

    subgraph "FA-2 Distributed Systems Engines"
        CLK["DistributedClockManager<br/>Physical / Lamport / Vector"]
        MTX["RicartAgrawalaMutex<br/>Distributed CS Arbitration"]
        SNAP["SnapshotManager<br/>Chandy-Lamport Global Cut"]
        REALLOC["TaskReallocationEngine<br/>Deterministic Candidate Scoring"]
        FI["FailureIntelligence & Predictive<br/>12-Class Classifier"]
        INC["IncidentReplay & ExperimentLab<br/>Persisted Timeline & Benchmarks"]
    end

    API --> REG
    API --> HE
    API --> FS
    API --> GRPC
    API --> RMQ_MGR
    API --> WS_MGR
    API --> CLK
    API --> MTX
    API --> SNAP
    API --> REALLOC
    API --> FI
    API --> INC
    RMQ_MGR -->|"handle_incoming_telemetry"| HE
    RMQ_MGR -->|"TELEMETRY_UPDATED"| WS_MGR
```

---

## 5. Multi-Protocol Communication & Data Flow

To model real-world aerospace distributed systems patterns, distinct communication channels serve distinct workloads (also visualized in [`/middleware`](../screenshots/infrastructure/middleware-architecture.png)):

```mermaid
flowchart LR
    SAT["Satellite Node<br/>(2.0s Step Loop)"] -->|"1. POST /api/satellites/heartbeat"| MC_HB["Mission Control<br/>receive_heartbeat()"]
    MC_HB -->|"2. Update registry & HealthEngine"| REG["SatelliteRegistry"]
    MC_HB -->|"3. Publish AMQP JSON"| EX["RabbitMQ<br/>telemetry.exchange (fanout)"]
    EX -->|"4. Route to durable queue"| Q["telemetry.queue"]
    Q -->|"5. aio-pika Consumer"| VAL["handle_incoming_telemetry()<br/>TelemetryObservation Validation"]
    VAL -->|"6. Validated observation"| WS["ConnectionManager<br/>broadcast(/ws)"]
    WS -->|"7. Live JSON push"| REACT["React LiveTelemetryPage<br/>4 Rolling Recharts Graphs"]
```

### Protocol Breakdown

1. **HTTP/1.1 REST (Control & Discovery)**: Satellites register (`POST /api/satellites/register`) with boot retry loops so startup ordering races against FastAPI/PostgreSQL never fail registration, then post heartbeats every `2.0s`. The React frontend queries `/api/*` endpoints via Vite proxy.
2. **RabbitMQ AMQP 0-9-1 (Telemetry Ingestion)**: Incoming telemetry from `receive_heartbeat()` is published to `telemetry.exchange` (`fanout`) -> `telemetry.queue` and consumed asynchronously by `handle_incoming_telemetry()`, which enforces `TelemetryObservation` numeric range validation (`battery` 0..100, `temperature` -100..150, `cpu_usage` 0..100, `memory_usage` 0..100, `signal_strength` 0..100) before updating registry state and broadcasting `TELEMETRY_UPDATED`.
3. **WebSockets `/ws` (Real-Time Stream Push)**: `ConnectionManager` maintains active frontend subscribers and tracks `messages_per_second`, `total_messages_sent`, and `active_clients`.
4. **Binary gRPC / Protobuf (`proto/satellite.proto`)**: `GRPCClientManager` invokes unary `GetHealth()`, `Ping()`, and `GetSatelliteInfo()` RPCs directly over HTTP/2 to `satellite-0x:500x` with automatic HTTP RPC fallback on `satellite-0x:600x/rpc/{method}` if native stubs raise an exception.
5. **Direct P2P Inter-Satellite Cross-Links (`6001`–`6005`)**: On `POST /api/p2p/send`, Mission Control resolves endpoint addresses from `SatelliteRegistry` and triggers `POST http://{src_address}:{src_p2p}/p2p/send_to_peer`; the source container opens a direct HTTP/TCP request to `http://{dst_address}:{dst_p2p}/p2p/receive` without payload relaying through Mission Control.
6. **WebRTC Signaling (`/api/webrtc/*`)**: Manages SDP Offer/Answer exchange and ICE candidate registration for simulated orbital camera stream metadata while the UI renders a synchronized live HUD canvas correlated with `/api/satellites`.

![Middleware Abstraction Layers](../screenshots/infrastructure/middleware-architecture.png)

---

## 6. Frontend/Backend & Real-Time Communication Flow

```mermaid
sequenceDiagram
    autonumber
    participant UI as React SPA (App.jsx)
    participant Vite as Vite Proxy (:3100)
    participant API as FastAPI (:8100 -> :8000)
    participant RMQ as RabbitMQ (:5672)
    participant SAT as Satellite Container

    UI->>Vite: Open WebSocket ws://localhost:3100/ws
    Vite->>API: Upgrade /ws
    loop Every 2.0s (Per Satellite)
        SAT->>API: POST /api/satellites/heartbeat
        API->>RMQ: Publish to telemetry.exchange
        RMQ-->>API: Consume from telemetry.queue
        API->>API: Validate TelemetryObservation + HealthEngine
        API-->>UI: Push TELEMETRY_UPDATED JSON
    end
    loop Every 3.0s
        UI->>API: GET /api/satellites, /api/health, /api/observatory/stats, /api/faults
        API-->>UI: Current constellation state
    end
```

---

## 7. Satellite & Mission Task Lifecycle

```mermaid
stateDiagram-v2
    [*] --> HEALTHY: Satellite registers via POST /api/satellites/register
    HEALTHY --> WARNING: HealthEngine score 70.0% - 89.9%
    HEALTHY --> CRITICAL: HealthEngine score < 70.0% or TEMP_SPIKE/BATTERY_DRAIN
    WARNING --> CRITICAL: Further metric degradation
    CRITICAL --> HEALTHY: Telemetry normalizes / Fault cleared
    WARNING --> HEALTHY: Telemetry normalizes

    HEALTHY --> SUSPECTED: Missing heartbeat > 5.0s (Sweeper)
    WARNING --> SUSPECTED: Missing heartbeat > 5.0s
    CRITICAL --> SUSPECTED: Missing heartbeat > 5.0s
    SUSPECTED --> DISCONNECTED: Missing heartbeat > 10.0s (Sweeper)
    DISCONNECTED --> HEALTHY: Container restarts / heartbeats resume
```

When a satellite transitions to `DISCONNECTED` during failure recovery or `POST /api/simulation/execute`, `TaskReallocationEngine` protects mission continuity:

```mermaid
sequenceDiagram
    autonumber
    participant SIM as FailureSimulator
    participant REG as SatelliteRegistry
    participant ELEC as ElectionManager
    participant REALLOC as TaskReallocationEngine
    participant MTX as RicartAgrawalaMutex
    participant INC as IncidentReplayEngine

    SIM->>REG: Mark target_node DISCONNECTED
    alt target_node == current_leader
        SIM->>ELEC: execute_ring_election()
        ELEC->>REG: Traverse active ring (bypass DISCONNECTED)
        ELEC-->>SIM: Elect highest active ID (e.g. SAT-04)
    end
    SIM->>REALLOC: execute_reallocation_for_failed_node()
    REALLOC->>REALLOC: Filter candidates by required_capabilities & rank suitability score
    loop For each affected task
        REALLOC->>MTX: request_resource(best_candidate, task_id)
        MTX-->>REALLOC: CRITICAL_SECTION_ENTERED (Lamport T_i)
        REALLOC->>REALLOC: Transfer task owner + update Vector Clock
        REALLOC->>MTX: release_resource(best_candidate, task_id)
    end
    SIM->>INC: create_incident_record(timeline, duration_ms)
    INC-->>SIM: Persisted Incident ID (PostgreSQL incidents table)
```

---

## 8. Database Architecture (`backend/database/`)

SQLAlchemy models in [`backend/database/models.py`](../backend/database/models.py) define **10 relational tables**:

| Table | ORM Class | Primary Purpose |
| :--- | :--- | :--- |
| `satellites` | `SatelliteModel` | Satellite node registry metadata and latest status |
| `telemetry_logs` | `TelemetryLog` | Historical time-series telemetry snapshot rows |
| `communication_events` | `CommunicationEvent` | Persisted gRPC, P2P, RabbitMQ, WebSocket, and Ring Election events with `correlation_id` |
| `fault_logs` | `FaultInjectionLog` | Active/historical injected faults (`fault_type`, `target_node`, `source`) |
| `concept_evidences` | `ConceptEvidence` | Concept verification artifacts with Lamport/Vector clock metadata |
| `missions` | `MissionModel` | High-level orbital missions (`MIS-EARTH-OBS`, etc.) |
| `mission_tasks` | `MissionTaskModel` | First-class mission tasks (`T-047`..`T-051`) with capabilities & vector clock JSON |
| `snapshots` | `SnapshotModel` | Chandy-Lamport consistent global cuts (`global_state_json`, `channel_states_json`) |
| `incidents` | `IncidentModel` | Persisted multi-step failure/recovery timelines (`event_timeline_json`) |
| `experiments` | `ExperimentModel` | Multi-iteration resilience experiment benchmark runs |

Two DB access modes coexist in [`backend/database/db.py`](../backend/database/db.py):
- **Async Engine (`AsyncSessionLocal` / `get_db`)**: Uses `postgresql+asyncpg://...` in Docker (or `sqlite+aiosqlite:///./satellite_system.db` locally) for FastAPI route dependencies (`POST /api/p2p/send`, `POST /api/election/ring`, `POST /api/faults/inject`).
- **Sync Context (`SyncSessionLocal` / `get_db_context`)**: Automatically translates `postgresql+asyncpg://` to `postgresql+psycopg2://` so synchronous FA-2 managers (`TaskManager`, `SnapshotManager`, `IncidentReplayEngine`, `ExperimentLab`) persist records into the same PostgreSQL database (`incidents`, `snapshots`, `missions`, `mission_tasks`, `experiments`).

---

## 9. Isolated Docker Deployment Topology (`smcs1`)

To prevent any host port, container name, bridge network, or persistent volume collisions with sibling projects on the same host machine, [`docker-compose.yml`](../docker-compose.yml) is configured under project `smcs1`:

```mermaid
graph TB
    subgraph Host["Docker Host Machine"]
        P3100["Host Port :3100"]
        P8100["Host Port :8100"]
        P15673["Host Port :15673"]
    end

    subgraph Net["Isolated Bridge Network: smcs1-network"]
        FE["smcs1-frontend-1<br/>:3000"]
        BE["smcs1-mission-control-1<br/>:8000"]
        PG["smcs1-postgres-1<br/>:5432 (internal only)"]
        RMQ["smcs1-rabbitmq-1<br/>:5672 (internal), :15672"]
        SATS["smcs1-satellite-01..05-1<br/>:5001..5005, :6001..6005 (internal only)"]
    end

    V1[("Volume: smcs1-database-data")]
    V2[("Volume: smcs1-rabbitmq-data")]

    P3100 --> FE
    P8100 --> BE
    P15673 --> RMQ
    FE --> BE
    BE --> PG
    BE --> RMQ
    SATS <--> BE
    PG --- V1
    RMQ --- V2
```

---

## 10. Security Boundaries & Persistence Considerations

- **No Host-Exposed Internal Ports**: PostgreSQL (`5432`), RabbitMQ AMQP (`5672`), and satellite node gRPC/P2P ports (`5001`–`5005`, `6001`–`6005`) are declared with Compose `expose:` rather than `ports:`, making them reachable only by containers attached to `smcs1-network`.
- **Simulation vs. Real Spacecraft**: All telemetry, fault injections, network partitions, orbital telemetry streams, and command dispatches are software simulations confined to the Docker/local environment. No RF or hardware spacecraft interfaces exist.
- **Persistence Scope**: Durable entities (communication events, mission tasks, snapshots, incidents, and RabbitMQ exchanges) persist inside `smcs1-database-data` and `smcs1-rabbitmq-data`. Live `SatelliteRegistry` registrations (`last_heartbeat`, active volatile overrides) remain in-memory on `mission-control` and repopulate automatically within ~2 seconds when satellite containers send heartbeats.
- **CORS & Auth**: FastAPI currently enables permissive CORS (`allow_origins=["*"]`) for local/container development and does not enforce operator authentication or TLS termination (see [Development & Testing](DEVELOPMENT_AND_TESTING.md) and [Docker & Deployment](DOCKER_AND_DEPLOYMENT.md) for production hardening guidance).
