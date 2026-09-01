/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { 
  Network, 
  Database, 
  Copy, 
  Check, 
  FileSpreadsheet, 
  Loader2, 
  RefreshCw, 
  LogIn, 
  LogOut, 
  Info, 
  ArrowUpRight,
  Terminal,
  Download
} from 'lucide-react';
import { AppSettings } from '../types';
import { createSpreadsheet } from '../services/googleDriveService';

interface SettingsPanelProps {
  settings: AppSettings;
  onSaveSettings: (settings: AppSettings) => Promise<void>;
  onClearLogs: () => Promise<void>;
  googleToken: string | null;
  googleUser: any;
  onGoogleLogin: () => Promise<void>;
  onGoogleLogout: () => Promise<void>;
}

export default function SettingsPanel({
  settings,
  onSaveSettings,
  onClearLogs,
  googleToken,
  googleUser,
  onGoogleLogin,
  onGoogleLogout
}: SettingsPanelProps) {
  const [host, setHost] = useState(settings.oscHost);
  const [port, setPort] = useState(settings.oscPort);
  const [prefix, setPrefix] = useState(settings.oscAddressPrefix);
  const [webhookUrl, setWebhookUrl] = useState(settings.sheetWebhookUrl);
  const [sheetId, setSheetId] = useState(settings.googleSheetId);
  const [isSaving, setIsSaving] = useState(false);
  const [isCreatingSheet, setIsCreatingSheet] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'success' | 'error'>('idle');
  
  const [copiedScript, setCopiedScript] = useState(false);
  const [copiedBridge, setCopiedBridge] = useState(false);
  const [currentDomain, setCurrentDomain] = useState('localhost:3000');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setCurrentDomain(window.location.host);
    }
  }, []);

  useEffect(() => {
    setHost(settings.oscHost);
    setPort(settings.oscPort);
    setPrefix(settings.oscAddressPrefix);
    setWebhookUrl(settings.sheetWebhookUrl);
    setSheetId(settings.googleSheetId);
  }, [settings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setSaveStatus('idle');
    try {
      await onSaveSettings({
        oscHost: host,
        oscPort: Number(port),
        oscAddressPrefix: prefix,
        sheetWebhookUrl: webhookUrl,
        googleSheetId: sheetId,
      });
      setSaveStatus('success');
      setTimeout(() => setSaveStatus('idle'), 3000);
    } catch (err) {
      setSaveStatus('error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleCreateAutoSheet = async () => {
    if (!googleToken) {
      alert("Por favor, faça login com a conta do Google Drive primeiro.");
      return;
    }

    setIsCreatingSheet(true);
    try {
      const newSheetId = await createSpreadsheet(googleToken, "Vision-Biometric-Access-Logs");
      setSheetId(newSheetId);
      
      // Auto-save settings with new sheet ID
      await onSaveSettings({
        oscHost: host,
        oscPort: Number(port),
        oscAddressPrefix: prefix,
        sheetWebhookUrl: webhookUrl,
        googleSheetId: newSheetId,
      });
      
      alert(`🎉 Planilha criada e vinculada com sucesso no seu Google Drive!\n\nNome: Vision-Biometric-Access-Logs\nID: ${newSheetId}`);
    } catch (err: any) {
      console.error(err);
      alert(`Erro ao criar planilha automaticamente: ${err.message || err}`);
    } finally {
      setIsCreatingSheet(false);
    }
  };

  const handleClearLogsClick = () => {
    if (window.confirm("Tem certeza de que deseja limpar todo o histórico local de acessos? Esta ação não pode ser desfeita.")) {
      onClearLogs();
    }
  };

  const appsScriptCode = `function doPost(e) {
  try {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
    var data = JSON.parse(e.postData.contents);
    
    // Insere os campos: Nome, Telefone, Data, Hora
    var now = new Date();
    sheet.appendRow([
      data.name,
      data.phone || 'N/A',
      now.toLocaleDateString('pt-BR'),
      now.toLocaleTimeString('pt-BR')
    ]);
    
    return ContentService.createTextOutput(JSON.stringify({ "status": "success", "message": "Log inserido" }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ "status": "error", "message": err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}`;

  const copyScriptToClipboard = () => {
    navigator.clipboard.writeText(appsScriptCode);
    setCopiedScript(true);
    setTimeout(() => setCopiedScript(false), 2000);
  };

  const bridgeScriptCode = `# Save this file as cloud_bridge.py on your machine
# Install requirements inside your local terminal: pip install websockets python-osc
import asyncio
import websockets
import json
from pythonosc import udp_client

# Address/Port of your local TouchDesigner / Resolume / OSC target
LOCAL_OSC_IP = "${host === '127.0.0.1' ? '127.0.0.1' : host}"
LOCAL_OSC_PORT = ${port || 9000}

# Cloud Server WebSocket Endpoint (Generated based on your live URL)
CLOUD_WS_URL = "wss://${currentDomain}/api/osc-bridge"

async def receive_osc_from_cloud():
    client = udp_client.SimpleUDPClient(LOCAL_OSC_IP, LOCAL_OSC_PORT)
    print("-----------------------------------------------------------------")
    print("[*] PONTE DE REDE OSC WEB-LOCAL INICIADA...")
    print(f"[*] Escutando eventos em: {CLOUD_WS_URL}")
    print(f"[*] Encaminhando pacotes para UDP local em {LOCAL_OSC_IP}:{LOCAL_OSC_PORT}")
    print("-----------------------------------------------------------------")
    
    while True:
        try:
            async with websockets.connect(CLOUD_WS_URL) as websocket:
                print("[+] Conectado à nuvem! Encaminhando eventos em tempo real para seu receptor local...")
                async for message in websocket:
                    data = json.loads(message)
                    if "address" in data and "args" in data:
                        addr = data["address"]
                        args = data["args"]
                        client.send_message(addr, args)
                        print(f"  [RELAI] {addr} -> {args}")
        except Exception as e:
            print(f"[-] Conexão interrompida ({e}). Tentando reconectar em 3 segundos...")
            await asyncio.sleep(3)

if __name__ == "__main__":
    try:
        asyncio.run(receive_osc_from_cloud())
    except KeyboardInterrupt:
        print("\\n[*] Ponte finalizada pelo usuário.")
`;

  const copyBridgeToClipboard = () => {
    navigator.clipboard.writeText(bridgeScriptCode);
    setCopiedBridge(true);
    setTimeout(() => setCopiedBridge(false), 2000);
  };

  return (
    <div id="settings-panel" className="space-y-6 max-w-4xl mx-auto font-mono">
      
      {/* LOCAL RUNNING GUIDE & DIRECTIVES (NEW HIGHLIGHTED CARD FOR LOCAL INTENT) */}
      <div className="bg-cyan-950/20 border border-cyan-500/30 p-6 relative">
        <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-cyan-400"></div>
        <div className="absolute top-0 right-0 w-2 h-2 border-t border-r border-cyan-400"></div>
        <div className="absolute bottom-0 left-0 w-2 h-2 border-b border-l border-cyan-400"></div>
        <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-cyan-400"></div>

        <div className="flex items-start gap-4">
          <span className="p-2.5 bg-cyan-950 text-cyan-400 border border-cyan-500/20 shrink-0">
            <Info size={24} />
          </span>
          <div className="space-y-2">
            <h3 className="text-xs font-bold text-cyan-400 uppercase tracking-widest">[ EXECUTAR VISION-OSC TOTALMENTE LOCAL EM SEU PC ]</h3>
            <p className="text-[10px] text-zinc-300 uppercase leading-relaxed">
              Você sabia? Você pode rodar de forma nativa e offline todo este projeto na sua própria máquina local! 
              Rodando direto no seu computador local, o envio de dados via OSC UDP ocorre de forma automática e local (127.0.0.1:9000), sem a necessidade de manter nenhuma ponte de rede no terminal em segundo plano.
            </p>
            
            <div className="pt-2">
              <h4 className="text-[10px] font-black text-white/90">Siga os 4 passos para rodar local:</h4>
              <ol className="list-decimal list-inside space-y-1.5 text-[9px] text-zinc-400 uppercase mt-1">
                <li>Abra o menu do <strong className="text-cyan-400">Google AI Studio</strong> no topo superior e escolha <strong>"Export to ZIP"</strong> ou vincule ao seu <strong>GitHub</strong>.</li>
                <li>Extraia o arquivo ZIP do projeto no seu PC e abra o terminal dentro dita pasta.</li>
                <li>Execute o comando <code className="text-cyan-300 bg-black/40 px-1 border border-white/5">npm install</code> para baixar as ferramentas locais.</li>
                <li>Inicialize o aplicativo local rodando <code className="text-cyan-300 bg-black/40 px-1 border border-white/5 font-bold">npm run dev</code>. Acesse <code className="text-white">http://localhost:3000</code> e pronto!</li>
              </ol>
            </div>
          </div>
        </div>
      </div>

      {/* Settings Form */}
      <form onSubmit={handleSave} className="bg-zinc-950 border border-white/10 overflow-hidden relative">
        <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-cyan-400"></div>
        <div className="absolute top-0 right-0 w-2 h-2 border-t border-r border-cyan-400"></div>
        <div className="absolute bottom-0 left-0 w-2 h-2 border-b border-l border-cyan-400"></div>
        <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-cyan-400"></div>

        <div className="p-6 border-b border-white/10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-black">
          <div className="flex items-center gap-3">
            <span className="p-2 bg-cyan-950/40 text-cyan-400 border border-cyan-500/20">
              <Network size={20} />
            </span>
            <div>
              <h2 className="text-xs font-bold text-cyan-400 uppercase tracking-widest">[ DEFINIÇÕES DE TERMINAL ]</h2>
              <p className="text-[10px] text-zinc-500 uppercase mt-1">Configuração de Protocolos Ativos</p>
            </div>
          </div>
          
          <button
            type="submit"
            disabled={isSaving}
            className="flex items-center gap-2 px-5 py-3 text-[10px] font-black uppercase bg-cyan-500 hover:bg-white text-black transition-colors cursor-pointer border-none"
          >
            {isSaving ? <Loader2 className="w-3 h-3 animate-spin text-black" /> : null}
            {isSaving ? 'SALVANDO...' : 'SALVAR ALTERAÇÕES'}
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Status Alert */}
          {saveStatus === 'success' && (
            <div className="p-4 bg-cyan-950/20 text-cyan-400 text-xs border border-cyan-800/40 uppercase tracking-wider animate-fade-in">
              ✓ SUCESSO: CONFIGURAÇÕES GRAVADAS COM SUCESSO! O SERVIDOR OSC FOI REINICIADO COM SUCESSO.
            </div>
          )}
          {saveStatus === 'error' && (
            <div className="p-4 bg-rose-950/20 text-rose-400 text-xs border border-rose-800/40 uppercase tracking-wider animate-fade-in">
              ❌ ERRO: FALHA AO ATUALIZAR PARÂMETROS DO CONTAINER. VERIFIQUE OS LOGS DO BACKEND.
            </div>
          )}

          {/* Grid section */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            
            {/* OSC Network Setup */}
            <div className="space-y-4">
              <h3 className="text-[10px] font-bold text-zinc-400 flex items-center gap-2 uppercase tracking-wide">
                <Network size={16} className="text-cyan-400" />
                REDE OSC (UDP OUTBOUND)
              </h3>
              
              <div className="p-4 bg-black/40 rounded-none space-y-4 border border-white/5">
                <div className="space-y-1">
                  <label className="block text-[9px] uppercase text-zinc-500 tracking-wider">IP do Receptor (Host)</label>
                  <input
                    type="text"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="ex: 127.0.0.1"
                    className="w-full bg-zinc-900 border-b border-zinc-700 py-2 px-2 text-white placeholder-zinc-650 focus:border-cyan-500 focus:outline-none text-xs rounded-none transition-colors"
                  />
                  <p className="text-[8px] text-zinc-500 uppercase tracking-tight">IP DA MÁQUINA DE RECEPÇÃO: TOUCHDESIGNER, RESOLUME, MAX/MSP, ETC.</p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-[9px] uppercase text-zinc-500 tracking-wider">Porta OSC</label>
                    <input
                      type="number"
                      value={port}
                      onChange={(e) => setPort(Number(e.target.value))}
                      placeholder="9000"
                      className="w-full bg-zinc-900 border-b border-zinc-700 py-2 px-2 text-white focus:border-cyan-500 focus:outline-none text-xs rounded-none"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={() => { setHost('127.0.0.1'); setPort(9000); }}
                      className="w-full py-2 border border-white/10 hover:bg-white hover:text-black hover:border-white text-zinc-400 font-bold text-[9px] uppercase tracking-wider transition-colors cursor-pointer"
                    >
                      PADRÃO IP
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-[9px] uppercase text-zinc-500 tracking-wider">Prefixo do Endereço OSC</label>
                  <input
                    type="text"
                    value={prefix}
                    onChange={(e) => setPrefix(e.target.value)}
                    placeholder="/presence"
                    className="w-full bg-zinc-900 border-b border-zinc-700 py-2 px-2 text-white focus:border-cyan-500 focus:outline-none text-xs rounded-none font-mono"
                  />
                  <p className="text-[8px] text-zinc-500 uppercase">PREFIXOS INSTALADOS: `/detected` E `/unregistered`.</p>
                </div>
              </div>
            </div>

            {/* Google Sheets / Cloud Sync */}
            <div className="space-y-4">
              <h3 className="text-[10px] font-bold text-zinc-400 flex items-center gap-2 uppercase tracking-wide">
                <Database size={16} className="text-cyan-400" />
                CONEXÃO GOOGLE DRIVER & PLANILHAS
              </h3>

              <div className="p-4 bg-black/40 rounded-none space-y-4 border border-white/5">
                
                {/* Firebase Google Login Integration panel */}
                <div className="bg-zinc-900/60 p-3.5 border border-white/10 space-y-3">
                  <span className="block text-[9px] uppercase text-zinc-400 tracking-wide font-black">Conexão via Login Google (Recomendado)</span>
                  
                  {googleToken ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 p-2 bg-cyan-950/30 border border-cyan-800/40 text-[10px] text-cyan-300">
                        <span className="truncate">CONECTADO: {googleUser?.email || "Google Drive"}</span>
                        <button 
                          type="button"
                          onClick={onGoogleLogout}
                          className="px-2 py-1 bg-red-950/40 text-red-400 border border-red-900/30 font-bold uppercase transition-all hover:bg-red-500 hover:text-black hover:border-red-500 cursor-pointer text-[9px]"
                        >
                          SAIR
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={handleCreateAutoSheet}
                        disabled={isCreatingSheet}
                        className="w-full flex items-center justify-center gap-2 py-2 text-[9px] font-black uppercase text-black bg-cyan-400 hover:bg-white hover:text-black transition-colors cursor-pointer border-none"
                      >
                        {isCreatingSheet ? <Loader2 className="w-3 h-3 animate-spin text-black" /> : null}
                        {isCreatingSheet ? 'CRIANDO PLANILHA...' : 'CRIAR PLANILHA AUTOMÁTICA EM MEU DRIVE'}
                      </button>
                    </div>
                  ) : (
                    <div>
                      <button
                        type="button"
                        onClick={onGoogleLogin}
                        className="w-full flex items-center justify-center gap-2.5 py-2.5 border border-white/25 hover:border-cyan-400 font-bold font-mono text-[9px] uppercase text-zinc-300 hover:text-cyan-400 transition-colors bg-black/20 cursor-pointer"
                      >
                        <LogIn size={13} />
                        LOGAR NO GOOGLE DRIVE
                      </button>
                      <p className="text-[8px] text-zinc-500 uppercase mt-1.5 leading-relaxed">
                        FAÇA LOGIN NO GOOGLE PARA SINALIZAR REQUISITOS DE LEITURA/ESCRITA DIRETOS NA PLANILHA GOOGLE SEM SCRIPTS.
                      </p>
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-white/5 space-y-1">
                  <label className="block text-[9px] uppercase text-zinc-500 tracking-wider">ID PLANILHA GOOGLE (SINC DIREC)</label>
                  <input
                    type="text"
                    value={sheetId}
                    onChange={(e) => setSheetId(e.target.value)}
                    placeholder="ex: 1A2B3C4D5E..."
                    className="w-full bg-zinc-900 border-b border-zinc-700 py-2 px-2 text-white focus:border-cyan-500 focus:outline-none font-mono text-[10px] rounded-none"
                  />
                  <p className="text-[8px] text-zinc-500 uppercase mt-1 leading-relaxed">
                    SEU ID DE PLANILHA. SE VOCÊ CLICOU EM "CRIAR PLANILHA AUTOMÁTICA" ACIMA, ESTE ID SERÁ COPIADO E ATUALIZADO AUTOMATICAMENTE.
                  </p>
                </div>

                <div className="pt-2 border-t border-white/5 space-y-1">
                  <label className="block text-[9px] uppercase text-zinc-500 tracking-wider">WEBHOOK DO GOOGLE APPS SCRIPT (MÉTODO ANTIGO)</label>
                  <input
                    type="url"
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    placeholder="https://script.google.com/macros/s/.../exec"
                    className="w-full bg-zinc-900 border-b border-zinc-700 py-2 px-2 text-white placeholder-zinc-650 focus:border-cyan-500 focus:outline-none font-mono text-[10px] rounded-none transition-colors"
                  />
                  <p className="text-[8px] text-zinc-500 uppercase leading-relaxed">MANTIDO PARA RETROCOMPATIBILIDADE. USE SE PREFERIR NÃO LOGAR DIRETAMENTE.</p>
                </div>

              </div>
            </div>

          </div>
        </div>
      </form>

      {/* Copyable Guide for Google Apps Script Webhook */}
      <div className="bg-zinc-950 border border-white/10 overflow-hidden relative">
        <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-cyan-400"></div>
        <div className="absolute top-0 right-0 w-2 h-2 border-t border-r border-cyan-400"></div>
        <div className="absolute bottom-0 left-0 w-2 h-2 border-b border-l border-cyan-400"></div>
        <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-cyan-400"></div>

        <div className="p-6 border-b border-white/10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-black">
          <div className="flex items-center gap-3">
            <span className="p-2 bg-cyan-950/40 text-cyan-400 border border-cyan-500/20">
              <FileSpreadsheet size={18} />
            </span>
            <div>
              <h2 className="text-xs font-bold text-cyan-400 uppercase tracking-widest">[ PROCEDIMENTO GOOGLE SHEETS ]</h2>
              <p className="text-[10px] text-zinc-500 uppercase mt-1">Sincronização Contínua Automática</p>
            </div>
          </div>

          <button
            type="button"
            onClick={copyScriptToClipboard}
            className="flex items-center gap-1.5 px-4 py-2 text-[10px] font-bold uppercase tracking-wider border border-white/20 hover:bg-white hover:text-black bg-black text-cyan-400 transition-colors cursor-pointer"
          >
            {copiedScript ? <Check size={12} className="text-cyan-400" /> : <Copy size={12} />}
            {copiedScript ? 'COPIADO!' : 'COPIAR APPS SCRIPT'}
          </button>
        </div>

        <div className="p-6 text-[11px] text-zinc-400 space-y-4">
          <ol className="list-decimal list-inside space-y-2.5 uppercase leading-relaxed text-zinc-400">
            <li>Abra o <a href="https://sheets.google.com" target="_blank" rel="noopener noreferrer" className="text-cyan-400 font-bold hover:underline">Google Sheets</a> e crie uma planilha limpa.</li>
            <li>No cabeçalho, selecione <strong>Extensões</strong> &gt; <strong>Apps Script</strong>.</li>
            <li>Limpe o editor, <strong>cole o fragmento de código</strong> disponibilizado abaixo e clique em Salvar.</li>
            <li>No canto superior direito, clique em <strong>Implantar</strong> &gt; <strong>Nova Implantação</strong>.</li>
            <li>Escolha a engrenagem e selecione o tipo do recurso como <strong>Aplicativo da Web</strong>.</li>
            <li>Defina o parâmetro &quot;Quem pode acessar&quot; para <strong>Qualquer pessoa</strong> (necessário para aceitar chamadas REST seguras) e clique em Implantar.</li>
            <li>Copie a <strong>URL do aplicativo da Web</strong> e insira no painel de controle acima.</li>
          </ol>

          <pre className="p-4 bg-black text-emerald-400 text-[10px] font-mono overflow-auto max-h-64 leading-relaxed border border-white/5 select-all">
            {appsScriptCode}
          </pre>
        </div>
      </div>

      {/* Copyable Guide for local Cloud-to-Local OSC Network Bridge */}
      <div className="bg-zinc-950 border border-white/10 overflow-hidden relative">
        <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-cyan-400"></div>
        <div className="absolute top-0 right-0 w-2 h-2 border-t border-r border-cyan-400"></div>
        <div className="absolute bottom-0 left-0 w-2 h-2 border-b border-l border-cyan-400"></div>
        <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-cyan-400"></div>

        <div className="p-6 border-b border-white/10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-black">
          <div className="flex items-center gap-3">
            <span className="p-2 bg-cyan-950/40 text-cyan-400 border border-cyan-500/20">
              <Network size={18} />
            </span>
            <div>
              <h2 className="text-xs font-bold text-cyan-400 uppercase tracking-widest">[ PONTE DE REDE OSC LOCAL ]</h2>
              <p className="text-[10px] text-zinc-500 uppercase mt-1">Conectar Nuvem com TouchDesigner / Resolume Local</p>
            </div>
          </div>

          <button
            type="button"
            onClick={copyBridgeToClipboard}
            className="flex items-center gap-1.5 px-4 py-2 text-[10px] font-bold uppercase tracking-wider border border-white/20 hover:bg-white hover:text-black bg-black text-cyan-400 transition-colors cursor-pointer"
          >
            {copiedBridge ? <Check size={12} className="text-cyan-400" /> : <Copy size={12} />}
            {copiedBridge ? 'COPIADO!' : 'COPIAR PONTE PYTHON'}
          </button>
        </div>

        <div className="p-6 text-[11px] text-zinc-400 space-y-4">
          <div className="p-4 bg-cyan-950/20 border border-cyan-800/30 text-zinc-350 rounded-none leading-relaxed space-y-2 uppercase text-[10px]">
            <p className="font-bold text-cyan-400">⚡ PORQUE CORRER ESTA PONTE?</p>
            <p>O aplicativo biométrico está rodando remotamente na nuvem (Google Cloud Run). Sendo assim, o servidor não possui acesso para disparar pacotes UDP diretamente para o IP local do seu computador desktop (como 127.0.0.1 ou IPs de rede local interna).</p>
            <p>Para resolver isso sem precisar configurar firewalls complexos ou roteamento de IP público no seu roteador, disponibilizamos esta ponte WebSocket segura. O script roda localmente no seu computador, ouve as detecções enviadas pela nuvem via conexões ativas seguras e as converte em disparos UDP locais na porta {port || 9000} em tempo real!</p>
          </div>

          <ol className="list-decimal list-inside space-y-2.5 uppercase leading-relaxed text-zinc-400">
            <li>Salve o código gerado como <strong>bridge.py</strong> em sua pasta de trabalho.</li>
            <li>Abra o terminal do seu computador local e instale as bibliotecas necessárias para rodar o script:<br/>
              <code className="p-1 px-2 mx-1 bg-black text-cyan-400 text-[10px] select-all border border-white/5">pip install websockets python-osc</code>
            </li>
            <li>Inicialize a ponte local executando o seguinte comando no seu terminal:<br/>
              <code className="p-1 px-2 mx-1 bg-black text-cyan-400 text-[10px] select-all border border-white/5">python bridge.py</code>
            </li>
            <li>Pronto! Qualquer presença detectada pela câmera do navegador transmitirá informações biométricas instantâneas para seu projeto local do TouchDesigner ou Resolume Arena de forma totalmente automática.</li>
          </ol>

          <pre className="p-4 bg-black text-cyan-400 text-[10px] font-mono overflow-auto max-h-64 leading-relaxed border border-white/5 select-all">
            {bridgeScriptCode}
          </pre>
        </div>
      </div>

      {/* Guide for Running 100% Locally on PC/Mac */}
      <div className="bg-zinc-950 border border-white/10 overflow-hidden relative">
        <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-cyan-400"></div>
        <div className="absolute top-0 right-0 w-2 h-2 border-t border-r border-cyan-400"></div>
        <div className="absolute bottom-0 left-0 w-2 h-2 border-b border-l border-cyan-400"></div>
        <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-cyan-400"></div>

        <div className="p-6 border-b border-white/10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-black">
          <div className="flex items-center gap-3">
            <span className="p-2 bg-cyan-950/40 text-cyan-400 border border-cyan-500/20">
              <Terminal size={18} />
            </span>
            <div>
              <h2 className="text-xs font-bold text-cyan-400 uppercase tracking-widest">[ EXECUTAR PROJETO 100% LOCALMENTE ]</h2>
              <p className="text-[10px] text-zinc-500 uppercase mt-1">Windows (.BAT) &amp; macOS / Linux (.COMMAND)</p>
            </div>
          </div>
        </div>

        <div className="p-6 text-[11px] text-zinc-400 space-y-4">
          <div className="p-4 bg-zinc-900/80 border border-white/10 text-zinc-300 rounded-none leading-relaxed space-y-2 uppercase text-[10px]">
            <p className="font-bold text-cyan-400">🖥️ COMO EXECUTAR TUDO NO SEU PRÓPRIO COMPUTADOR:</p>
            <p>Ao rodar localmente, o servidor Node.js dispara pacotes OSC via UDP diretamente para o seu software (TouchDesigner, Resolume, Max/MSP) em <code className="text-cyan-400 bg-black px-1.5 py-0.5 border border-white/10">127.0.0.1:{port || 9000}</code> com latência zero e sem necessidade de conexão externa.</p>
          </div>

          <ol className="list-decimal list-inside space-y-3 uppercase leading-relaxed text-zinc-400">
            <li>
              <strong>1. Baixar o código:</strong> No menu superior direito do Google AI Studio, clique nos três pontinhos ou em <strong>Exportar como ZIP</strong> (ou clone via Git).
            </li>
            <li>
              <strong>2. Ter o Node.js instalado:</strong> Se ainda não tiver, baixe e instale a versão LTS do <a href="https://nodejs.org" target="_blank" rel="noopener noreferrer" className="text-cyan-400 underline font-bold">Node.js (https://nodejs.org)</a>.
            </li>
            <li>
              <strong>3. Execução Rápida (1 clique):</strong>
              <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 bg-black border border-white/10">
                  <span className="text-cyan-400 font-bold block mb-1">🪟 NO WINDOWS:</span>
                  Dê um duplo clique no arquivo <strong className="text-white">iniciar_windows.bat</strong> que criamos na pasta raiz do projeto. Ele instala as dependências e abre o navegador automaticamente.
                </div>
                <div className="p-3 bg-black border border-white/10">
                  <span className="text-cyan-400 font-bold block mb-1">🍎 NO MAC / LINUX:</span>
                  Dê um duplo clique em <strong className="text-white">iniciar_mac.command</strong> (ou rode <code className="text-cyan-400 bg-zinc-900 px-1">npm install &amp;&amp; npm run dev</code> no terminal).
                </div>
              </div>
            </li>
            <li>
              <strong>4. Testar os Sinais OSC:</strong> Abra o TouchDesigner ou Resolume escutando a porta UDP <strong>{port || 9000}</strong> e inicie a câmera. As presenças e IDs serão emitidos diretamente na sua placa de rede local!
            </li>
          </ol>
        </div>
      </div>

      {/* Database Maintenance Panel */}
      <div className="bg-zinc-950 border border-white/10 p-6 relative">
        <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-cyan-400"></div>
        <div className="absolute top-0 right-0 w-2 h-2 border-t border-r border-cyan-400"></div>
        <div className="absolute bottom-0 left-0 w-2 h-2 border-b border-l border-cyan-400"></div>
        <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-cyan-400"></div>

        <h3 className="text-xs font-bold text-rose-500 uppercase tracking-widest mb-1">[ PURGA E MANUTENÇÃO ]</h3>
        <p className="text-[10px] text-zinc-500 uppercase mb-4">Administração de Propriedades de Registros de Acesso</p>
        
        <div className="flex">
          <button
            type="button"
            onClick={handleClearLogsClick}
            className="px-5 py-3 text-[10px] font-bold uppercase tracking-wider bg-rose-950/20 text-rose-400 hover:bg-rose-600 hover:text-white border border-rose-950/40 cursor-pointer transition-colors"
          >
            LIMPAR HISTÓRICO DE ACESSOS LOCAL
          </button>
        </div>
      </div>
    </div>
  );
}
