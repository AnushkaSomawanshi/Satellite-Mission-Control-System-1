# Features & User Guide — Satellite Mission Control System (`ORBITTRACK`)

A complete feature-by-feature functional guide covering every implemented screen, workflow, backend dependency, error handling path, and verified screenshot in **`ORBITTRACK`**.

---

## Navigation Overview

All routes are hosted on the React SPA (`http://localhost:3100`):
- **Primary Sidebar Navigation (11 routes)**: `/` (`Mission Overview`), `/registry` (`Satellite Fleet`), `/topology` (`Fleet Topology`), `/telemetry` (`Live Telemetry`), `/tasks` (`Mission Tasks`), `/observatory` (`Communications`), `/runtime-observability` (`System Events`), `/incidents` (`Incidents & Recovery`), `/faults` (`Fault Controls`), `/partition` (`Network Reconciliation`), `/multimedia` (`Payload Streaming`).
- **Additional Direct Routes**: `/clocks` (`ClockSyncPage`), `/ring-election` (`RingElectionPage`), `/mutex` (`MutexManagerPage`), `/snapshots` (`GlobalSnapshotPage`), `/failure-intelligence` (`FailureIntelligencePage`), `/experiments` (`ExperimentLabPage`), `/middleware` (`MiddlewarePage`), `/replay` (`CommunicationReplay`), `/concepts` (`DistributedConcepts`), `/demo-center` (`SystemHealthDemo`).

---

## 1. Mission Control Dashboard (`/`)

- **Purpose**: Unified operational overview displaying constellation health KPIs, illustrative orbital fleet visualization, live selected satellite telemetry, service connectivity indicators, fleet table, and bar comparison charts.
- **Entry Point**: Sidebar -> **Mission Overview** (`/`), implemented in [`frontend/src/pages/MissionOverview.jsx`](../frontend/src/pages/MissionOverview.jsx).
- **Backend & API Dependencies**: Polls `/api/satellites`, `/api/health`, `/api/observatory/stats`, and `/api/faults` every 3 seconds; updates immediately on `/ws` lifecycle events.
- **Usage & Workflow**:
  1. Open `http://localhost:3100/`.
  2. Inspect KPI cards (`Registered satellites`, `Fleet availability`, `Telemetry throughput`, `Event stream`).
  3. Switch tabs (`Fleet`, `Coverage`, `Ground`) in `Global fleet view`, click any satellite in the globe or fleet table to update `Selected satellite`, or open its deep inspection modal.
  4. Scroll down to view `Global map & ground coverage`, `Satellite fleet`, `Fleet telemetry comparison`, and `Fleet state distribution`.
- **Error Handling & Honest States**: Unknown or missing backend metrics render `—` or `Not provided` (for example, ground station/pass coordinates are explicitly shown as unavailable rather than invented).

![Main Mission Control Dashboard](../screenshots/dashboard/mission-control-dashboard.png)
*Main Mission Control overview showing 5 healthy satellites, SAT-05 elected coordinator, live WebSocket and RabbitMQ connectivity indicators, and SAT-01 telemetry.*

![Fleet Comparison and Distribution View](../screenshots/visualization/global-ground-map.png)
*Lower operational section combining OpenStreetMap geographic reference, Satellite Fleet status table, bar comparison chart, and state distribution ring.*

---

## 2. Satellite Fleet Registry & Detail Inspector (`/registry` & Modal)

### 2.1 Satellite Service Registry (`/registry`)
- **Purpose**: Dynamic naming, DNS/endpoint discovery, and heartbeat liveness table matching each `satellite_id` (`SAT-01`..`SAT-05`) to its `node_id`, `hostname`, Docker address, `grpc_port` (`5001`–`5005`), `p2p_port` (`6001`–`6005`), and `capabilities`.
- **Components & Backend**: [`SatelliteRegistryPage.jsx`](../frontend/src/pages/SatelliteRegistryPage.jsx) queries `GET /api/satellites`, backed by [`backend/registry/service_registry.py`](../backend/registry/service_registry.py).
- **Workflow**: Open `/registry`, verify heartbeat age ticks (~0–2s during healthy operation), and click **REFRESH REGISTRY** for on-demand discovery polling.

![Satellite Service Registry](../screenshots/satellites/satellite-registry.png)
*Dynamic service discovery lookup table displaying live internal node IDs, hostnames, gRPC/P2P ports, heartbeat age, and supported protocol capabilities.*

