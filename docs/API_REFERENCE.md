# API Reference — Satellite Mission Control System (`ORBITTRACK`)

Complete specification of the **50 REST endpoints** and **1 WebSocket stream (`/ws`)** exposed by FastAPI (`backend/main.py`).

---

## 1. Base URLs & Interactive Documentation

- **Docker Host Backend Base URL (`smcs1`)**: `http://localhost:8100` (API prefix: `/api`)
- **Vite Frontend Proxy URL (`smcs1`)**: `http://localhost:3100/api` (transparently proxied to `mission-control:8000`)
- **WebSocket Endpoint (`smcs1`)**: `ws://localhost:8100/ws` (or `ws://localhost:3100/ws` via Vite proxy)
- **Swagger OpenAPI UI**: `http://localhost:8100/docs`
- **ReDoc OpenAPI UI**: `http://localhost:8100/redoc`

> **Authentication & Validation**: Currently endpoints are open (no bearer/JWT middleware enforced) for local/Docker instrumentation. Request payloads backed by Pydantic models return HTTP `422 Unprocessable Entity` on invalid/missing fields; domain lookups missing an entity return HTTP `404 Not Found` (`400 Bad Request` on missing required dict fields like `new_owner`).

---

## 2. Complete Implemented Endpoints Index

### A. Satellite Registry, Heartbeat & Health
| Method | Endpoint | Purpose | Frontend Usage |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/satellites/register` | Register a satellite node with gRPC/P2P ports & capabilities | Satellite bootstrap loop |
| `POST` | `/api/satellites/heartbeat` | Submit telemetry observation & update health + publish to RabbitMQ | `SatelliteNode` every 2.0s |
| `GET` | `/api/satellites` | List all registered satellites and live metrics | `App.jsx` 3s poll, `/registry`, `/topology` |
| `GET` | `/api/satellites/{satellite_id}` | Inspect single satellite record (`404` if unknown) | Satellite detail lookup |
| `GET` | `/api/health` | Return constellation, RabbitMQ, and leader health summary | `Header.jsx`, `phase1_baseline.py` |

### B. Multi-Protocol Communication (gRPC, P2P, WebRTC, Observatory)
| Method | Endpoint | Purpose | Frontend Usage |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/rpc/invoke` | Invoke unary gRPC method (`GetHealth`, `Ping`, `GetSatelliteInfo`) with HTTP RPC fallback; persists `CommunicationEvent` | `/observatory` |
| `POST` | `/api/p2p/send` | Trigger direct node-to-node HTTP/TCP P2P transfer (`6001-6005`); checks partitions & `HIGH_LATENCY` | `/observatory` |
| `POST` | `/api/webrtc/offer` | Process SDP offer and return simulated WebRTC answer session | WebRTC signaling tests |
| `POST` | `/api/webrtc/ice-candidate` | Append ICE network candidate to active WebRTC session | WebRTC signaling |
| `GET` | `/api/webrtc/status` | Inspect active WebRTC peer signaling state | `/observatory` |
| `GET` | `/api/observatory/stats` | Return WebSocket metrics, RabbitMQ publish/consume counts, WebRTC, and active fault count | `MissionOverview`, `/observatory` |
| `GET` | `/api/observatory/logs` | Return structured runtime logs (filterable by `?service=...`) | `/runtime-observability` |
| `GET` | `/api/events/{correlation_id}` | Return 8-layer trace steps for a correlation ID (`EVT-...`) | `EventTraceDrawer.jsx` |

### C. Consensus, Mutual Exclusion & Snapshots
| Method | Endpoint | Purpose | Frontend Usage |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/election/ring` | Execute Ring Leader Election (`?initiator_id=SAT-01`), bypass offline nodes, update leader, persist event | `/observatory`, `/ring-election` |
| `POST` | `/api/mutex/request` | Request Ricart-Agrawala distributed critical-section lock (`requester_id`, `resource_id`) | `/mutex` |
| `POST` | `/api/mutex/release` | Release active Ricart-Agrawala lock (`requester_id`, `resource_id`) | `/mutex` |
| `POST` | `/api/snapshots` | Capture Chandy-Lamport consistent global snapshot (`?initiator_id=SAT-01`) & persist to PostgreSQL | `/snapshots` |
| `GET` | `/api/snapshots` | List recorded Chandy-Lamport snapshots | Snapshot history inspection |

### D. Clocks, Partitions, Gossip & Fault Controls
| Method | Endpoint | Purpose | Frontend Usage |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/clocks/synchronize` | Run Christian's physical clock sync round across `SAT-01..05` | `/clocks` |
| `GET` | `/api/clocks/status` | Retrieve physical clock offsets, Lamport clocks, and 5-node vector clocks | `/clocks` |
| `POST` | `/api/clocks/event` | Advance Lamport & Vector Clock on a satellite node (`{"node_id", "event_type"}`) | Clock API instrumentation |
| `POST` | `/api/network/partition` | Inject logical partition split via `FaultSimulator` (`partition_a`, `partition_b`) | `/faults` |
| `POST` | `/api/network/restore` | Clear network partition and reconcile state | `/faults` |
| `GET` | `/api/network/gossip` | Fetch gossip state / partition flags | Network diagnostics |
| `POST` | `/api/partition/simulate` | Simulate Group A vs Group B partition creating concurrent vector clocks ($A \parallel B$) | `/partition` |
| `POST` | `/api/partition/reconcile` | Element-wise max vector clock merge restoring causal consistency | `/partition` |
| `POST` | `/api/faults/inject` | Inject fault (`STOP_NODE`, `RESTART_NODE`, `HIGH_LATENCY`, `PACKET_LOSS`, `TEMP_SPIKE`, `BATTERY_DRAIN`, `CPU_OVERLOAD`) | `/faults` |
| `POST` | `/api/faults/clear` | Clear faults (`?target_node=SAT-03` optional; clears all if omitted) | `/faults` |
| `GET` | `/api/faults` | List active faults, fault history, and partitions | `App.jsx` 3s poll, `/faults` |

