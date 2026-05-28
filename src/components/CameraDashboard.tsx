/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import * as faceapi from '@vladmandic/face-api';
import { Play, Square, Eye, EyeOff, Loader2, Network, ShieldCheck, UserX } from 'lucide-react';
import { Person } from '../types';
import { findBestMatch } from '../utils/faceMatcher';

interface CameraDashboardProps {
  people: Person[];
  onLogAccess: (personId: string, name: string, phone: string) => Promise<any>;
  modelsLoaded: boolean;
  oscStatus: { active: boolean; host: string; port: number };
}

export default function CameraDashboard({
  people,
  onLogAccess,
  modelsLoaded,
  oscStatus
}: CameraDashboardProps) {
  const [isActive, setIsActive] = useState(true);
  const [showMesh, setShowMesh] = useState(true);
  const [loadingMsg, setLoadingMsg] = useState('');
  const [liveMetrics, setLiveMetrics] = useState({
    detectedCount: 0,
    recognizedNames: [] as string[],
    unrecognizedCount: 0
  });

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const requestRef = useRef<number | null>(null);
  const heartbeatTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Keep latest mutable variables referenced to avoid closure staleness in loop
  const peopleRef = useRef(people);
  const isActiveRef = useRef(isActive);

  useEffect(() => {
    peopleRef.current = people;
  }, [people]);

  useEffect(() => {
    isActiveRef.current = isActive;
  }, [isActive]);

  const activeRecognizedPeople = people.filter(p => liveMetrics.recognizedNames.includes(p.name));

  const updateDeviceList = async () => {
    try {
      const deviceInfos = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = deviceInfos.filter(device => device.kind === 'videoinput');
      setDevices(videoDevices);
      // Auto-select first device if none is selected yet
      if (videoDevices.length > 0 && !selectedDeviceId) {
        setSelectedDeviceId(videoDevices[0].deviceId);
      }
    } catch (err) {
      console.error("Erro ao listar canais de vídeo:", err);
    }
  };

  // Enumerate devices on mount and subscribe to change events
  useEffect(() => {
    updateDeviceList();
    navigator.mediaDevices.addEventListener('devicechange', updateDeviceList);
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', updateDeviceList);
    };
  }, []);

  // Handle camera start/stop and device switching
  useEffect(() => {
    if (isActive) {
      startFeed();
    } else {
      stopFeed();
    }
    return () => {
      stopFeed();
    };
  }, [isActive, selectedDeviceId]);

  const startFeed = async () => {
    if (!isActiveRef.current) return;
    setLoadingMsg("Iniciando fluxo de vídeo...");
    try {
      const constraints: MediaStreamConstraints = {
        video: { 
          width: 640, 
          height: 480, 
          deviceId: selectedDeviceId ? { exact: selectedDeviceId } : undefined 
        }
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setLoadingMsg("");
      
      // Update device list to show friendly labels now that permissions are active
      await updateDeviceList();
      
      // Start Real-Time Loop & OSC reporting
      startDetectionLoop();
    } catch (err) {
      console.error(err);
      alert("Não foi possível acessar a câmera de transmissão selecionada.");
      setIsActive(false);
    }
  };

  const stopFeed = () => {
    if (requestRef.current) {
      cancelAnimationFrame(requestRef.current);
      requestRef.current = null;
    }
    if (heartbeatTimerRef.current) {
      clearInterval(heartbeatTimerRef.current);
      heartbeatTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    
    // Clear canvas
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
    setLiveMetrics({ detectedCount: 0, recognizedNames: [], unrecognizedCount: 0 });
  };

  const startDetectionLoop = () => {
    let lastPresencePayload = { detectedPeople: [] as { id: string; name: string; phone: string }[], unrecognizedCount: 0 };
    let alreadyLoggedMap = new Map<string, number>(); // ID -> timestamp of last access log trigger (e.g. log once every 10 seconds to avoid spamming the database)

    const tick = async () => {
      if (!isActiveRef.current) {
        return;
      }

      if (!videoRef.current || !canvasRef.current || videoRef.current.paused || videoRef.current.ended) {
        requestRef.current = requestAnimationFrame(tick);
        return;
      }

      const video = videoRef.current;
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');

      if (!ctx) {
        requestRef.current = requestAnimationFrame(tick);
        return;
      }

      // Sync size parameters
      if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
        canvas.width = video.videoWidth || 640;
        canvas.height = video.videoHeight || 480;
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      try {
        // Detect ALL faces inside current frame
        const options = new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 });
        const detections = await faceapi
          .detectAllFaces(video, options)
          .withFaceLandmarks()
          .withFaceDescriptors();

        const currentFrameRecognized: { id: string; name: string; phone: string }[] = [];
        let unrecognizedCount = 0;
        const liveNames: string[] = [];

        for (const detection of detections) {
          const { detection: faceDetection, descriptor } = detection;
          const box = faceDetection.box;
          
          // Match against local DB vector matrix
          const { person, distance } = findBestMatch(Array.from(descriptor), peopleRef.current, 0.6);

          let label = "Desconhecido";
          let color = "#ef4444"; // red for unknown face telemetry

          if (person) {
            label = person.name;
            color = "#10b981"; // emerald for registered match
            currentFrameRecognized.push({ id: person.id, name: person.name, phone: person.phone });
            liveNames.push(person.name);

            // Access log entry throttling: only log once every 12 seconds per person while continuously seen
            const lastLogTime = alreadyLoggedMap.get(person.id) || 0;
            if (Date.now() - lastLogTime > 12000) {
              alreadyLoggedMap.set(person.id, Date.now());
              // Trigger asynchronous API Log entry creation on the server
              onLogAccess(person.id, person.name, person.phone).catch(err => console.error(err));
            }
          } else {
            unrecognizedCount++;
            
            // Continuous throttle-log for unknown faces
            const lastUnknownLog = alreadyLoggedMap.get('unknown') || 0;
            if (Date.now() - lastUnknownLog > 20000) {
              alreadyLoggedMap.set('unknown', Date.now());
              onLogAccess('unknown', 'Pessoa Desconhecida', '').catch(err => console.error(err));
            }
          }

          // If visually enabling telemetry bounding overlays mesh
          if (showMesh) {
            // Draw box border with glowing border shadows
            ctx.strokeStyle = color;
            ctx.lineWidth = 3;
            ctx.shadowColor = color;
            ctx.shadowBlur = 8;
            ctx.strokeRect(box.x, box.y, box.width, box.height);
            ctx.shadowBlur = 0; // reset shadow for overlays

            // Draw clean labeling capsule UI
            ctx.fillStyle = color;
            ctx.fillRect(box.x, box.y - 30, Math.max(160, box.width), 30);

            // Draw label typography
            ctx.fillStyle = "#ffffff";
            ctx.font = "bold 13px sans-serif";
            const distancePercent = person ? Math.round((1 - distance) * 100) : 0;
            const fullLabel = person ? `${label} (${distancePercent}%)` : label;
            ctx.fillText(fullLabel, box.x + 8, box.y - 9);
          }
        }

        // Clean stale logs entry elements to prevent local state scaling indefinitely
        for (const [id, logTime] of alreadyLoggedMap.entries()) {
          if (Date.now() - logTime > 60000) {
            alreadyLoggedMap.delete(id);
          }
        }

        // Keep local hook state updated
        setLiveMetrics({
          detectedCount: detections.length,
          recognizedNames: liveNames,
          unrecognizedCount: unrecognizedCount
        });

        // Set references for recurrent heartbeat sender
        lastPresencePayload = {
          detectedPeople: currentFrameRecognized,
          unrecognizedCount
        };

      } catch (err) {
        console.error("Critical evaluation error in tracking loop: ", err);
      }

      // Continue tracking frame sequence
      if (isActiveRef.current) {
        requestRef.current = requestAnimationFrame(tick);
      }
    };

    // Instantiate recurrent OSC Heartbeat Transmitter
    // It periodically posts the active frame tracking metrics to Node backend (runs on independent fast loop)
    heartbeatTimerRef.current = setInterval(async () => {
      if (!isActiveRef.current) return;
      try {
        await fetch('/api/presence', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(lastPresencePayload)
        });
      } catch (e) {
        console.error("Error dispatching tracking heartbeat:", e);
      }
    }, 1000);

    // Call first tick of requestAnimationFrame
    requestRef.current = requestAnimationFrame(tick);
  };

  return (
    <div id="camera-dashboard" className="max-w-6xl mx-auto space-y-6">
      
      {/* Top Telemetry Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        
        {/* Metric 1 */}
        <div className="bg-zinc-950 p-5 border border-white/10 relative overflow-hidden group">
          <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-cyan-400"></div>
          <div className="absolute top-0 right-0 w-2 h-2 border-t border-r border-cyan-400"></div>
          <div className="absolute bottom-0 left-0 w-2 h-2 border-b border-l border-cyan-400"></div>
          <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-cyan-400"></div>
          
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-[10px] font-mono font-bold text-zinc-500 uppercase tracking-widest mb-1">[ 01 ] Rostos na Câmera</h4>
              <p className="text-3xl font-black text-white font-sans">{liveMetrics.detectedCount}</p>
            </div>
            <div className="p-2.5 bg-cyan-950/30 text-cyan-400 border border-cyan-500/20 group-hover:border-cyan-500 transition-colors">
              <Eye size={20} className={isActive ? 'animate-pulse' : ''} />
            </div>
          </div>
        </div>

        {/* Metric 2 */}
        <div className="bg-zinc-950 p-5 border border-white/10 relative overflow-hidden group">
          <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-cyan-400"></div>
          <div className="absolute top-0 right-0 w-2 h-2 border-t border-r border-cyan-400"></div>
          <div className="absolute bottom-0 left-0 w-2 h-2 border-b border-l border-cyan-400"></div>
          <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-cyan-400"></div>

          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-[10px] font-mono font-bold text-cyan-500 uppercase tracking-widest mb-1">[ 02 ] Rostos Reconhecidos</h4>
              <p className="text-3xl font-black text-white font-sans">{liveMetrics.recognizedNames.length}</p>
            </div>
            <div className="p-2.5 bg-cyan-950/30 text-cyan-400 border border-cyan-500/20 group-hover:border-cyan-500 transition-colors">
              <ShieldCheck size={20} />
            </div>
          </div>
        </div>

        {/* Metric 3 */}
        <div className="bg-zinc-950 p-5 border border-white/10 relative overflow-hidden group">
          <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-cyan-400"></div>
          <div className="absolute top-0 right-0 w-2 h-2 border-t border-r border-cyan-400"></div>
          <div className="absolute bottom-0 left-0 w-2 h-2 border-b border-l border-cyan-400"></div>
          <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-cyan-400"></div>

          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-[10px] font-mono font-bold text-zinc-500 uppercase tracking-widest mb-1">[ 03 ] Não Identificados</h4>
              <p className="text-3xl font-black text-white font-sans">{liveMetrics.unrecognizedCount}</p>
            </div>
            <div className="p-2.5 bg-zinc-900 text-zinc-400 border border-zinc-700/50 group-hover:border-white/20 transition-colors">
              <UserX size={20} />
            </div>
          </div>
        </div>

      </div>

      {/* Main Monitoring Block */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* Consolidated Video Screen & Integrated Controls Layout */}
        <div className="lg:col-span-8 bg-zinc-950 border border-white/10 p-5 relative flex flex-col gap-4">
          <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-cyan-400"></div>
          <div className="absolute top-0 right-0 w-2 h-2 border-t border-r border-cyan-400"></div>
          <div className="absolute bottom-0 left-0 w-2 h-2 border-b border-l border-cyan-400"></div>
          <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-cyan-400"></div>

          <div className="flex justify-between items-center pb-2 border-b border-white/5">
            <h3 className="text-xs font-bold text-cyan-500 uppercase tracking-widest flex items-center gap-2">
              <span className="w-1.5 h-3 bg-cyan-400 block animate-pulse"></span>
              [ MONITOR FACIAL ]
            </h3>
            <div className="flex items-center gap-1.5">
              <span className={`w-2 h-2 rounded-full ${isActive ? 'bg-cyan-400 animate-pulse' : 'bg-rose-500'}`} />
              <span className="text-[10px] text-zinc-500 uppercase">{isActive ? 'ATIVO' : 'DESCONECTADO'}</span>
            </div>
          </div>

          <div className="bg-black border-2 border-white/10 overflow-hidden aspect-video relative flex flex-col justify-center items-center group">
            {/* Cyberpunk brackets overlays */}
            <div className="absolute top-4 left-4 w-12 h-12 border-t-2 border-l-2 border-cyan-500 pointer-events-none z-15"></div>
            <div className="absolute top-4 right-4 w-12 h-12 border-t-2 border-r-2 border-cyan-500 pointer-events-none z-15"></div>
            <div className="absolute bottom-4 left-4 w-12 h-12 border-b-2 border-l-2 border-cyan-500 pointer-events-none z-15"></div>
            <div className="absolute bottom-4 right-4 w-12 h-12 border-b-2 border-r-2 border-cyan-500 pointer-events-none z-15"></div>

            {isActive && (
              <>
                {/* Center scan coordinates line */}
                <div className="absolute top-1/2 left-0 w-full h-[1px] bg-cyan-500/10 pointer-events-none z-10" />
                <div className="absolute top-0 left-1/2 w-[1px] h-full bg-cyan-500/10 pointer-events-none z-10" />
                <div className="absolute top-0 left-0 w-full h-[2px] bg-cyan-500/30 animate-scanner-down pointer-events-none z-15" />
              </>
            )}

            {loadingMsg && (
              <div className="absolute inset-0 bg-black/95 z-20 flex flex-col items-center justify-center text-zinc-200 font-mono">
                <Loader2 className="w-8 h-8 animate-spin text-cyan-500 mb-2" />
                <p className="text-xs uppercase tracking-widest">{loadingMsg}</p>
              </div>
            )}

            {/* Active Overlay canvas projection */}
            <canvas
              ref={canvasRef}
              className="absolute inset-y-0 w-full h-full object-cover z-10 scale-x-[-1]"
            />

            {/* Core Video Element */}
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className="w-full h-full object-cover scale-x-[-1]"
            />

            {!isActive && (
              <div className="absolute inset-0 bg-zinc-950 flex flex-col items-center justify-center text-zinc-400 p-6 z-20 font-mono">
                <div className="p-4 bg-zinc-900 border border-cyan-500/30 text-cyan-400 mb-4 animate-pulse">
                  <EyeOff size={32} />
                </div>
                <h3 className="text-lg font-black text-white uppercase tracking-wider">[ MONITOR FACIAL DESCONECTADO ]</h3>
                <p className="text-xs text-zinc-500 text-center max-w-sm mt-1 mb-5 uppercase">
                  INICIE A CAPTURA PARA INICIALIZAR O RASTREAMENTO FACIAL NEURAL.
                </p>
                <button
                  onClick={() => setIsActive(true)}
                  disabled={!modelsLoaded}
                  className="px-6 py-3 border border-cyan-500 bg-cyan-500 hover:bg-white text-black hover:text-black font-bold uppercase text-xs tracking-widest transition-colors cursor-pointer flex items-center gap-2"
                >
                  {!modelsLoaded ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play size={12} fill="currentColor" />}
                  {!modelsLoaded ? 'CARREGANDO PESOS...' : 'INICIAR MONITOR'}
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-4 justify-between items-stretch bg-black/40 p-4 border border-white/5 font-mono">
            {/* Activating / stopping button */}
            <div className="sm:w-1/3 flex flex-col justify-center">
              {isActive ? (
                <button
                  onClick={() => setIsActive(false)}
                  className="w-full py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold uppercase text-[10px] tracking-widest transition-colors cursor-pointer border border-rose-500/30 flex items-center justify-center gap-2"
                >
                  <Square size={12} fill="currentColor" /> PARAR MONITOR
                </button>
              ) : (
                <button
                  onClick={() => setIsActive(true)}
                  disabled={!modelsLoaded}
                  className="w-full py-2.5 bg-cyan-500 hover:bg-white text-black font-black uppercase text-[10px] tracking-widest transition-colors cursor-pointer flex items-center justify-center gap-2"
                >
                  <Play size={12} fill="currentColor" /> INICIAR MONITOR
                </button>
              )}
            </div>

            {/* Device selection option */}
            <div className="sm:w-1/3 flex flex-col gap-1">
              <label className="text-[8px] font-bold text-zinc-500 uppercase tracking-widest">Fonte de Vídeo Ativa</label>
              <select
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                className="w-full bg-zinc-900 border border-zinc-800 text-zinc-300 py-1.5 px-2 text-[10px] focus:outline-none focus:border-cyan-500 rounded-none uppercase font-mono cursor-pointer"
              >
                {devices.map((device, idx) => (
                  <option key={device.deviceId} value={device.deviceId} className="bg-zinc-950 text-white text-[10px]">
                    {device.label || `CÂMERA #${idx + 1}`}
                  </option>
                ))}
                {devices.length === 0 && (
                  <option value="" className="bg-zinc-950 text-white text-[10px]">PROCURANDO CÂMERAS...</option>
                )}
              </select>
            </div>

            {/* Toggle Overlay mesh */}
            <div className="sm:w-1/3 flex items-end">
              <button
                onClick={() => setShowMesh(!showMesh)}
                className={`w-full py-2.5 text-[10px] uppercase tracking-widest border transition-all cursor-pointer ${
                  showMesh 
                    ? 'border-cyan-500 bg-cyan-500/10 text-cyan-400 hover:bg-cyan-500/20' 
                    : 'border-white/15 bg-black text-zinc-400 hover:border-white hover:text-white'
                }`}
              >
                {showMesh ? "Esconder Overlay de Rede" : "Mostrar Overlay de Rede"}
              </button>
            </div>
          </div>
        </div>

        {/* Telemetry sidebar */}
        <div className="lg:col-span-4 flex flex-col gap-6 font-mono">

          {/* Active Detected Target Panel */}
          {isActive && activeRecognizedPeople.length > 0 && (
            <div className="bg-zinc-950 border border-cyan-500/30 p-4 relative">
              <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-cyan-400"></div>
              <div className="absolute top-0 right-0 w-2 h-2 border-t border-r border-cyan-400"></div>
              <div className="absolute bottom-0 left-0 w-2 h-2 border-b border-l border-cyan-400"></div>
              <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-cyan-400"></div>
              
              <h4 className="text-[10px] font-bold text-cyan-400 uppercase tracking-widest mb-3 flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse"></span>
                ALVO DETECTADO NA INTERFACE
              </h4>

              <div className="space-y-2">
                {activeRecognizedPeople.map(matchedPerson => (
                  <div key={matchedPerson.id} className="flex gap-3 items-center bg-black p-2 border border-cyan-500/20">
                    <img
                      src={matchedPerson.photo}
                      alt={matchedPerson.name}
                      className="w-12 h-12 rounded-none object-cover border border-cyan-500"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-black text-white uppercase truncate">{matchedPerson.name}</p>
                      <p className="text-[9px] text-cyan-400 font-mono mt-0.5 truncate uppercase">FONE: {matchedPerson.phone || 'S/ NÚMERO'}</p>
                      <p className="text-[7.5px] text-zinc-500 uppercase tracking-tight mt-1">SINAL DE TRANSMISSÃO OSC: ATIVO</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Live Output Log Stream Card */}
          <div className="bg-zinc-950 border border-white/10 p-5 text-zinc-300 flex-1 flex flex-col relative">
            <div className="flex justify-between items-center mb-3">
              <span className="text-xs font-bold text-cyan-500 uppercase tracking-widest">[ TRANSMISSÃO OSC ]</span>
              <div className="flex items-center gap-1.5">
                <span className={`w-2 h-2 rounded-full ${oscStatus.active && isActive ? 'bg-cyan-400 animate-pulse' : 'bg-rose-500'}`} />
                <span className="text-[9px] uppercase text-zinc-500">{oscStatus.active && isActive ? 'TRANSMITINDO' : 'OFFLINE'}</span>
              </div>
            </div>

            <div className="p-3 bg-black text-zinc-400 rounded-none text-[10px] space-y-2 border border-white/5 flex-1 flex flex-col justify-between">
              <div className="flex items-center gap-1.5 text-[10px] text-zinc-500 pb-2 border-b border-white/10">
                <Network size={12} className="text-cyan-400" />
                <span>UDP IP: {oscStatus.host}:{oscStatus.port}</span>
              </div>

              {isActive ? (
                <div className="space-y-2 overflow-y-auto max-h-[160px] pr-1 pt-1.5 flex-1 select-all">
                  <p className="text-cyan-500 font-bold uppercase text-[9px] pb-1 border-b border-cyan-950">[SINAIS UDP DE PRESENÇA]:</p>
                  <p className="text-zinc-600">&gt; /presence/sync [ok]</p>
                  {liveMetrics.recognizedNames.map((n, i) => (
                    <div key={i} className="p-2 border-l-2 border-cyan-500 bg-cyan-950/20 text-white">
                      <div className="text-[9px] text-cyan-400 font-bold">/presence/detected [200]</div>
                      <div>VAL: &quot;{n}&quot;</div>
                    </div>
                  ))}
                  {liveMetrics.unrecognizedCount > 0 && (
                    <div className="p-2 border-l-2 border-rose-500 bg-rose-950/20 text-rose-300">
                      <div className="text-[9px] text-rose-400 font-bold">/presence/unknown [404]</div>
                      <div>VAL: &quot;Desconhecido&quot;</div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-center py-10 text-zinc-650 italic leading-relaxed">
                  &gt; CANAL OSC PARALISADO.<br/>AGUARDANDO SINAL DE CÂMERA.
                </div>
              )}
            </div>
          </div>

        </div>

      </div>

      {/* Biometric Search targets Panel */}
      <div className="bg-zinc-950 border border-white/10 p-5 relative mt-6 font-mono">
        <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-cyan-400"></div>
        <div className="absolute top-0 right-0 w-2 h-2 border-t border-r border-cyan-400"></div>
        <div className="absolute bottom-0 left-0 w-2 h-2 border-b border-l border-cyan-400"></div>
        <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-cyan-400"></div>

        <div className="flex justify-between items-center mb-4 pb-2 border-b border-white/5">
          <div className="flex items-center gap-2">
            <span className="w-1.5 h-3 bg-cyan-400 block animate-pulse"></span>
            <h3 className="text-xs font-bold text-cyan-500 uppercase tracking-widest">[ ALVOS BIOMÉTRICOS REGISTRADOS / IMAGENS DE BUSCA IA ]</h3>
          </div>
          <span className="text-[9px] text-zinc-500 uppercase">{people.length} PERFIS CARREGADOS NA IA</span>
        </div>

        {people.length === 0 ? (
          <div className="text-center py-6 text-zinc-600 text-[10px] uppercase leading-relaxed font-mono">
            &gt; Nenhum alvo cadastrado no banco de dados local.<br/>Cadastre perfis na aba &quot;[ 02 ] Mapear Biometria&quot; para habilitar a busca automática!
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-4">
            {people.map((person) => {
              const isDetectedNow = liveMetrics.recognizedNames.includes(person.name);
              return (
                <div
                  key={person.id}
                  className={`bg-black border p-2 flex flex-col items-center justify-between text-center relative transition-all duration-300 ${
                    isDetectedNow
                      ? 'border-cyan-400 ring-2 ring-cyan-400/50 shadow-[0_0_15px_rgba(6,182,212,0.4)] scale-105 z-10'
                      : 'border-white/5 hover:border-white/20'
                  }`}
                >
                  {/* Photo with scanline when active */}
                  <div className="relative w-full aspect-square overflow-hidden mb-2 bg-zinc-950 border border-white/10">
                    <img
                      src={person.photo}
                      alt={person.name}
                      className="w-full h-full object-cover"
                    />
                    
                    {isDetectedNow && (
                      <>
                        <div className="absolute inset-0 bg-cyan-500/10 pointer-events-none"></div>
                        <div className="absolute inset-x-0 h-0.5 bg-cyan-400 shadow-md shadow-cyan-400 animate-scanner-down z-20 pointer-events-none"></div>
                        <div className="absolute top-1 left-1 bg-cyan-500 text-black text-[7px] font-black px-1 leading-none uppercase tracking-tighter">
                          PRESENÇA
                        </div>
                      </>
                    )}
                  </div>

                  {/* Profile info details */}
                  <div className="w-full space-y-1">
                    <p className={`text-[10px] uppercase font-black truncate ${isDetectedNow ? 'text-cyan-400' : 'text-zinc-200'}`}>
                      {person.name}
                    </p>
                    <p className="text-[8px] font-mono text-zinc-500 truncate uppercase">
                      TEL: {person.phone || 'N/C'}
                    </p>
                  </div>

                  {/* Recognition state badge overlay footer */}
                  {isDetectedNow && (
                    <div className="mt-1.5 w-full bg-cyan-950/40 text-cyan-400 border border-cyan-500/30 py-0.5 text-[8px] font-bold uppercase tracking-widest animate-pulse">
                      RECONHECIDO
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

    </div>
  );
}
