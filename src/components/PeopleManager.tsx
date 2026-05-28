/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect } from 'react';
import * as faceapi from '@vladmandic/face-api';
import { Camera, UserPlus, Trash2, ShieldAlert, CheckCircle, Upload, ScanLine, Loader2 } from 'lucide-react';
import { Person } from '../types';

interface PeopleManagerProps {
  people: Person[];
  onRegisterPerson: (name: string, phone: string, photo: string, descriptor: number[]) => Promise<any>;
  onDeletePerson: (id: string) => Promise<void>;
  modelsLoaded: boolean;
}

export default function PeopleManager({
  people,
  onRegisterPerson,
  onDeletePerson,
  modelsLoaded
}: PeopleManagerProps) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'info' | 'success' | 'error'; text: string } | null>(null);
  
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');

  // Media capture variables
  const [capturedPhoto, setCapturedPhoto] = useState<string | null>(null);
  const [detectedDescriptor, setDetectedDescriptor] = useState<number[] | null>(null);
  
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const updateDeviceList = async () => {
    try {
      const deviceInfos = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = deviceInfos.filter(device => device.kind === 'videoinput');
      setDevices(videoDevices);
      if (videoDevices.length > 0 && !selectedDeviceId) {
        setSelectedDeviceId(videoDevices[0].deviceId);
      }
    } catch (err) {
      console.error("Erro ao listar canais de câmera:", err);
    }
  };

  useEffect(() => {
    updateDeviceList();
    navigator.mediaDevices.addEventListener('devicechange', updateDeviceList);
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', updateDeviceList);
    };
  }, []);

  // Hot swap cameras when active and selection changes
  useEffect(() => {
    if (isCameraActive) {
      stopCamera();
      startCamera();
    }
  }, [selectedDeviceId]);

  // Stop camera stream on unmount
  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  const startCamera = async () => {
    setStatusMsg(null);
    try {
      const constraints: MediaStreamConstraints = {
        video: { 
          width: 400, 
          height: 300, 
          deviceId: selectedDeviceId ? { exact: selectedDeviceId } : undefined 
        }
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setIsCameraActive(true);
      await updateDeviceList();
    } catch (err) {
      console.error(err);
      setStatusMsg({ type: 'error', text: 'Não foi possível acessar a câmera selecionada. Verifique as permissões.' });
    }
  };

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsCameraActive(false);
  };

  // Run face API analyzer on media source (image elements/video/canvas)
  const analyzeFace = async (src: HTMLVideoElement | HTMLImageElement) => {
    setIsAnalyzing(true);
    setStatusMsg({ type: 'info', text: 'Analisando feições faciais para extração de identificadores...' });
    
    try {
      // Use standard tiny detector options
      const options = new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 });
      
      const detection = await faceapi
        .detectSingleFace(src, options)
        .withFaceLandmarks()
        .withFaceDescriptor();

      if (!detection) {
        setStatusMsg({ 
          type: 'error', 
          text: 'Nenhum rosto claro detectado. Centralize o rosto e tente novamente.' 
        });
        setIsAnalyzing(false);
        return null;
      }

      const descriptor = Array.from(detection.descriptor);
      setDetectedDescriptor(descriptor);
      setStatusMsg({ 
        type: 'success', 
        text: 'Estrutura biométrica facial analisada com sucesso!' 
      });
      setIsAnalyzing(false);
      return descriptor;
    } catch (error) {
      console.error(error);
      setStatusMsg({ type: 'error', text: 'Erro interno no processamento com a rede neural.' });
      setIsAnalyzing(false);
      return null;
    }
  };

  // Grab snapshot from running stream and analyze it
  const handleCaptureSnapshot = async () => {
    if (!videoRef.current || !streamRef.current) return;
    
    try {
      const video = videoRef.current;
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth || 320;
      canvas.height = video.videoHeight || 240;
      
      const ctx = canvas.getContext('2d');
      if (ctx) {
        // Draw standard flip effect if user desires or raw webcam
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg');
        setCapturedPhoto(dataUrl);
        
        // Analyze face descriptor from running canvas capture stream
        const descriptor = await analyzeFace(video);
        if (descriptor) {
          stopCamera();
        }
      }
    } catch (err) {
      console.error(err);
      setStatusMsg({ type: 'error', text: 'Falha ao capturar screenshot da câmera.' });
    }
  };

  // Upload custom snapshot directly and process its face descriptor
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setStatusMsg(null);
    setCapturedPhoto(null);
    setDetectedDescriptor(null);

    const reader = new FileReader();
    reader.onload = async (event) => {
      const imgDataUrl = event.target?.result as string;
      setCapturedPhoto(imgDataUrl);

      // Create dummy image element in memory to allow FaceAPI scanning
      const img = new Image();
      img.src = imgDataUrl;
      img.onload = async () => {
        await analyzeFace(img);
      };
    };
    reader.readAsDataURL(file);
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setStatusMsg({ type: 'error', text: 'Insira o nome da pessoa.' });
      return;
    }

    if (!capturedPhoto || !detectedDescriptor) {
      setStatusMsg({ type: 'error', text: 'Você precisa capturar ou fazer o upload de uma imagem com um rosto reconhecível primeiro.' });
      return;
    }

    setIsAnalyzing(true);
    try {
      await onRegisterPerson(name, phone, capturedPhoto, detectedDescriptor);
      setStatusMsg({ type: 'success', text: `Sucesso: ${name} cadastrado(a) biometricamente!` });
      
      // Reset Form State
      setName('');
      setPhone('');
      setCapturedPhoto(null);
      setDetectedDescriptor(null);
    } catch (err) {
      setStatusMsg({ type: 'error', text: 'Não foi possível cadastrar no banco de dados. Tente novamente.' });
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleDeleteClick = (id: string, personName: string) => {
    if (window.confirm(`Tem certeza de que deseja remover ${personName}? Essa pessoa não será mais reconhecida para acessos.`)) {
      onDeletePerson(id);
    }
  };

  return (
    <div id="people-manager" className="grid grid-cols-1 lg:grid-cols-12 gap-6 max-w-6xl mx-auto font-mono">
      
      {/* Registration Column */}
      <div className="lg:col-span-5 space-y-6">
        <div className="bg-zinc-950 p-6 border border-white/10 relative">
          <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-cyan-400"></div>
          <div className="absolute top-0 right-0 w-2 h-2 border-t border-r border-cyan-400"></div>
          <div className="absolute bottom-0 left-0 w-2 h-2 border-b border-l border-cyan-400"></div>
          <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-cyan-400"></div>

          <div className="flex items-center gap-2.5 mb-6">
            <UserPlus className="text-cyan-400" size={18} />
            <h2 className="text-xs font-bold text-cyan-400 uppercase tracking-widest">[ CADASTRO DE IDENTIDADE ]</h2>
          </div>

          {!modelsLoaded && (
            <div className="p-4 bg-amber-950/20 rounded-xs border border-amber-800 text-amber-400 text-[10px] uppercase flex gap-2 mb-4 leading-normal">
              <Loader2 className="w-4 h-4 animate-spin shrink-0 text-amber-500" />
              <span>Aguardando ativação dos pesos neurais para extração de matriz de distância...</span>
            </div>
          )}

          <form onSubmit={handleRegister} className="space-y-5">
            <div className="space-y-1">
              <label className="block text-[9px] uppercase text-zinc-500 tracking-wider">Nome Completo</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex: Rodrigo Costa"
                className="w-full bg-zinc-900 border-b border-zinc-700 py-2 px-2 text-white placeholder-zinc-600 focus:border-cyan-500 focus:outline-none text-xs transition-colors rounded-none"
                required
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[9px] uppercase text-zinc-500 tracking-wider">Telefone / Contato</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Ex: +55 (11) 99876-5432"
                className="w-full bg-zinc-900 border-b border-zinc-700 py-2 px-2 text-white placeholder-zinc-600 focus:border-cyan-500 focus:outline-none text-xs font-mono rounded-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[9px] uppercase text-zinc-500 tracking-wider">Selecionar Câmera de Entrada</label>
              <select
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                className="w-full bg-zinc-900 border-b border-zinc-700 py-2 px-2 text-zinc-300 focus:border-cyan-500 focus:outline-none text-xs font-mono rounded-none uppercase cursor-pointer"
              >
                {devices.map((device, idx) => (
                  <option key={device.deviceId} value={device.deviceId} className="bg-zinc-950 text-white text-xs">
                    {device.label || `CÂMERA DE BIOMETRIA #${idx + 1}`}
                  </option>
                ))}
                {devices.length === 0 && (
                  <option value="" className="bg-zinc-950 text-white">REQUISITANDO ACESSO...</option>
                )}
              </select>
            </div>

            {/* Capturing or Photo Area */}
            <div className="space-y-2">
              <label className="block text-[9px] uppercase text-zinc-500 tracking-wider">Mapeamento Vetorial Rosto</label>
              
              <div className="relative border border-dashed border-zinc-800 rounded-none overflow-hidden aspect-video bg-zinc-900/50 flex flex-col items-center justify-center p-2 text-zinc-500">
                
                {/* Active live video camera stream */}
                <video
                  ref={videoRef}
                  autoPlay
                  muted
                  playsInline
                  className={`absolute inset-0 w-full h-full object-cover scale-x-[-1] z-10 ${isCameraActive ? 'block' : 'hidden'}`}
                />

                {isCameraActive && (
                  <div className="absolute inset-x-0 top-0 h-0.5 bg-cyan-400 shadow-md shadow-cyan-400 animate-scanner-down z-20 pointer-events-none"></div>
                )}

                {/* Displaying static preview image with face analytical overlay */}
                {capturedPhoto && !isCameraActive && (
                  <div className="absolute inset-0 bg-zinc-950 z-10 flex items-center justify-center">
                    <img
                      src={capturedPhoto}
                      alt="Captura"
                      className="w-full h-full object-cover"
                    />
                    {detectedDescriptor && (
                      <div className="absolute bottom-2 left-2 bg-cyan-500 text-black text-[9px] px-2 py-0.5 font-bold uppercase rounded-none flex items-center gap-1 z-20">
                        <CheckCircle size={10} /> SINAL DIGITAL EXTRAÍDO
                      </div>
                    )}
                  </div>
                )}

                {/* Default placeholder UI when inactive */}
                {!isCameraActive && !capturedPhoto && (
                  <div className="text-center space-y-2 p-4">
                    <Camera className="w-8 h-8 mx-auto text-zinc-600" />
                    <span className="block text-[9px] text-zinc-500 uppercase tracking-wider">Nenhuma Fonte de Captura</span>
                  </div>
                )}
              </div>

              {/* Action Buttons inside the media container */}
              <div className="flex gap-2">
                {isCameraActive ? (
                  <button
                    type="button"
                    onClick={handleCaptureSnapshot}
                    disabled={!modelsLoaded || isAnalyzing}
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-[10px] font-bold uppercase bg-cyan-500 hover:bg-white text-black transition-colors cursor-pointer"
                  >
                    <ScanLine size={12} className={isAnalyzing ? 'animate-pulse' : ''} />
                    {isAnalyzing ? 'FILTRANDO...' : 'MAPEAR ROSTO'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={startCamera}
                    disabled={!modelsLoaded}
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-[10px] font-bold uppercase border border-white/20 hover:bg-white hover:text-black transition-colors cursor-pointer text-white"
                  >
                    <Camera size={12} />
                    WEBCAM
                  </button>
                )}

                {!isCameraActive && (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={!modelsLoaded}
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-[10px] font-bold uppercase border border-white/20 hover:bg-white hover:text-black transition-colors cursor-pointer text-white"
                  >
                    <Upload size={12} />
                    SUBIR FOTO
                  </button>
                )}

                {isCameraActive && (
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="px-3 py-2 text-[10px] font-bold uppercase bg-rose-950/40 text-rose-400 hover:bg-rose-500 hover:text-black transition-colors cursor-pointer border border-rose-900/50"
                  >
                    FECHAR
                  </button>
                )}

                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileUpload}
                  accept="image/*"
                  className="hidden"
                />
              </div>
            </div>

            {statusMsg && (
              <div className={`p-3 text-[10px] uppercase border leading-relaxed ${
                statusMsg.type === 'success' 
                  ? 'bg-cyan-950/30 text-cyan-400 border-cyan-800/40'
                  : statusMsg.type === 'error'
                  ? 'bg-rose-950/30 text-rose-400 border-rose-850/40'
                  : 'bg-zinc-900 text-zinc-300 border-zinc-800'
              }`}>
                {statusMsg.text}
              </div>
            )}

            <button
              type="submit"
              disabled={isAnalyzing || !name.trim() || !capturedPhoto || !detectedDescriptor}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 text-xs font-black uppercase tracking-widest text-black bg-cyan-500 hover:bg-white disabled:bg-zinc-900 disabled:text-zinc-600 disabled:border-transparent border-none transition-colors cursor-pointer mt-4"
            >
              SALVAR NO BANCO
            </button>
          </form>
        </div>
      </div>

      {/* Database Persons List Column */}
      <div className="lg:col-span-7">
        <div className="bg-zinc-950 border border-white/10 overflow-hidden h-full flex flex-col relative">
          <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-cyan-400"></div>
          <div className="absolute top-0 right-0 w-2 h-2 border-t border-r border-cyan-400"></div>
          <div className="absolute bottom-0 left-0 w-2 h-2 border-b border-l border-cyan-400"></div>
          <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-cyan-400"></div>

          <div className="p-5 border-b border-white/10 bg-black flex justify-between items-center">
            <div>
              <h2 className="text-xs font-bold text-cyan-400 uppercase tracking-widest">[ BASE BIOMÉTRICA ATIVA ]</h2>
              <p className="text-[10px] text-zinc-500 uppercase mt-1">Registros Locais Indexados</p>
            </div>
            <span className="px-2.5 py-0.5 text-[9px] font-bold uppercase tracking-widest bg-cyan-950/40 text-cyan-400 border border-cyan-800/30">
              {people.length} PERFIS
            </span>
          </div>

          {people.length === 0 ? (
            <div className="flex-1 p-12 flex flex-col items-center justify-center text-center text-zinc-500">
              <ShieldAlert className="w-12 h-12 text-zinc-700 mb-3" />
              <p className="text-xs font-bold uppercase tracking-wider">BANCO VAZIO</p>
              <p className="text-[10px] text-zinc-500 mt-2 max-w-xs uppercase leading-relaxed">
                Nenhum sinal biométrico indexado. Complete um cadastro para popular a matriz de identificadores.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/5 overflow-y-auto flex-1 max-h-[500px]">
              {people.map((person) => (
                <div key={person.id} className="p-4 flex items-center justify-between hover:bg-white/5 transition-all group">
                  <div className="flex items-center gap-3">
                    <img
                      src={person.photo}
                      alt={person.name}
                      className="w-12 h-12 rounded-none object-cover border border-white/20 group-hover:border-cyan-500 transition-colors"
                    />
                    <div>
                      <h4 className="font-bold text-white text-xs leading-none uppercase">{person.name}</h4>
                      <p className="text-[10px] font-mono text-zinc-500 mt-1 uppercase">FONE: {person.phone || 'S/ TELEFONE'}</p>
                      <p className="text-[8px] text-zinc-600 tracking-wider uppercase mt-1">SINCRONIZADO: {new Date(person.createdAt).toLocaleDateString('pt-BR')} {new Date(person.createdAt).toLocaleTimeString('pt-BR')}</p>
                    </div>
                  </div>

                  <button
                    onClick={() => handleDeleteClick(person.id, person.name)}
                    className="p-2 text-zinc-600 hover:text-rose-500 hover:bg-rose-950/20 transition-all border border-transparent hover:border-rose-900/40 cursor-pointer"
                    title="Excluir cadastro"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

    </div>
  );
}