### E. Mission Tasks, Failure Intelligence, Incidents & Experiments
| Method | Endpoint | Purpose | Frontend Usage |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/tasks` | List managed mission tasks (`T-047`..`T-051`) and `SATELLITE_CAPABILITIES` | `/tasks` |
| `POST` | `/api/tasks/{task_id}/reassign` | Manually reassign task ownership (`{"new_owner", "reason"}`) | `/tasks` |
| `GET` | `/api/tasks/dependencies` | Inspect task dependency graph & tree | Dependency analysis |
| `GET` | `/api/tasks/downstream/{task_id}` | List downstream dependent tasks for `task_id` | Dependency analysis |
| `GET` | `/api/beacons` | Compute FA-2 beacon protocol states (`HEALTHY`, `DEGRADED`, `SUSPECTED`, `FAILED`, `RECOVERING`) | Beacon telemetry checks |
| `GET` | `/api/failure/classify/{node_id}` | Classify failure among 12 failure categories with root cause & confidence | `/failure-intelligence` |
| `GET` | `/api/predictive/evaluate` | Evaluate constellation early-warning thresholds & preemptive migration suggestions | `/failure-intelligence` |
| `GET` | `/api/impact/analyze/{node_id}` | Analyze blast radius (affected tasks & coordinator role) of a node failing | Impact analysis |
| `POST` | `/api/reallocate/execute/{failed_node_id}` | Score surviving nodes and migrate orphaned tasks via Ricart-Agrawala mutex | Autonomous recovery |
| `GET` | `/api/resilience/scorecard` | Compute `mission_continuity_pct`, `active_satellites_ratio`, and coordinator status | Resilience KPI checks |
| `POST` | `/api/simulation/impact` | Dry-run failure impact simulation (`{"target_node", "scenario_type"}`) | Scenario planning |
| `POST` | `/api/simulation/execute` | Execute failure scenario, run election + task reallocation, and persist incident record | Failure scenarios |
| `GET` | `/api/incidents` | List persisted distributed incident records from PostgreSQL | `/incidents` |
| `GET` | `/api/incidents/{incident_id}` | Retrieve full timeline & payload for an incident (`404` if missing) | `/incidents` |
| `GET` | `/api/experiments/compare` | Compare Ring Election ($O(N)$) vs Bully Election ($O(N^2)$) benchmark metrics | `/experiments` |
| `POST` | `/api/experiments/run` | Execute multi-iteration controlled resilience benchmark (`{"scenario", "iterations"}`) | `/experiments` |

### F. Unit 4 Infrastructure & Security Endpoints
| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/unit4/storage` | List distributed storage simulation artifacts (optional `?category=...`) |
| `POST` | `/api/unit4/serverless` | Trigger simulated serverless event function (`{"function_name", "event_payload"}`) |
| `GET` | `/api/unit4/hadoop` | Execute simulated Hadoop MapReduce analytics summary (`?job_name=...`) |
| `GET` | `/api/security/audit` | Retrieve security audit log entries |
| `POST` | `/api/security/verify` | Verify simulated signed payload event |

---

## 3. Detailed Core Schemas & Real `curl` Examples

### 3.1 `GET /api/health`
Check system health, RabbitMQ connection state, current coordinator, and constellation summary:
```bash
curl -s http://localhost:8100/api/health
```
**Sample `200 OK` Response:**
```json
{
  "status": "HEALTHY",
  "mission_control": "HEALTHY",
  "rabbitmq": "HEALTHY",
  "current_leader": "SAT-05",
  "satellites": {
    "total": 5,
    "healthy": 5,
    "warning": 0,
    "critical": 0,
    "offline": 0
  },
  "timestamp": 1797073737.98
}
```
*(Note: When a satellite container times out via the background sweeper, its status becomes `"DISCONNECTED"`, whereas `/api/health` counts `"OFFLINE"`.)*

