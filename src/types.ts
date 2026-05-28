/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface Person {
  id: string;
  name: string;
  phone: string;
  photo: string; // Base64 data URL
  descriptor: number[]; // Face descriptor (embedding)
  createdAt: string;
}

export interface AccessLog {
  id: string;
  personId: string | 'unknown';
  name: string;
  phone: string;
  timestamp: string; // ISO String
}

export interface AppSettings {
  oscHost: string;
  oscPort: number;
  oscAddressPrefix: string;
  sheetWebhookUrl: string;
  googleSheetId: string;
}

export interface PresencePayload {
  detectedPeople: { id: string; name: string }[];
  unrecognizedCount: number;
}
