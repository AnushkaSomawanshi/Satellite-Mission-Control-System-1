# Deep Technical Reference — Algorithms, Data Models & Distributed Mechanics

A detailed engineering reference explaining the internal schemas, validation boundaries, mathematical scoring formulas, distributed algorithms, persistence models, design trade-offs, and known limitations in the **Satellite Mission Control System (`ORBITTRACK`)**.

---

## 1. Core Data Models & Pydantic Validation Contracts

### 1.1 Pydantic Ingress Schemas ([`backend/models/schemas.py`](../backend/models/schemas.py))

All external telemetry and control requests pass through explicit Pydantic v2 models before mutating registry or WebSocket state:

- **`TelemetryObservation`** (strict physical bounds — rejects missing or out-of-range fields):
  - `satellite_id: str`
  - `battery: float` (`ge=0.0, le=100.0`)
  - `temperature: float` (`ge=-100.0, le=150.0`)
  - `cpu_usage: float` (`ge=0.0, le=100.0`)
  - `memory_usage: float` (`ge=0.0, le=100.0`)
  - `signal_strength: float` (`ge=0.0, le=100.0`)
  - `power_mode: Optional[str]`
- **`HeartbeatRequest`**: Extends registration identity (`satellite_id`, `node_id`, `address`, `grpc_port`, `p2p_port`) with required bounded telemetry measurements matching `TelemetryObservation`. Missing measurements raise `422 Unprocessable Entity` rather than substituting synthetic values.
- **`RegistrationRequest`**: Node bootstrap metadata (`satellite_id`, `node_id`, `hostname`, `address`, `grpc_port`, `p2p_port`, optional `capabilities`).
- **`RPCInvokeRequest`**: `target_satellite_id`, `method` (`GetHealth`, `Ping`, `GetSatelliteInfo`, `ExecuteCommand`), optional JSON `payload`, `timeout` (default `3.0s`).
- **`P2PSendRequest`**: `source_satellite_id`, `destination_satellite_id`, `message_type` (default `"TELEMETRY_SYNC"`), `payload`, `ttl` (default `5`).
- **`FaultInjectRequest`**: `fault_type`, `target_node`, optional `parameters`.
- **`WebRTCOfferRequest` & `WebRTCICECandidateRequest`**: SDP offer string (`offer_sdp`), `peer` identifier, and ICE candidate dictionary mapped to `session_id`.

### 1.2 In-Memory Registry Record ([`backend/registry/service_registry.py`](../backend/registry/service_registry.py))

`SatelliteRegistration` stores live runtime state per registered satellite:
- **Identity & Endpoints**: `satellite_id`, `node_id`, `hostname`, `address`, `grpc_port`, `p2p_port`, `capabilities`.
- **Health & Telemetry**: `status` (`HEALTHY`, `WARNING`, `CRITICAL`, `SUSPECTED`, `DISCONNECTED`, `OFFLINE`), `health_score`, `battery`, `temperature`, `cpu_usage`, `memory_usage`, `signal_strength`.
- **Liveness Forensics**: `registered_at`, `last_heartbeat`, `suspected_timestamp`, `disconnected_timestamp`, `failure_timestamp`, `recovery_timestamp`, `detection_latency_ms`, `recovery_time_ms`, `failure_source`, `partition_group`, `last_correlation_id`.

### 1.3 Relational Database Models ([`backend/database/models.py`](../backend/database/models.py))

10 SQLAlchemy tables persist operational artifacts across restarts:
1. `satellites` (`SatelliteModel`)
2. `telemetry_logs` (`TelemetryLog`)
3. `communication_events` (`CommunicationEvent`) — stores `event_id`, `correlation_id`, `event_type`, `source`, `destination`, `protocol`, `latency_ms`, `status`, `payload_json`
4. `fault_logs` (`FaultInjectionLog`)
5. `concept_evidences` (`ConceptEvidence`)
6. `missions` (`MissionModel`)
7. `mission_tasks` (`MissionTaskModel`) — stores `task_id`, `mission_id`, `required_capabilities_json`, `current_owner`, `previous_owner`, `vector_clock_json`, `lamport_timestamp`
8. `snapshots` (`SnapshotModel`) — Chandy-Lamport state cuts (`global_state_json`, `channel_states_json`)
9. `incidents` (`IncidentModel`) — timeline playback records (`event_timeline_json`, `affected_tasks_json`)
10. `experiments` (`ExperimentModel`) — benchmark execution runs

---

## 2. Satellite Autonomy & Adaptive Telemetry ([`satellites/satellite_node.py`](../satellites/satellite_node.py))

