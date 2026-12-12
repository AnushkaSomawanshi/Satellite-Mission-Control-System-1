import React, { useState } from 'react';
import { Satellite, Radio, Zap, ShieldCheck, AlertCircle, ShieldAlert } from 'lucide-react';

export default function ConstellationMap({ satellites = [] }) {
  const [selectedSat, setSelectedSat] = useState(null);

  // Satellite node coordinates on orbital canvas
  const nodePositions = {
    'SAT-01': { x: 200, y: 150 },
    'SAT-02': { x: 500, y: 150 },
    'SAT-03': { x: 150, y: 350 },
    'SAT-04': { x: 550, y: 350 },
    'SAT-05': { x: 350, y: 480 }
  };

  const links = [
    { from: 'SAT-01', to: 'SAT-02', label: 'P2P Link' },
    { from: 'SAT-01', to: 'SAT-03', label: 'P2P Link' },
    { from: 'SAT-02', to: 'SAT-04', label: 'P2P Link' },
    { from: 'SAT-03', to: 'SAT-05', label: 'P2P Link' },
    { from: 'SAT-04', to: 'SAT-05', label: 'P2P Link' }
  ];

  const isNodeOffline = (status) => ['OFFLINE', 'DISCONNECTED'].includes(String(status || '').toUpperCase());

  const getSatStatus = (satId) => {
    const s = satellites.find(x => x.satellite_id === satId);
    return s ? s.status : 'UNKNOWN';
  };

  const getSatData = (satId) => {
    return satellites.find(x => x.satellite_id === satId) || {
      satellite_id: satId,
      status: 'UNKNOWN',
      health_score: null,
      battery: null,
      temperature: null,
      grpc_port: null,
      p2p_port: null
    };
  };

  const sat02Status = getSatStatus('SAT-02');
  const sat02Offline = isNodeOffline(sat02Status);

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h2 className="text-xl font-bold text-slate-100 font-orbitron text-cyan-400">
            Constellation Topology & Network Graph
          </h2>
          <p className="text-xs text-slate-400 font-mono mt-1">Live LEO Satellite Nodes & Direct Inter-Satellite P2P Links</p>
        </div>

        <div className="flex items-center space-x-3 font-mono text-xs">
          <span className="flex items-center space-x-1 text-emerald-400 font-bold">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 inline-block mr-1"></span> ONLINE NODE
          </span>
          <span className="flex items-center space-x-1 text-rose-400 font-bold">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block mr-1"></span> OFFLINE / BYPASSED
          </span>
        </div>
      </div>

      {sat02Offline && (
        <div className="p-4 bg-rose-500/10 border border-rose-500/30 rounded-2xl flex items-center justify-between text-xs font-mono text-rose-300">
          <div className="flex items-center space-x-2">
            <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0" />
            <div>
              <strong className="font-orbitron text-rose-200">RING ELECTION TOPOLOGY BYPASS ACTIVE</strong>
              <p className="text-[11px] text-rose-400">Node SAT-02 is {sat02Status}. Active Ring Election route automatically bypasses SAT-02: SAT-01 ➔ SAT-03 ➔ SAT-04 ➔ SAT-05 ➔ SAT-01.</p>
            </div>
          </div>
          <span className="px-2.5 py-1 bg-rose-500/20 rounded font-bold">BYPASSED</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Interactive SVG Canvas */}
        <div className="lg:col-span-2 glass-panel p-6 rounded-2xl border border-slate-800 relative min-h-[520px] flex items-center justify-center">
          <svg className="w-full h-full absolute inset-0" viewBox="0 0 700 550">
            {/* Orbital Ring Background */}
            <ellipse cx="350" cy="300" rx="280" ry="200" fill="none" stroke="#1e293b" strokeWidth="2" strokeDasharray="6 6" />

            {/* Dynamic Bypass Ring Route if SAT-02 is offline */}
            {sat02Offline && (
              <path
                d="M 200 150 Q 350 180 150 350"
                fill="none"
                stroke="#f43f5e"
                strokeWidth="2.5"
                strokeDasharray="4 4"
              />
            )}

            {/* P2P Links */}
            {links.map((link, idx) => {
              const p1 = nodePositions[link.from];
              const p2 = nodePositions[link.to];
              const s1Status = getSatStatus(link.from);
              const s2Status = getSatStatus(link.to);
              const isOffline = isNodeOffline(s1Status) || isNodeOffline(s2Status);

              return (
                <g key={idx}>
                  <line
                    x1={p1.x}
                    y1={p1.y}
                    x2={p2.x}
                    y2={p2.y}
                    stroke={isOffline ? '#f43f5e' : '#06b6d4'}
                    strokeWidth={isOffline ? '1.5' : '2'}
                    strokeDasharray={isOffline ? '4 4' : 'none'}
                    opacity={isOffline ? 0.3 : 0.7}
                  />
                  {!isOffline && (
                    <circle r="4" fill="#38bdf8">
                      <animateMotion
                        path={`M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}`}
                        dur={`${2 + idx}s`}
                        repeatCount="indefinite"
                      />
                    </circle>
                  )}
                </g>
              );
            })}

            {/* Satellite Nodes */}
            {Object.keys(nodePositions).map((satId) => {
              const pos = nodePositions[satId];
              const data = getSatData(satId);
              const isOffline = isNodeOffline(data.status);
              const isSelected = selectedSat?.satellite_id === satId;

              return (
                <g
                  key={satId}
                  transform={`translate(${pos.x}, ${pos.y})`}
                  className="cursor-pointer group"
                  onClick={() => setSelectedSat(data)}
                >
                  <circle
                    r="24"
                    fill={isOffline ? '#18181b' : '#0f172a'}
                    stroke={
                      isOffline ? '#f43f5e' :
                      data.status === 'WARNING' ? '#f59e0b' :
                      data.status === 'CRITICAL' ? '#ef4444' : '#06b6d4'
                    }
                    strokeWidth={isSelected ? '3.5' : '2'}
                    className={isSelected ? 'glow-cyan' : ''}
                  />
                  <text
                    y="5"
                    textAnchor="middle"
                    fill={isOffline ? '#f43f5e' : '#f8fafc'}
                    fontSize="11"
                    fontWeight="bold"
                    fontFamily="Orbitron"
                  >
                    {satId.replace('SAT-', '')}
                  </text>
                  <text
                    y="40"
                    textAnchor="middle"
                    fill={isOffline ? '#f43f5e' : '#94a3b8'}
                    fontSize="10"
                    fontWeight={isOffline ? 'bold' : 'normal'}
                    fontFamily="JetBrains Mono"
                  >
                    {isOffline ? `${satId} (OFFLINE)` : satId}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Node Inspector Panel */}
        <div className="glass-panel p-6 rounded-2xl border border-slate-800 space-y-4 font-mono">
          <h3 className="text-base font-bold text-slate-200 font-orbitron text-cyan-400">Node Inspector</h3>
          {selectedSat ? (
            <div className="space-y-4 text-xs">
              <div className="p-4 bg-slate-900/90 border border-cyan-500/30 rounded-xl space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-cyan-400 font-bold font-orbitron text-sm">{selectedSat.satellite_id}</span>
                  <span className={`px-2.5 py-1 rounded text-[10px] font-bold ${
                    selectedSat.status === 'HEALTHY' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300 font-bold'
                  }`}>
                    {selectedSat.status}
                  </span>
                </div>
                <div className="text-slate-400 text-[11px]">Node ID: {selectedSat.node_id || `NODE-${selectedSat.satellite_id}`}</div>
              </div>

              <div className="space-y-2">
                <div className="flex justify-between py-1.5 border-b border-slate-800">
                  <span className="text-slate-400">gRPC Port:</span>
                  <span className="text-cyan-300 font-mono">{selectedSat.grpc_port != null ? `:${selectedSat.grpc_port}` : 'N/A'}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-800">
                  <span className="text-slate-400">P2P Port:</span>
                  <span className="text-indigo-300 font-mono">{selectedSat.p2p_port != null ? `:${selectedSat.p2p_port}` : 'N/A'}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-800">
                  <span className="text-slate-400">Health Score:</span>
                  <span className={isNodeOffline(selectedSat.status) ? 'text-rose-400 font-bold' : 'text-emerald-400 font-bold'}>
                    {isNodeOffline(selectedSat.status) ? '0%' : (selectedSat.health_score != null ? `${selectedSat.health_score}%` : '—')}
                  </span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-800">
                  <span className="text-slate-400">Battery Level:</span>
                  <span className="text-slate-200">{isNodeOffline(selectedSat.status) || selectedSat.battery == null ? 'N/A' : `${selectedSat.battery}%`}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-800">
                  <span className="text-slate-400">Temperature:</span>
                  <span className="text-slate-200">{isNodeOffline(selectedSat.status) || selectedSat.temperature == null ? 'N/A' : `${selectedSat.temperature}°C`}</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-8 text-center text-slate-500 text-xs">
              Click any satellite node on the topology map to inspect state.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
