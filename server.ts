/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express from "express";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import { createServer as createViteServer } from "vite";
import OSC from 'osc-js';
import { WebSocketServer, WebSocket } from "ws";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '10mb' }));

// Database File Path
const DB_DIR = path.join(__dirname, 'data');
const DB_PATH = path.join(DB_DIR, 'db.json');

// Ensure data directory and database file exist
if (!fs.existsSync(DB_DIR)) {
  fs.mkdirSync(DB_DIR, { recursive: true });
}

interface DBStructure {
  people: any[];
  logs: any[];
  settings: {
    oscHost: string;
    oscPort: number;
    oscAddressPrefix: string;
    sheetWebhookUrl: string;
    googleSheetId: string;
  };
}

const defaultDB: DBStructure = {
  people: [],
  logs: [],
  settings: {
    oscHost: "127.0.0.1",
    oscPort: 9000,
    oscAddressPrefix: "/presence",
    sheetWebhookUrl: "",
    googleSheetId: ""
  }
};

function readDB(): DBStructure {
  try {
    if (!fs.existsSync(DB_PATH)) {
      fs.writeFileSync(DB_PATH, JSON.stringify(defaultDB, null, 2));
      return defaultDB;
    }
    const data = fs.readFileSync(DB_PATH, 'utf-8');
    return JSON.parse(data);
  } catch (err) {
    console.error("Failed to read database, resetting to default", err);
    return defaultDB;
  }
}

function writeDB(data: DBStructure) {
  try {
    fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), 'utf-8');
  } catch (err) {
    console.error("Failed to write to database", err);
  }
}

// OSC manager
let oscInstance: any = null;
let currentOscConfig = { host: '127.0.0.1', port: 9000 };
const wsClients = new Set<WebSocket>();

function initOSC(host: string, port: number) {
  try {
    if (oscInstance) {
      try {
        oscInstance.close();
      } catch (err) {
        // ignore
      }
    }

    oscInstance = new OSC({
      plugin: new OSC.DatagramPlugin({
        send: { port, host }
      } as any)
    });

    // Prevent uncaught error events on the osc plugin from crashing standard runtime
    oscInstance.on('error', (err: any) => {
      console.warn('[OSC SOCKET WARNING] Non-critical UDP socket issue detected (this is expected when running in hosted environments like Google Cloud Run):', err.message || err);
    });

    // Bind to a random outgoing port so we can securely transmit UDP packets
    oscInstance.open({ port: 0 });
    currentOscConfig = { host, port };
    console.log(`[OSC] Ready to send UDP packets to ${host}:${port}`);
    return true;
  } catch (error: any) {
    console.warn('[OSC] UDP Socket initialization skipped or failed (unsupported in host env, falling back to WebSocket-only tracking):', error.message || error);
    oscInstance = null;
    return false;
  }
}

function sendOscMessage(address: string, args: any[]) {
  // 1. Broadcast to any connected visualizer bridge clients over WebSocket
  const payload = JSON.stringify({ address, args });
  for (const client of wsClients) {
    if (client.readyState === WebSocket.OPEN) {
      try {
        client.send(payload);
      } catch (err) {
        console.error('[WS BROADCAST ERROR] Failed delivering signal to listener link:', err);
      }
    }
  }

  // 2. Deliver standard local UDP payload if oscInstance is provisioned
  if (!oscInstance) return;
  try {
    const cleanAddress = address.startsWith('/') ? address : `/${address}`;
    const message = new OSC.Message(cleanAddress, ...args);
    oscInstance.send(message);
    console.log(`[OSC TRANSMIT] ${currentOscConfig.host}:${currentOscConfig.port} -> ${cleanAddress} args:`, args);
  } catch (error) {
    console.error('[OSC] Error compiling or transmitting UDP message:', error);
  }
}

// Initialize OSC with default or saved settings
const initialDBStatus = readDB();
initOSC(initialDBStatus.settings.oscHost, initialDBStatus.settings.oscPort);

// Realtime Debounced Active Tracking Set
// Maps personId -> { name, phone, lastSeen: timestamp, isRegistered: boolean }
const activeTracking = new Map<string, { name: string; phone: string; lastSeen: number }>();
let lastOscPulse = 0;

// API Routes
app.get("/api/people", (req, res) => {
  const db = readDB();
  res.json(db.people);
});

app.post("/api/people", (req, res) => {
  const db = readDB();
  const newPerson = req.body;

  if (!newPerson.name || !newPerson.photo || !newPerson.descriptor) {
    res.status(400).json({ error: "Nome, foto e descriptor (embedding) são obrigatórios" });
    return;
  }

  // Create registration
  const person = {
    id: `p-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
    name: newPerson.name,
    phone: newPerson.phone || '',
    photo: newPerson.photo,
    descriptor: newPerson.descriptor,
    createdAt: new Date().toISOString()
  };

  db.people.push(person);
  writeDB(db);

  res.status(201).json(person);
});

app.delete("/api/people/:id", (req, res) => {
  const db = readDB();
  const initialLength = db.people.length;
  db.people = db.people.filter(p => p.id !== req.params.id);

  if (db.people.length === initialLength) {
    res.status(404).json({ error: "Pessoa não encontrada" });
    return;
  }

  writeDB(db);
  res.json({ success: true, message: "Pessoa removida com sucesso" });
});

app.get("/api/logs", (req, res) => {
  const db = readDB();
  res.json(db.logs);
});

app.post("/api/logs", (req, res) => {
  const db = readDB();
  const { personId, name, phone } = req.body;

  const newLog = {
    id: `log-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
    personId: personId || 'unknown',
    name: name || 'Pessoa Desconhecida',
    phone: phone || '',
    timestamp: new Date().toISOString()
  };

  db.logs.unshift(newLog); // prepend newest logs
  writeDB(db);

  res.status(201).json(newLog);
});