### 2.2 Satellite Detail Modal (`SatelliteDetailModal.jsx`)
- **Purpose**: Deep-dive inspector for a selected satellite node with tabs for `Overview & Metrics`, `Telemetry Source`, `Health Analysis`, and `Protocols`.
- **Workflow**: Click any satellite row or **Inspect telemetry** on `/` to open [`SatelliteDetailModal.jsx`](../frontend/src/components/SatelliteDetailModal.jsx).

![Satellite Detail Modal](../screenshots/satellites/satellite-details-modal.png)
*Detailed satellite modal displaying live health score, battery, temperature, CPU/memory metrics, heartbeat age, and autonomous power mode.*

---

## 3. Fleet Topology & Direct Cross-Links (`/topology`)

- **Purpose**: Interactive SVG constellation network graph displaying inter-satellite links and automatic Ring Election bypass arcs when a node is `DISCONNECTED` or `OFFLINE`.
- **Components & Backend**: [`ConstellationMap.jsx`](../frontend/src/pages/ConstellationMap.jsx) reads fleet state from `GET /api/satellites`.
- **Workflow**: Navigate to `/topology` and click any satellite circle (`01`..`05`) to inspect its live `gRPC Port`, `P2P Port`, `Health Score`, `Battery Level`, and `Temperature` in the right-hand `Node Inspector`. When `SAT-02` is stopped or marked `DISCONNECTED`, red bypass dashed indicators activate automatically.

![Constellation Topology Map](../screenshots/visualization/constellation-topology.png)
*Constellation topology SVG graph showing animated active links and SAT-01 selected in the right-hand Node Inspector.*

---

## 4. Live Stream-Oriented Telemetry (`/telemetry`)

- **Purpose**: Real-time Recharts visualization plotting rolling time-series streams received over WebSockets (`/ws`) for Battery (%), Core Temperature (°C), Processor Utilization (%), and Health Score (%).
- **Components & Backend**: [`LiveTelemetryPage.jsx`](../frontend/src/pages/LiveTelemetryPage.jsx) consumes `telemetryHistory` collected by [`App.jsx`](../frontend/src/App.jsx) from `/ws` `TELEMETRY_UPDATED` events validated via `TelemetryObservation`.
- **Workflow**: Navigate via the sidebar to **Live Telemetry** (keep the SPA session open so `/ws` accumulates points) and optionally filter between `All Satellites (SAT-01..05)` and an individual satellite.
- **Limitation & Honest Behavior**: If no validated `/ws` telemetry frame has arrived yet in the current browser session, an explicit status banner explains that charts only populate from live observations rather than seeding fake history.

![Live Telemetry Charts](../screenshots/telemetry/telemetry-dashboard.png)
*Four live Recharts time-series graphs displaying concurrent telemetry across SAT-01 through SAT-05 pushed via WebSocket `/ws`.*

---

## 5. Mission Tasks & Capability Allocation (`/tasks`)

- **Purpose**: Displays satellite capability inventories (`CAMERA`, `THERMAL`, `RELAY`, `COMPUTE`) and manages first-class `MissionTask` items (`T-047`..`T-051`) with Lamport timestamps and ownership history.
- **Components & Backend**: [`MissionTasksPage.jsx`](../frontend/src/pages/MissionTasksPage.jsx) calls `GET /api/tasks` and `POST /api/tasks/{task_id}/reassign` backed by [`backend/services/task_manager.py`](../backend/services/task_manager.py).
- **Workflow**: Inspect per-satellite capabilities at top, click **Inspect** on a task row to review vector clock state, or reassign ownership to another eligible node.

![Mission Tasks Page](../screenshots/missions/mission-tasks.png)
*Satellite capability cards and Active Constellation Mission Tasks table tracking priority, required capabilities, current owner, and Lamport timestamps.*

---

## 6. Distributed Communication Observatory (`/observatory`)

- **Purpose**: Interactive protocol testbench executing live **gRPC** unary calls, **Direct P2P** satellite-to-satellite transfers, and **Ring Leader Election**, plus RabbitMQ & WebSocket throughput cards.
- **Components & Backend**: [`CommunicationObservatory.jsx`](../frontend/src/pages/CommunicationObservatory.jsx) calls `POST /api/rpc/invoke`, `POST /api/p2p/send`, `POST /api/election/ring`, and reads `GET /api/observatory/stats`.
- **Example Scenario**:
  1. Select `SAT-03` and `GetHealth()` -> click **EXECUTE gRPC REQUEST** to inspect protobuf payload and round-trip latency.
  2. Select `SAT-01` -> `SAT-04` -> click **SEND DIRECT P2P MESSAGE** to establish a direct cross-link on `:6001 -> :6004` without Mission Control relaying payload data.
  3. Click **TRIGGER RING LEADER ELECTION** to verify `SAT-05` wins election when healthy.