### 3.2 `POST /api/satellites/heartbeat`
Validation contract (`HeartbeatRequest` / `TelemetryObservation`):
- `battery`: `0.0 <= float <= 100.0` (required)
- `temperature`: `-100.0 <= float <= 150.0` (required)
- `cpu_usage`: `0.0 <= float <= 100.0` (required)
- `memory_usage`: `0.0 <= float <= 100.0` (required)
- `signal_strength`: `0.0 <= float <= 100.0` (required)

```bash
curl -X POST http://localhost:8100/api/satellites/heartbeat \
  -H "Content-Type: application/json" \
  -d '{
    "satellite_id": "SAT-01",
    "node_id": "NODE-SAT-01-8300",
    "battery": 95.1,
    "temperature": 26.4,
    "cpu_usage": 18.2,
    "memory_usage": 28.4,
    "signal_strength": 96.0
  }'
```
**Validation Error (`422 Unprocessable Entity`):** Missing telemetry keys or out-of-range metrics (e.g., `cpu_usage: 150.0`) are rejected cleanly with FastAPI Pydantic error details.

### 3.3 `POST /api/rpc/invoke`
Invokes binary gRPC (`GetHealth`, `Ping`, `GetSatelliteInfo`) directly against the satellite container:
```bash
curl -X POST http://localhost:8100/api/rpc/invoke \
  -H "Content-Type: application/json" \
  -d '{"target_satellite_id": "SAT-03", "method": "GetHealth", "timeout": 3.0}'
```

### 3.4 `POST /api/p2p/send`
Instructs source satellite container (`600x`) to directly contact destination satellite container (`600y`):
```bash
curl -X POST http://localhost:8100/api/p2p/send \
  -H "Content-Type: application/json" \
  -d '{
    "source_satellite_id": "SAT-01",
    "destination_satellite_id": "SAT-04",
    "message_type": "TELEMETRY_SYNC",
    "payload": "ORBITAL_HANDSHAKE"
  }'
```

### 3.5 `POST /api/election/ring` & `POST /api/snapshots` & `POST /api/clocks/synchronize`
```bash
# Ring Leader Election
curl -X POST "http://localhost:8100/api/election/ring?initiator_id=SAT-01"

# Capture Chandy-Lamport Global Snapshot
curl -X POST "http://localhost:8100/api/snapshots?initiator_id=SAT-01"

# Synchronize Physical Clocks (Christian's Algorithm)
curl -X POST http://localhost:8100/api/clocks/synchronize
```

### 3.6 `POST /api/faults/inject` & `POST /api/faults/clear`
```bash
# Inject Thermal Spike on SAT-03
curl -X POST http://localhost:8100/api/faults/inject \
  -H "Content-Type: application/json" \
  -d '{"fault_type": "TEMP_SPIKE", "target_node": "SAT-03", "parameters": {"temperature": 85.0}}'

# Clear Faults on SAT-03
curl -X POST "http://localhost:8100/api/faults/clear?target_node=SAT-03"
```

### 3.7 `POST /api/webrtc/offer` & `POST /api/clocks/event`
```bash
# Submit WebRTC SDP Offer (note field names: offer_sdp & peer)
curl -X POST http://localhost:8100/api/webrtc/offer \
  -H "Content-Type: application/json" \
  -d '{"offer_sdp": "v=0...", "peer": "SAT-02"}'

# Record Lamport/Vector Clock Event
curl -X POST http://localhost:8100/api/clocks/event \
  -H "Content-Type: application/json" \
  -d '{"node_id": "SAT-02", "event_type": "ORBIT_MANEUVER"}'
```

---

## 4. WebSocket Stream Contract (`/ws`)

Connect via `ws://localhost:8100/ws` (or `ws://localhost:3100/ws` through Vite):

- **Telemetry Broadcast (`TELEMETRY_UPDATED`)**: Emitted by RabbitMQ consumer `handle_incoming_telemetry()` after validating `TelemetryObservation`:
```json
{
  "event_type": "TELEMETRY_UPDATED",
  "telemetry": {
    "data": {
      "satellite_id": "SAT-01",
      "battery": 91.46,
      "temperature": 33.87,
      "cpu_usage": 21.9,
      "memory_usage": 28.4,
      "signal_strength": 96.2,
      "health_score": 100.0,
      "status": "HEALTHY",
      "timestamp": 1797074260.4
    }
  },
  "timestamp": 1797074260.4
}
```
- **Structural State Events**: `NODE_REGISTERED`, `NODE_SUSPECTED`, `NODE_DISCONNECTED`, `FAULT_INJECTED`, `FAULTS_CLEARED`, `RPC_EXECUTED`, `P2P_MESSAGE_DELIVERED`, `P2P_MESSAGE_BLOCKED`, `LEADER_ELECTION_COMPLETED`, `TASK_REASSIGNED`, `MUTEX_REQUEST_PROCESSED`, `MUTEX_RELEASED`, `SNAPSHOT_COMPLETED`, `AUTONOMOUS_REALLOCATION_COMPLETED`, `FAILURE_SCENARIO_EXECUTED`, `WEBRTC_CONNECTED`, `NETWORK_PARTITIONED`, `NETWORK_RESTORED`.