Each satellite runs an independent asynchronous FastAPI + gRPC node process:
- **Startup Retry Loop**: Loops calling `POST {REGISTRY_URL}/api/satellites/register` every `2.0s` until registration succeeds, eliminating container boot race conditions against Mission Control and PostgreSQL.
- **Dynamic Power Modes**: `step_telemetry()` evolves `battery`, `temperature`, `cpu_usage`, `memory_usage`, and `signal_strength` with autonomous `power_mode` transitions (`NORMAL`, `POWER_SAVING`, `THERMAL_PROTECTION`).
- **Dual Server Exposure**:
  - **Binary gRPC Servicer**: Listens on `GRPC_PORT` (`5001`–`5005`) implementing `proto/satellite.proto` (`GetHealth`, `Ping`, `GetSatelliteInfo`, `GetTelemetry`, `ExecuteCommand`, `SendP2PMessage`).
  - **Direct P2P & HTTP RPC Listener**: Listens on `P2P_PORT` (`6001`–`6005`) serving `/p2p/receive`, `/p2p/send_to_peer`, `/p2p/gossip`, `/p2p/state`, and `/rpc/{method}`.

---

## 3. Multi-Metric Health Scoring Formula (`HealthEngine`)

[`backend/services/health_engine.py`](../backend/services/health_engine.py) computes a deterministic `0.0–100.0` health score from five weighted components:

$$\text{Health Score} = \text{clamp}\left(S_{\text{battery}} + S_{\text{temp}} + S_{\text{cpu}} + S_{\text{memory}} + S_{\text{signal}},\, 0.0,\, 100.0\right)$$

| Metric | Max Points | Optimal Operating Band | Degradation Rule |
| :--- | :---: | :--- | :--- |
| **Battery** | `25.0` | `>= 70%` | `30–69%`: `25 * (battery / 70)`; `< 30%`: `10 * (battery / 30)` |
| **Temperature** | `25.0` | `15°C – 45°C` | `0–14.9°C`: `25 * (temp / 15)`; `45.1–75°C`: `25 * (1 - (temp - 45)/30)`; `> 75°C`: `0.0` |
| **CPU Usage** | `20.0` | `<= 70%` | `70.1–95%`: `20 * (1 - (cpu - 70)/25)`; `> 95%`: `2.0` |
| **Memory Usage** | `15.0` | `<= 80%` | `> 80%`: `15 * (1 - (memory - 80)/20)` |
| **Signal Strength** | `15.0` | `>= 60%` | `< 60%`: `15 * (signal / 60)` |

Classification thresholds:
- `>= 90.0%` -> **`HEALTHY`**
- `70.0% – 89.9%` -> **`WARNING`**
- `< 70.0%` -> **`CRITICAL`**
- `is_online=False` -> **`OFFLINE`** (`0.0%`)

---

## 4. Heartbeat Failure Detector & Beacon Protocol

- **Sweeper Task (`heartbeat_sweeper_task`)**: Runs every `3.0s` (`SWEEP_INTERVAL_SECONDS`):
  - If `heartbeat_age > 5.0s`: transitions node from active state to **`SUSPECTED`** and emits `NODE_SUSPECTED` over `/ws`.
  - If `heartbeat_age > 10.0s` (`HEARTBEAT_TIMEOUT_SECONDS`): marks node **`DISCONNECTED`**, sets `health_score = 0.0`, records `detection_latency_ms`, and emits `NODE_DISCONNECTED`.
  - When heartbeats resume, `update_heartbeat()` restores **`HEALTHY`/`WARNING`/`CRITICAL`** based on fresh telemetry and logs `[RECOVERY]` along with `recovery_time_ms`.
- **FA-2 Beacon State Machine ([`backend/services/beacon_service.py`](../backend/services/beacon_service.py))**: Maps heartbeat age, simulated RTT (`> 200ms`), and packet loss (`> 20%`) into explicit beacon states (`HEALTHY`, `DEGRADED`, `SUSPECTED`, `UNREACHABLE`, `FAILED`, `RECOVERING`) to distinguish transport link degradation from crash-stop node failure.

---

## 5. Distributed Algorithms Implementation

### 5.1 Physical, Lamport, and Vector Clocks ([`backend/services/distributed_clocks.py`](../backend/services/distributed_clocks.py))

1. **Physical Clock Synchronization (`PhysicalClock`)**: Implements Christian's algorithm using a reference server timestamp and per-node round-trip delay (`RTT`):
   $$\hat{T}_{\text{ref}} = T_{\text{ref}} + \frac{\text{RTT}}{2}, \quad \text{Offset} = \hat{T}_{\text{ref}} - T_{\text{local}}, \quad \text{Residual Error} = \pm \frac{\text{RTT}}{2}$$