app.post("/api/logs/clear", (req, res) => {
  const db = readDB();
  db.logs = [];
  writeDB(db);
  res.json({ success: true, message: "Histórico limpo com sucesso" });
});

app.get("/api/settings", (req, res) => {
  const db = readDB();
  res.json(db.settings);
});

app.post("/api/settings", (req, res) => {
  const db = readDB();
  const newSettings = req.body;

  db.settings = {
    oscHost: newSettings.oscHost || "127.0.0.1",
    oscPort: Number(newSettings.oscPort) || 9000,
    oscAddressPrefix: newSettings.oscAddressPrefix || "/presence",
    sheetWebhookUrl: newSettings.sheetWebhookUrl || "",
    googleSheetId: newSettings.googleSheetId || ""
  };

  writeDB(db);

  // Re-initialize OSC connections with new endpoints
  initOSC(db.settings.oscHost, db.settings.oscPort);

  res.json(db.settings);
});

// Real-Time Camera Presence Heatbeat Stream
app.post("/api/presence", (req, res) => {
  const { detectedPeople, unrecognizedCount } = req.body;
  const db = readDB();
  const prefix = db.settings.oscAddressPrefix || "/presence";
  const now = Date.now();

  const activeInputIds = new Set<string>();

  // Process currently seen registered people
  if (detectedPeople && Array.isArray(detectedPeople)) {
    for (const person of detectedPeople) {
      const { id, name, phone } = person;
      activeInputIds.add(id);

      // Check if person was already active
      if (!activeTracking.has(id)) {
        // --- TRANZITION: Absent -> Present (NEW DETECTION EVENT) ---
        activeTracking.set(id, { name, phone, lastSeen: now });
        console.log(`[PRESENCE] Enter: ${name} (${id})`);

        // Send OSC trigger
        sendOscMessage(`${prefix}/enter`, [id, name, phone || '']);
      } else {
        // Update last seen heartbeat
        const tracker = activeTracking.get(id);
        if (tracker) {
          tracker.lastSeen = now;
        }
      }

      // Continuous heartbeat message (sent every cycle while someone is detected)
      sendOscMessage(`${prefix}/detected`, [name]);
    }
  }

  // Check for departures (anyone in tracking set that wasn't seen in this tick, allowing 3 seconds debounce)
  for (const [id, tracker] of activeTracking.entries()) {
    if (now - tracker.lastSeen > 3000) {
      // --- TRANZITION: Present -> Left ---
      console.log(`[PRESENCE] Leave: ${tracker.name} (${id})`);
      sendOscMessage(`${prefix}/leave`, [tracker.name]);
      activeTracking.delete(id);
    }
  }

  // Send aggregate count of total faces (registered active + unrecognized current)
  const activeRegisteredCount = activeTracking.size;
  const totalCount = activeRegisteredCount + (unrecognizedCount || 0);

  // Send recurrent total count message
  sendOscMessage(`${prefix}/count`, [totalCount, activeRegisteredCount, unrecognizedCount || 0]);

  // Respond with active tracker overview
  const currentActiveList = Array.from(activeTracking.entries()).map(([id, t]) => ({
    id,
    name: t.name,
    phone: t.phone,
    secondsActive: Math.round((Date.now() - t.lastSeen) / 1000)
  }));

  res.json({
    success: true,
    activeRegistered: currentActiveList,
    totalCount
  });
});

async function startServer() {
  // Vite integration
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server started. Web view available on http://localhost:${PORT}`);
  });

  // Attach WebSocketServer for the local network client proxy/bridge
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    try {
      const urlObj = new URL(request.url || '', `http://${request.headers.host || 'localhost'}`);
      if (urlObj.pathname === '/api/osc-bridge') {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
      } else {
        socket.destroy();
      }
    } catch (err) {
      console.error('[UPGRADE ERROR]', err);
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    wsClients.add(ws);
    console.log(`[WS BRIDGE] Local bridge link connected. Total connected nodes: ${wsClients.size}`);

    ws.send(JSON.stringify({ 
      timestamp: new Date().toISOString(), 
      type: 'status', 
      content: 'CONECTADO COM SUCESSO AO FLUXO DE EVENTOS OSC WEB.' 
    }));

    ws.on('close', () => {
      wsClients.delete(ws);
      console.log(`[WS BRIDGE] Local bridge link severed. Remaining active nodes: ${wsClients.size}`);
    });

    ws.on('error', (err) => {
      console.error('[WS BRIDGE] Link socket error:', err);
      wsClients.delete(ws);
    });
  });
}

startServer();