![Communication Observatory](../screenshots/monitoring/communication-observatory.png)
*Live protocol observatory displaying a verified 200 OK gRPC GetHealth call, direct P2P delivery from SAT-01 to SAT-04, and Ring Leader Election electing SAT-05.*

---

## 7. Runtime & Container Log Observability (`/runtime-observability`)

- **Purpose**: Structured live log stream consolidating system status, RabbitMQ publish/consume totals, active WebSocket subscriber counts, and per-satellite battery/temp/power-mode snapshots.
- **Components & Backend**: [`RuntimeObservabilityPage.jsx`](../frontend/src/pages/RuntimeObservabilityPage.jsx) polls `GET /api/observatory/logs?service=...` every 2.5 seconds; supports **PAUSE STREAM** / **RESUME STREAM** and service dropdown filtering.

![Runtime Observability Logs](../screenshots/monitoring/runtime-observability.png)
*Runtime observability console filtering distributed container events with RabbitMQ message counters and per-satellite telemetry state rows.*

---

## 8. Fault Controls & Failure Detector (`/faults`)

- **Purpose**: Injects controlled software anomalies (`STOP_NODE`, `RESTART_NODE`, `HIGH_LATENCY`, `PACKET_LOSS`, `TEMP_SPIKE`, `BATTERY_DRAIN`, `CPU_OVERLOAD`) or network splits (`POST /api/network/partition` & `POST /api/network/restore`), and compares expected distributed failure detection lifecycles against real container stops (`docker compose -p smcs1 stop satellite-02`).
- **Components & Backend**: [`FaultSimulatorPage.jsx`](../frontend/src/pages/FaultSimulatorPage.jsx) uses `/api/faults/inject`, `/api/faults/clear`, `/api/faults`, `/api/network/partition`, and `/api/network/restore`.
- **Workflow**: Select a target satellite and fault type, click **INJECT FAULT** to verify state transition (`HEALTHY` -> `DISCONNECTED` / `CRITICAL` / `WARNING`), then click **CLEAR FAULTS** to restore nominal health.

![Fault Simulator Controls](../screenshots/monitoring/fault-controls.png)
*Fault control workspace after injecting a simulated failure on SAT-03, showing 4/5 active satellites in the top status bar and measured detection latency.*

---

## 9. Distributed Systems Subsystems

### 9.1 Clock Synchronization & Causality (`/clocks`)
- **Purpose**: Runs Christian's Physical Clock synchronization rounds (`POST /api/clocks/synchronize`) and displays physical offsets, RTT residuals, Lamport counters, and 5-node Vector Clocks (`GET /api/clocks/status`).
- **Source**: [`ClockSyncPage.jsx`](../frontend/src/pages/ClockSyncPage.jsx), [`backend/services/distributed_clocks.py`](../backend/services/distributed_clocks.py).

![Clock Synchronization Subsystem](../screenshots/distributed-systems/clock-synchronization.png)
*Physical clock offset cards per satellite alongside Lamport logical timestamps and synchronized Vector Clock arrays.*

### 9.2 Message-Driven Ring Leader Election (`/ring-election`)
- **Purpose**: Standalone ring topology view displaying bypassed failed nodes and step-by-step `ELECTION` trace logs (`Step`, `Message Type`, `From`, `To`, `Highest Candidate`, `Status`).
- **Source**: [`RingElectionPage.jsx`](../frontend/src/pages/RingElectionPage.jsx), [`backend/services/election_manager.py`](../backend/services/election_manager.py).

![Ring Leader Election View](../screenshots/distributed-systems/ring-leader-election.png)
*Ring election topology diagram highlighting elected leader SAT-05 and the step-by-step message execution trace table.*

### 9.3 Ricart-Agrawala Mutual Exclusion (`/mutex`)
- **Purpose**: Requests and releases distributed critical-section locks (`REQUEST` / `REPLY_GRANTED` / `DEFERRED`) over task/resource IDs using Lamport timestamps via `POST /api/mutex/request` and `POST /api/mutex/release`.
- **Source**: [`MutexManagerPage.jsx`](../frontend/src/pages/MutexManagerPage.jsx), [`backend/services/mutex_manager.py`](../backend/services/mutex_manager.py).

![Ricart-Agrawala Mutex Manager](../screenshots/distributed-systems/mutex-manager.png)
*Ricart-Agrawala critical section lock acquired by SAT-01 for resource T-047 at Lamport T=12 across 4 active peer replies.*

