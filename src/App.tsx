/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { Camera, Users, ClipboardList, Settings, Sparkles, Loader2, AlertTriangle, Video } from 'lucide-react';
import { Person, AccessLog, AppSettings } from './types';
import { loadFaceApiModels } from './services/faceApiLoader';
import { 
  initAuth as initGoogleAuth, 
  googleSignIn, 
  logout as googleLogout, 
  appendLogsToSpreadsheet
} from './services/googleDriveService';
import { User as FirebaseUser } from 'firebase/auth';

// Import our cohesive modular components
import CameraDashboard from './components/CameraDashboard';
import PeopleManager from './components/PeopleManager';
import AccessLogsView from './components/AccessLogsView';
import SettingsPanel from './components/SettingsPanel';

export default function App() {
  const [activeTab, setActiveTab] = useState<'camera' | 'register' | 'logs' | 'settings'>('camera');
  
  // Storage States
  const [people, setPeople] = useState<Person[]>([]);
  const [logs, setLogs] = useState<AccessLog[]>([]);
  const [settings, setSettings] = useState<AppSettings>({
    oscHost: '127.0.0.1',
    oscPort: 9000,
    oscAddressPrefix: '/presence',
    sheetWebhookUrl: '',
    googleSheetId: ''
  });

  // Google Workspace Authentication States
  const [googleUser, setGoogleUser] = useState<FirebaseUser | null>(null);
  const [googleToken, setGoogleToken] = useState<string | null>(null);

  // Sync Firebase Google Auth State on Mount
  useEffect(() => {
    const unsubscribe = initGoogleAuth(
      (user, token) => {
        setGoogleUser(user);
        setGoogleToken(token);
      },
      () => {
        setGoogleUser(null);
        setGoogleToken(null);
      }
    );
    return () => unsubscribe();
  }, []);

  // Loading/Progress States
  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [modelsProgress, setModelsProgress] = useState('Verificando ambiente neural...');
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [isLoadingData, setIsLoadingData] = useState(true);

  // Load Model weights inside browser on mount
  useEffect(() => {
    async function initModels() {
      try {
        await loadFaceApiModels((msg) => setModelsProgress(msg));
        setModelsLoaded(true);
      } catch (err) {
        console.error("Falha ao inicializar modelos", err);
        setModelsError("Não foi possível carregar as redes neurais a partir do CDN. Verifique sua conexão com a rede.");
      }
    }
    initModels();
  }, []);

  // Fetch registered profiles, history logs and server configurations on mount
  const fetchData = async () => {
    setIsLoadingData(true);
    try {
      const [peopleRes, logsRes, settingsRes] = await Promise.all([
        fetch('/api/people'),
        fetch('/api/logs'),
        fetch('/api/settings')
      ]);

      if (peopleRes.ok) setPeople(await peopleRes.json());
      if (logsRes.ok) setLogs(await logsRes.json());
      if (settingsRes.ok) setSettings(await settingsRes.json());
    } catch (err) {
      console.error("Falha ao conectar ao servidor backend:", err);
    } finally {
      setIsLoadingData(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  // Action methods bridging components
  const handleRegisterPerson = async (name: string, phone: string, photo: string, descriptor: number[]) => {
    const res = await fetch('/api/people', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, phone, photo, descriptor })
    });

    if (!res.ok) {
      throw new Error("Erro ao criar cadastro no servidor.");
    }

    const createdPerson = await res.json();
    setPeople(prev => [createdPerson, ...prev]);
    return createdPerson;
  };

  const handleDeletePerson = async (id: string) => {
    const res = await fetch(`/api/people/${id}`, {
      method: 'DELETE'
    });

    if (res.ok) {
      setPeople(prev => prev.filter(p => p.id !== id));
    } else {
      alert("Falha ao remover pessoa cadastrada do banco de dados.");
    }
  };

  const handleLogAccess = async (personId: string, name: string, phone: string) => {
    try {
      const res = await fetch('/api/logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ personId, name, phone })
      });

      if (res.ok) {
        const createdLog = await res.json();
        setLogs(prev => [createdLog, ...prev]);

        // Auto-trigger client-to-sheets webhook transmission when possible
        if (settings.sheetWebhookUrl) {
          fetch(settings.sheetWebhookUrl, {
            method: 'POST',
            mode: 'no-cors',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name,
              phone,
              date: new Date().toLocaleDateString('pt-BR'),
              time: new Date().toLocaleTimeString('pt-BR')
            })
          }).catch(e => console.error("Sheets Webhook dispatch bypassed:", e));
        }

        // Direct auto-synchronization if logged in with Google and SheetId exists
        if (googleToken && settings.googleSheetId) {
          appendLogsToSpreadsheet(googleToken, settings.googleSheetId, [createdLog])
            .catch(e => console.error("Falha ao sincronizar log diretamente com a planilha:", e));
        }
      }
    } catch (err) {
      console.error("Erro ao registrar log de acesso:", err);
    }
  };

  const handleSaveSettings = async (updatedSettings: AppSettings) => {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updatedSettings)
    });

    if (res.ok) {
      setSettings(await res.json());
    } else {
      throw new Error("Erro ao salvar definições no servidor.");
    }
  };

  const handleClearLogs = async () => {
    const res = await fetch('/api/logs/clear', {
      method: 'POST'
    });

    if (res.ok) {
      setLogs([]);
    } else {
      alert("Erro ao limpar dados d banco.");
    }
  };

  return (
    <div className="min-h-screen bg-black text-white font-sans flex flex-col antialiased selection:bg-cyan-500 selection:text-black">
      
      {/* Laser Cyan Accent Line */}
      <div className="h-1.5 w-full bg-cyan-500" />

      {/* Header Bar */}
      <header id="main-header" className="bg-black border-b border-white/20 py-5 px-8 shrink-0">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4">
          
          {/* Logo Heading */}
          <div className="flex items-center gap-4">
            <div className="w-10 h-10 bg-cyan-500 rounded-full flex items-center justify-center animate-pulse">
              <div className="w-4 h-4 bg-black rounded-full"></div>
            </div>
            <div>
              <h1 className="text-2xl font-black tracking-tighter uppercase italic text-white flex items-center gap-2">
                Vision-OSC // v1.1
                <span className="inline-flex px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-widest bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 rounded-xs">Real-Time</span>
              </h1>
              <p className="text-xs text-zinc-400 font-mono">RECONHECIMENTO BIOMÉTRICO LOCAL • SAÍDA OSC UDP • GOOGLE SHEETS CONTINUADO</p>
            </div>
          </div>

          {/* Model state feedback telemetry */}
          <div className="flex items-center gap-8 font-mono text-right shrink-0">
            <div>
              <span className="block text-[10px] text-cyan-400 uppercase">Status do Servidor</span>
              <div className="flex items-center justify-end gap-1.5">
                {isLoadingData ? (
                  <span className="text-sm font-bold text-amber-500 animate-pulse uppercase">SINCRONIZANDO...</span>
                ) : (
                  <span className="text-sm font-bold text-white uppercase">SINC. LOCAL: OK</span>
                )}
              </div>
            </div>

            <div>
              <span className="block text-[10px] text-cyan-400 uppercase">Pesos Neurais</span>
              <div className="flex items-center justify-end gap-1.5 text-xs">
                {modelsError ? (
                  <span className="text-sm font-bold text-rose-500 uppercase">FALHA CDN</span>
                ) : modelsLoaded ? (
                  <span className="text-sm font-bold text-cyan-400 uppercase">REDE ATIVA</span>
                ) : (
                  <span className="text-sm font-bold text-zinc-500 animate-pulse uppercase">CARREGANDO...</span>
                )}
              </div>
            </div>
          </div>

        </div>
      </header>

      {/* Main Container Workspace */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 md:p-6 space-y-6 flex flex-col justify-between">
        
        {/* Navigation Tabs bar */}
        <div className="flex border-b border-white/10 gap-2 overflow-x-auto pb-0.5 shrink-0 bg-zinc-950/80 p-1 rounded-lg">
          <button
            onClick={() => setActiveTab('camera')}
            className={`flex items-center gap-2 px-5 py-3 border-b-2 text-xs font-mono font-bold uppercase tracking-widest transition-all cursor-pointer ${
              activeTab === 'camera'
                ? 'border-cyan-500 text-cyan-400 bg-cyan-500/5'
                : 'border-transparent text-zinc-500 hover:text-zinc-200 hover:border-zinc-700'
            }`}
          >
            <Camera size={14} className={activeTab === 'camera' ? 'text-cyan-400' : ''} />
            [ 01 ] Monitor Facial
          </button>
          
          <button
            onClick={() => setActiveTab('register')}
            className={`flex items-center gap-2 px-5 py-3 border-b-2 text-xs font-mono font-bold uppercase tracking-widest transition-all cursor-pointer ${
              activeTab === 'register'
                ? 'border-cyan-500 text-cyan-400 bg-cyan-500/5'
                : 'border-transparent text-zinc-500 hover:text-zinc-200 hover:border-zinc-700'
            }`}
          >
            <Users size={14} className={activeTab === 'register' ? 'text-cyan-400' : ''} />
            [ 02 ] Mapear Biometria
          </button>

          <button
            onClick={() => setActiveTab('logs')}
            className={`flex items-center gap-2 px-5 py-3 border-b-2 text-xs font-mono font-bold uppercase tracking-widest transition-all cursor-pointer ${
              activeTab === 'logs'
                ? 'border-cyan-500 text-cyan-400 bg-cyan-500/5'
                : 'border-transparent text-zinc-500 hover:text-zinc-200 hover:border-zinc-700'
            }`}
          >
            <ClipboardList size={14} className={activeTab === 'logs' ? 'text-cyan-400' : ''} />
            [ 03 ] Histórico Acessos
          </button>

          <button
            onClick={() => setActiveTab('settings')}
            className={`flex items-center gap-2 px-5 py-3 border-b-2 text-xs font-mono font-bold uppercase tracking-widest transition-all cursor-pointer ${
              activeTab === 'settings'
                ? 'border-cyan-500 text-cyan-400 bg-cyan-500/5'
                : 'border-transparent text-zinc-500 hover:text-zinc-200 hover:border-zinc-700'
            }`}
          >
            <Settings size={14} className={activeTab === 'settings' ? 'text-cyan-400' : ''} />
            [ 04 ] Configurações
          </button>
        </div>

        {/* Global Loading feedback for Backend Sync initialization */}
        {isLoadingData && (
          <div className="p-12 text-center text-zinc-400 flex flex-col items-center justify-center gap-4 bg-zinc-950 border border-white/10 rounded-xl flex-1 max-w-xl mx-auto my-12">
            <Loader2 className="w-8 h-8 animate-spin text-cyan-500" />
            <span className="text-sm font-mono uppercase tracking-wider text-cyan-400">Sincronizando banco biométrico local...</span>
          </div>
        )}

        {/* Neural Network Error alert wrapper */}
        {modelsError && !isLoadingData && (
          <div className="p-5 bg-rose-950/50 text-rose-200 rounded-xl border border-rose-800 text-xs font-mono max-w-xl mx-auto flex items-center gap-3">
            <AlertTriangle className="w-6 h-6 text-rose-500 shrink-0" />
            <p className="leading-relaxed uppercase">[ERRO NEURAL]: {modelsError}</p>
          </div>
        )}

        {/* Display Active Tab element */}
        {!isLoadingData && (
          <div className="flex-1 overflow-y-auto pr-1">
            {activeTab === 'camera' && (
              <CameraDashboard
                people={people}
                onLogAccess={handleLogAccess}
                modelsLoaded={modelsLoaded}
                oscStatus={{
                  active: modelsLoaded,
                  host: settings.oscHost,
                  port: settings.oscPort
                }}
              />
            )}

            {activeTab === 'register' && (
              <PeopleManager
                people={people}
                onRegisterPerson={handleRegisterPerson}
                onDeletePerson={handleDeletePerson}
                modelsLoaded={modelsLoaded}
              />
            )}

            {activeTab === 'logs' && (
              <AccessLogsView
                logs={logs}
                onRefresh={fetchData}
                sheetWebhookUrl={settings.sheetWebhookUrl}
                googleToken={googleToken}
                googleUser={googleUser}
                googleSheetId={settings.googleSheetId}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsPanel
                settings={settings}
                onSaveSettings={handleSaveSettings}
                onClearLogs={handleClearLogs}
                googleToken={googleToken}
                googleUser={googleUser}
                onGoogleLogin={async () => {
                  try {
                    const result = await googleSignIn();
                    if (result) {
                      setGoogleUser(result.user);
                      setGoogleToken(result.accessToken);
                    }
                  } catch (err: any) {
                    alert(`Falha no login Google: ${err.message || err}`);
                  }
                }}
                onGoogleLogout={async () => {
                  await googleLogout();
                  setGoogleUser(null);
                  setGoogleToken(null);
                }}
              />
            )}
          </div>
        )}

      </main>

      {/* Artistic Flair custom designed footer mimicking requested layout */}
      <footer id="main-footer" className="h-12 border-t border-white/20 bg-cyan-500 text-black flex items-center px-8 text-[10px] font-mono font-bold tracking-[0.2em] uppercase justify-between shrink-0">
        <div>CPU LOAD: 26% | RAM: 1.4GB | FPS: 60</div>
        <div className="hidden sm:block">SISTEMA DE ACESSO GEOMÉTRICO - PROTOCOLO OSC ATIVO</div>
        <div>2026 VISION-OSC LTD.</div>
      </footer>

    </div>
  );
}