2. **Lamport Logical Clocks (`LamportClock`)**: Monotonically increments per local event (`increment()`) and synchronizes on message delivery (`update(received)` setting `max(local, received) + 1`).
3. **Vector Clocks (`VectorClock`)**: Maintains a 5-element vector indexed by `["SAT-01" .. "SAT-05"]`. Supports causality comparison (`A -> B`, `B -> A`, `EQUAL`, or `CONCURRENT (A || B)`) and element-wise maximum `merge()` for reconciliation.

### 5.2 Ring Leader Election ([`backend/registry/service_registry.py`](../backend/registry/service_registry.py))

- Logical ring order: `SAT-01 -> SAT-02 -> SAT-03 -> SAT-04 -> SAT-05 -> SAT-01`.
- Rotates ring starting at `initiator_id` and evaluates every node:
  - Active nodes (`status != "OFFLINE"` and not `DISCONNECTED`) append to `visited_active` and record `PASSED_ELECTION_MSG` trace entries.
  - Failed/offline nodes append to `bypassed_failed` and record `NODE_OFFLINE_BYPASSED`.
- Elects $\max(\text{visited\_active})$ (`SAT-05` normally; `SAT-04` if `SAT-05` is failed) in $O(N)$ steps, updates `global_registry.current_leader`, persists a `CommunicationEvent`, and broadcasts `LEADER_ELECTION_COMPLETED`.

### 5.3 Ricart-Agrawala Mutual Exclusion ([`backend/services/mutex_manager.py`](../backend/services/mutex_manager.py))

- Arbitrates task ownership claims (`POST /api/mutex/request`) by advancing the requester's Lamport clock $T_i$, broadcasting logical `REQUEST(resource_id, T_i, requester_id)` checks to all online peer nodes, collecting `REPLY_GRANTED` or `DEFERRED` responses if another peer holds the lock, and recording `CRITICAL_SECTION_ENTERED` when all active peers grant permission.
- Releases locks via `release_resource()` / `POST /api/mutex/release`.

### 5.4 Chandy-Lamport Global State Snapshot ([`backend/services/snapshot_manager.py`](../backend/services/snapshot_manager.py))

- Captures a consistent global state cut without pausing live satellites:
  - Records every satellite's local metrics (`health_score`, `battery`, `temperature`, `cpu_usage`, `memory_usage`, `signal_strength`), Lamport timestamp, and Vector Clock.
  - Records active `MissionTask` assignments, active mutex locks, current coordinator ID, and incoming channel state (`channel_states`) including in-transit channel payloads (`SAT-02->SAT-03`), then persists the cut to `SnapshotModel`.

### 5.5 Deterministic Task Reallocation ([`backend/services/reallocation_engine.py`](../backend/services/reallocation_engine.py))

When a satellite node fails during `execute_scenario()` or `/api/reallocate/execute/{node_id}`, orphaned tasks (`T-047`..`T-051`) are filtered by `SATELLITE_CAPABILITIES` (`CAMERA`, `THERMAL`, `RELAY`, `COMPUTE`) and scored transparently:

$$\text{Suitability} = 0.30\,(\text{Health}) + 0.25\,(\text{Capability Match}) + 0.20\,(\text{Battery/CPU Capacity}) + 0.15\,(\text{Signal Quality}) + 0.10\,(\text{Priority Match})$$

Eligible candidates must achieve `100%` required capability match (`cap_match_ratio == 1.0`). The highest-scoring candidate acquires a Ricart-Agrawala lock on the task, receives ownership with an incremented Lamport & Vector Clock, and releases the lock.

### 5.6 Failure Intelligence, Predictive Health & Partition Reconciliation

- **12-Class Failure Intelligence ([`backend/services/failure_intelligence.py`](../backend/services/failure_intelligence.py))**: Evaluates `battery < 20%` (`battery_degradation`), `temperature > 80°C` (`thermal_overload`), `cpu_usage > 95%` (`cpu_overload`), heartbeat age `> 10s` (`heartbeat_failure`), coordinator faults (`coordinator_failure`), or link issues (`communication_failure`).
- **Predictive Preemption ([`backend/services/predictive_health.py`](../backend/services/predictive_health.py))**: Flags early degradation warnings (`battery < 30%`, `temperature > 75°C`, `cpu > 85%`, `signal < 65%`) and recommends preemptive migration of tasks owned by at-risk nodes.
- **Partition Split & Deterministic Reconciliation ([`backend/services/partition_reconciliation.py`](../backend/services/partition_reconciliation.py))**: Splits nodes into Group A vs Group B, advances divergent vector clocks independently to produce concurrent vectors ($A \parallel B$), and merges all vectors via element-wise `max` on heal.