### 9.4 Chandy-Lamport Global Snapshot (`/snapshots`)
- **Purpose**: Initiates consistent global state cuts (`POST /api/snapshots?initiator_id=SAT-01`), recording each node's local telemetry and Lamport clock alongside in-transit channel message logs persisted to PostgreSQL.
- **Source**: [`GlobalSnapshotPage.jsx`](../frontend/src/pages/GlobalSnapshotPage.jsx), [`backend/services/snapshot_manager.py`](../backend/services/snapshot_manager.py).

![Chandy-Lamport Global Snapshot](../screenshots/distributed-systems/global-snapshot.png)
*Consistent global state cut showing recorded satellite snapshots and in-transit message capture on channel SAT-02 -> SAT-03.*

### 9.5 Network Partition & Deterministic Reconciliation (`/partition`)
- **Purpose**: Splits the fleet into `Group A` (`SAT-01, SAT-02`) vs `Group B` (`SAT-03, SAT-04, SAT-05`) creating concurrent vector clocks ($A \parallel B$) via `POST /api/partition/simulate`, then merges them deterministically (`max` per index) via `POST /api/partition/reconcile`.
- **Source**: [`PartitionReconciliationPage.jsx`](../frontend/src/pages/PartitionReconciliationPage.jsx), [`backend/services/partition_reconciliation.py`](../backend/services/partition_reconciliation.py).

![Network Partition Reconciliation](../screenshots/distributed-systems/network-partition-reconciliation.png)
*Divergent Group A and Group B vector clocks reconciled into a unified causal vector via deterministic vector merge.*

---

## 10. Mission Forensics & Failure Intelligence

### 10.1 Incidents & Timeline Replay (`/incidents`)
- **Purpose**: Persisted multi-step incident player allowing operators to step through or auto-play (`1x`, `2x`, `5x`) failure detection, election, mutex lock acquisition, task reallocation, and recovery steps stored in PostgreSQL `incidents`.
- **Source**: [`IncidentConsolePage.jsx`](../frontend/src/pages/IncidentConsolePage.jsx), [`backend/services/incident_replay.py`](../backend/services/incident_replay.py).
- **Usage Note**: Incidents are created automatically when failure scenarios run via `POST /api/simulation/execute`.

![Incidents and Recovery Console](../screenshots/forensics/incidents-and-recovery.png)
*Persisted incident timeline playback displaying a coordinator failure scenario on SAT-05 with step scrubber and Lamport clock metadata.*

### 10.2 Failure Intelligence & Predictive Health (`/failure-intelligence`)
- **Purpose**: Runs the 12-class root-cause classifier (`GET /api/failure/classify/{node_id}`) and fleet-wide predictive risk evaluation (`GET /api/predictive/evaluate`).
- **Source**: [`FailureIntelligencePage.jsx`](../frontend/src/pages/FailureIntelligencePage.jsx), [`backend/services/failure_intelligence.py`](../backend/services/failure_intelligence.py).

![Failure Intelligence Engine](../screenshots/forensics/failure-intelligence.png)
*Node failure classification inspector and constellation predictive preemption warning summary.*

---

## 11. Resilience Experiments & Analytics (`/experiments`)

- **Purpose**: Benchmarks Ring Election ($O(N)$) against Bully Election ($O(N^2)$) via `GET /api/experiments/compare` and executes multi-iteration `COORDINATOR_FAILURE` resilience trials via `POST /api/experiments/run`.
- **Source**: [`ExperimentLabPage.jsx`](../frontend/src/pages/ExperimentLabPage.jsx), [`backend/services/experiment_lab.py`](../backend/services/experiment_lab.py).

![Resilience Experiment Laboratory](../screenshots/analytics/resilience-experiments.png)
*Election strategy benchmark comparison and 3-iteration controlled experiment table reporting latency, messages exchanged, reassigned tasks, and resilience scores.*

---

## 12. Orbital Camera Payload Streaming (`/multimedia`)

- **Purpose**: Demonstrates simulated WebRTC live onboard orbital camera framing (`HTML5 Canvas` HUD) synchronized in real time with `GET /api/satellites` node health, temperature, battery, CPU, and autonomous `power_mode`; triggers `STREAM_LOST` UI state if the selected satellite goes `DISCONNECTED`.
- **Source**: [`MultimediaPage.jsx`](../frontend/src/pages/MultimediaPage.jsx), [`backend/communication/webrtc_signaling.py`](../backend/communication/webrtc_signaling.py).

![WebRTC Payload Streaming](../screenshots/visualization/payload-streaming.png)
*Live simulated orbital camera HUD correlated side-by-side with real SAT-03 WebSocket/REST telemetry.*
