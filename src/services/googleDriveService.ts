/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { initializeApp } from 'firebase/app';
import { 
  getAuth, 
  signInWithPopup, 
  GoogleAuthProvider, 
  onAuthStateChanged, 
  User,
  browserLocalPersistence,
  setPersistence
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

// Initialize Firebase App & Auth
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

// Request Google Workspace scopes
const provider = new GoogleAuthProvider();
provider.addScope('https://www.googleapis.com/auth/spreadsheets');
provider.addScope('https://www.googleapis.com/auth/drive.file');

// Cache the access token in memory
let cachedAccessToken: string | null = null;
let isSigningIn = false;

// Set persistence to Local
setPersistence(auth, browserLocalPersistence).catch(err => {
  console.warn('Persistence warning:', err);
});

export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        if (onAuthSuccess) onAuthSuccess(user, cachedAccessToken);
      } else {
        // If we don't have a cached token but have a user, we might need a re-auth/silent sign in,
        // or wait for the user to click sign in to refresh the token credentials.
        // We can safely request user login or check token validity.
        if (onAuthFailure) onAuthFailure();
      }
    } else {
      cachedAccessToken = null;
      if (onAuthFailure) onAuthFailure();
    }
  });
};

export const googleSignIn = async (): Promise<{ user: User; accessToken: string } | null> => {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Falha ao obter Token de Acesso da Google.');
    }

    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } catch (error: any) {
    console.error('Erro de Login Google:', error);
    throw error;
  } finally {
    isSigningIn = false;
  }
};

export const getAccessToken = async (): Promise<string | null> => {
  return cachedAccessToken;
};

export const setAccessToken = (token: string | null) => {
  cachedAccessToken = token;
};

export const logout = async () => {
  await auth.signOut();
  cachedAccessToken = null;
};

/**
 * Creates a new Google Spreadsheet in the user's Google Drive.
 */
export async function createSpreadsheet(accessToken: string, title: string): Promise<string> {
  const response = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      properties: {
        title: title
      },
      sheets: [
        {
          properties: {
            title: 'Logs de Acesso'
          }
        }
      ]
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Erro ao criar planilha: ${errText}`);
  }

  const data = await response.json();
  const spreadsheetId = data.spreadsheetId;

  // Initialize spreadsheet headers
  await appendLogsToSpreadsheet(accessToken, spreadsheetId, [
    {
      id: 'ID',
      personId: 'ID Pessoa',
      name: 'Nome',
      phone: 'Telefone/Contato',
      timestamp: 'Data e Hora (ISO)'
    }
  ], true);

  return spreadsheetId;
}

/**
 * Appends logs to an existing Google Spreadsheet.
 */
export async function appendLogsToSpreadsheet(
  accessToken: string, 
  spreadsheetId: string, 
  logs: any[],
  isInitializingHeaders = false
): Promise<void> {
  const range = 'Logs de Acesso!A:E';
  
  const values = logs.map(log => {
    let dateStr = '';
    let timeStr = '';
    
    if (isInitializingHeaders) {
      return [
        'ID DO LOG',
        'NOME DO ALVO',
        'CONTATO',
        'DATA',
        'HORA'
      ];
    }

    try {
      const d = new Date(log.timestamp);
      dateStr = d.toLocaleDateString('pt-BR');
      timeStr = d.toLocaleTimeString('pt-BR');
    } catch {
      dateStr = log.timestamp;
    }

    return [
      log.id,
      log.name,
      log.phone || 'S/ NÚMERO',
      dateStr,
      timeStr
    ];
  });

  const response = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED`,
    {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values
      })
    }
  );

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Erro ao adicionar registros à planilha: ${errText}`);
  }
}
