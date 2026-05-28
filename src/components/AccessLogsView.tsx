/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Calendar, Search, FileDown, RefreshCw, Send, Check } from 'lucide-react';
import { AccessLog } from '../types';
import { appendLogsToSpreadsheet } from '../services/googleDriveService';

interface AccessLogsViewProps {
  logs: AccessLog[];
  onRefresh: () => Promise<void>;
  sheetWebhookUrl?: string;
  googleToken?: string | null;
  googleUser?: any;
  googleSheetId?: string;
}

export default function AccessLogsView({
  logs,
  onRefresh,
  sheetWebhookUrl,
  googleToken,
  googleUser,
  googleSheetId
}: AccessLogsViewProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncCount, setSyncCount] = useState<number | null>(null);

  const filteredLogs = logs.filter(log =>
    log.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    log.phone.includes(searchTerm)
  );

  const formatDateTime = (isoString: string) => {
    try {
      const date = new Date(isoString);
      return {
        date: date.toLocaleDateString('pt-BR'),
        time: date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      };
    } catch {
      return { date: isoString, time: '' };
    }
  };

  const handleExportCSV = () => {
    if (logs.length === 0) {
      alert("Nenhum log disponível para exportar.");
      return;
    }

    const headers = ['ID', 'Nome', 'Telefone', 'Data', 'Hora', 'Timestamp ISO'];
    const rows = logs.map(log => {
      const { date, time } = formatDateTime(log.timestamp);
      return [
        log.id,
        log.name,
        log.phone || '',
        date,
        time,
        log.timestamp
      ];
    });

    // Generate CSV string with BOM for correct Portuguese accent rendering in Excel
    const csvContent = 
      "\uFEFF" + 
      [headers.join(';'), ...rows.map(r => r.map(val => `"${val.replace(/"/g, '""')}"`).join(';'))].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `historico_acessos_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleBulkSyncToSheet = async () => {
    if (logs.length === 0) {
      alert("Não há registros de logs para sincronizar.");
      return;
    }

    if (googleToken) {
      if (!googleSheetId) {
        alert("Sua conta Google está conectada, mas nenhum ID de Planilha Google foi configurado na aba 'Configurações'. Insira um ID ou crie uma planilha lá.");
        return;
      }

      const confirmed = window.confirm(`[MODO GOOGLE DRIVE] Deseja sincronizar todos os ${logs.length} logs diretamente via API na sua planilha cadastrada?`);
      if (!confirmed) return;

      setIsSyncing(true);
      try {
        // Direct, high-performance batch insert via Sheets REST API
        await appendLogsToSpreadsheet(googleToken, googleSheetId, [...logs].reverse());
        setSyncCount(logs.length);
        setTimeout(() => setSyncCount(null), 4000);
      } catch (err: any) {
        console.error("Erro na sincronização direta do Sheets:", err);
        alert(`Erro de sincronização: ${err.message || err}`);
      } finally {
        setIsSyncing(false);
      }
      return;
    }

    // Fallback: Webhook
    if (!sheetWebhookUrl) {
      alert("Para sincronizar: Faça login com o Google na aba 'Configurações' OU configure uma URL de Webhook do Google Apps Script.");
      return;
    }

    const confirmed = window.confirm(`[MODO WEBHOOK] Deseja sincronizar todos os ${logs.length} logs com sua Planilha Google via Webhook anterior?`);
    if (!confirmed) return;

    setIsSyncing(true);
    let successfulSyncs = 0;

    try {
      // Loop backwards to sync from oldest to newest in Sheets
      const reversedLogs = [...logs].reverse();
      
      for (const log of reversedLogs) {
        try {
          const { date, time } = formatDateTime(log.timestamp);
          const response = await fetch(sheetWebhookUrl, {
            method: 'POST',
            mode: 'no-cors', // standard cross-origin script execution
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: log.name,
              phone: log.phone,
              date,
              time
            })
          });
          successfulSyncs++;
        } catch (err) {
          console.error("Incomplete log transmission on item:", log.name, err);
        }
      }

      setSyncCount(successfulSyncs);
      setTimeout(() => setSyncCount(null), 4000);
    } catch (e) {
      alert("Erro ao realizar a sincronização. Verifique se o endereço do webhook está correto.");
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <div id="access-logs-view" className="space-y-6 max-w-5xl mx-auto font-mono">
      {/* Top Header Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-zinc-950 p-4 border border-white/10 relative">
        <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-cyan-400"></div>
        <div className="absolute top-0 right-0 w-2 h-2 border-t border-r border-cyan-400"></div>
        <div className="absolute bottom-0 left-0 w-2 h-2 border-b border-l border-cyan-400"></div>
        <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-cyan-400"></div>

        {/* Search Input */}
        <div className="relative flex-1 max-w-md">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="PROCURAR POR NOME OU REGISTRO..."
            className="w-full pl-9 pr-4 py-2 bg-zinc-900 border border-zinc-800 text-white font-mono placeholder-zinc-650 text-xs focus:outline-none focus:border-cyan-500 rounded-none transition-colors"
          />
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={onRefresh}
            className="flex items-center gap-2 px-4 py-2 text-[10px] font-bold uppercase border border-white/10 hover:bg-white hover:text-black transition-colors bg-black text-zinc-300 cursor-pointer"
            title="Atualizar lista"
          >
            <RefreshCw size={12} />
            SINC. LOCAL
          </button>

          <button
            onClick={handleExportCSV}
            disabled={filteredLogs.length === 0}
            className="flex items-center gap-2 px-4 py-2 text-[10px] font-bold uppercase border border-white/10 hover:bg-white hover:text-black transition-colors bg-black text-zinc-300 disabled:opacity-40 cursor-pointer"
          >
            <FileDown size={12} />
            EXPORTAR CSV
          </button>

          <button
            onClick={handleBulkSyncToSheet}
            disabled={isSyncing}
            className="flex items-center gap-2 px-4 py-2 text-[10px] font-black uppercase tracking-wider bg-cyan-500 hover:bg-white text-black transition-colors cursor-pointer disabled:bg-zinc-900 disabled:text-zinc-600 border-none"
          >
            {isSyncing ? (
              <RefreshCw size={12} className="animate-spin" />
            ) : syncCount ? (
              <Check size={12} />
            ) : (
              <Send size={12} fill="currentColor" />
            )}
            {isSyncing ? 'SINCRONIZANDO...' : syncCount ? `SINC: ${syncCount}` : 'SINCRONIZAR SHEETS'}
          </button>
        </div>
      </div>

      {syncCount && (
        <div className="bg-cyan-950/20 text-cyan-400 p-4 border border-cyan-800/40 text-[10px] uppercase tracking-wider flex items-center gap-2 animate-fade-in">
          🎉 SUCESSO: TRANSMITIDOS {syncCount} LOGS PARA A PLANILHA DO GOOGLE RECENTEMENTE!
        </div>
      )}

      {/* Logs Table Card */}
      <div className="bg-zinc-950 border border-white/10 overflow-hidden relative">
        <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-cyan-400"></div>
        <div className="absolute top-0 right-0 w-2 h-2 border-t border-r border-cyan-400"></div>
        <div className="absolute bottom-0 left-0 w-2 h-2 border-b border-l border-cyan-400"></div>
        <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-cyan-400"></div>

        <div className="p-4 border-b border-white/10 bg-black flex justify-between items-center">
          <span className="text-xs font-bold text-cyan-500 uppercase tracking-widest">[ HISTÓRICO DE FLUXO OSC ]</span>
          <span className="px-2.5 py-0.5 text-[9px] font-bold bg-cyan-950/40 text-cyan-400 border border-cyan-800/30">
            {filteredLogs.length} ACESSOS CAPTURADOS
          </span>
        </div>

        {filteredLogs.length === 0 ? (
          <div className="p-12 text-center text-zinc-500">
            <Calendar className="w-12 h-12 mx-auto text-zinc-700 mb-3" />
            <p className="text-xs font-bold uppercase tracking-wider">Histórico de acessos em branco</p>
            <p className="text-[10px] text-zinc-600 mt-2 uppercase leading-relaxed">
              {searchTerm ? 'Ajuste os filtros de busca' : 'Aguardando presenças diante da lente de monitoramento.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-black text-[9px] font-bold text-zinc-500 uppercase tracking-widest border-b border-white/10">
                  <th className="px-6 py-3.5">[ ROSTO / FILTRO ]</th>
                  <th className="px-6 py-3.5">[ CLASSE ]</th>
                  <th className="px-6 py-3.5">[ CONTATO / REDE ]</th>
                  <th className="px-6 py-3.5 text-right">[ DATA ]</th>
                  <th className="px-6 py-3.5 text-right">[ HORA ]</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-[11px] text-zinc-300">
                {filteredLogs.map((log) => {
                  const { date, time } = formatDateTime(log.timestamp);
                  const isUnknown = log.personId === 'unknown';
                  
                  return (
                    <tr key={log.id} className="hover:bg-white/5 transition-all">
                      <td className="px-6 py-4 font-bold text-white uppercase">
                        {log.name}
                      </td>
                      <td className="px-6 py-4">
                        <span className={`inline-flex px-2 py-0.5 text-[9px] font-black uppercase ${
                          isUnknown 
                            ? 'bg-rose-950/20 text-rose-400 border border-rose-900/40' 
                            : 'bg-cyan-950/20 text-cyan-400 border border-cyan-800/40'
                        }`}>
                          {isUnknown ? 'DESCONHECIDO' : 'AUTENTICADO'}
                        </span>
                      </td>
                      <td className="px-6 py-4 font-mono text-zinc-500 uppercase">
                        {isUnknown ? 'N/A' : (log.phone || 'S/ NÚMERO')}
                      </td>
                      <td className="px-6 py-4 text-right font-medium text-zinc-400">
                        {date}
                      </td>
                      <td className="px-6 py-4 text-right font-mono text-zinc-500">
                        {time}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