---

## 6. Fault Injection & Incident Simulation

[`backend/faults/fault_simulator.py`](../backend/faults/fault_simulator.py) supports dynamic fault modes:
- `STOP_NODE` / `STOP`: Sets registry status `DISCONNECTED` (`health_score = 0.0`).
- `RESTART_NODE` / `RESTART`: Restores `HEALTHY` (`100.0%`).
- `HIGH_LATENCY`: Delays outbound RPC/P2P calls by `latency_ms` (default `500ms`).
- `PACKET_LOSS`: Emulates link packet loss percentage (`loss_pct`, default `20%`).
- `TEMP_SPIKE`: Sets core temperature override (`85.0°C`, `CRITICAL`, `45.0%`).
- `BATTERY_DRAIN`: Sets battery override (`15.0%`, `CRITICAL`, `30.0%`).
- `CPU_OVERLOAD`: Sets CPU override (`98.0%`, `WARNING`, `65.0%`).
- `NETWORK_PARTITION`: Records `Partition A` vs `Partition B` splits.

`FailureSimulator.execute_scenario()` in [`backend/services/simulation_engine.py`](../backend/services/simulation_engine.py) executes the fault, runs Ring Leader Election if the failed node is coordinator, performs `TaskReallocationEngine` migration, computes `ResilienceEngine` continuity metrics, and persists a multi-step timeline record into PostgreSQL (`IncidentModel`) for replay in `/incidents`.

---

## 7. Unit 4 Infrastructure & Security Modules

- **Distributed Storage (`backend/services/distributed_storage.py`)**, **Serverless Event Functions (`backend/services/serverless_processor.py`)**, and **MapReduce Health Analytics (`backend/services/hadoop_analytics.py`)**: Provide in-platform simulations accessible via `/api/unit4/*` endpoints demonstrating chunked artifact storage, event-driven serverless invocation logs, and batch map-reduce job summaries.
- **Security Audit (`backend/services/security_audit.py`)**: Records simulated cryptographic signing verification checks exposed at `/api/security/audit` and `/api/security/verify`.
- **Kubernetes Manifests ([`k8s/`](../k8s/))**: Illustrative manifests (`configmap.yaml`, `backend-deployment.yaml`, `satellites-deployment.yaml`) targeting namespace `orbital-mission`. *(Note: `k8s/` probes reference `/health` rather than `/api/health` and cover `SAT-01` and `SAT-05` as templates rather than a complete 9-service Helm chart.)*

---

## 8. Design Trade-offs & Known Limitations

1. **In-Memory Registry vs. Full DB State Sync**: FastAPI stores active heartbeat timestamps (`SatelliteRegistry`) in process memory for sub-millisecond reads, while PostgreSQL persists structural events (`CommunicationEvent`, `MissionTaskModel`, `SnapshotModel`, `IncidentModel`). If `mission-control` restarts cleanly while satellites stay up, satellites auto-recover in `SatelliteRegistry` within ~2 seconds via incoming `/api/satellites/heartbeat` posts.
2. **`/api/health` vs. UI Status Counting**: The `/api/health` endpoint counts nodes whose exact status string is `"OFFLINE"`, whereas the heartbeat sweeper sets missing nodes to `"DISCONNECTED"`. Frontend views (`MissionOverview.jsx`, `ConstellationMap.jsx`) account for both `"OFFLINE"` and `"DISCONNECTED"`.
3. **gRPC & HTTP RPC Fallback**: `GRPCClientManager` invokes binary gRPC on `grpc_port` (`5001`–`5005`) and transparently falls back to HTTP RPC on `p2p_port` (`6001`–`6005`) if native stub calls fail.
4. **Telemetry Validation Enforcement**: Following the telemetry integrity hardening (`TelemetryObservation` Pydantic bounds), invalid or partial payloads are rejected instead of backfilling placeholder values in UI charts; live charts on `/telemetry` populate only as real WebSocket `TELEMETRY_UPDATED` frames arrive while the session is open.
5. **Authentication Boundary**: API endpoints and WebSockets do not currently enforce JWT/OAuth operator authentication and assume trusted local or isolated Docker network deployment.
6. **Gossip Hostnames**: In `satellites/satellite_node.py`, `propagate_gossip()` still references `sat-0{i}` Docker hostnames whereas Docker Compose defines services `satellite-01`..`satellite-05` (`Network Gossip` background propagation logs are resilient/best-effort).
