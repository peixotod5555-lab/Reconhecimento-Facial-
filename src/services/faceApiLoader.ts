/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as faceapi from '@vladmandic/face-api';

const MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model/';

let modelsLoaded = false;

export async function loadFaceApiModels(onProgress?: (msg: string) => void): Promise<boolean> {
  if (modelsLoaded) {
    if (onProgress) onProgress("Modelos já carregados.");
    return true;
  }

  try {
    if (onProgress) onProgress("Carregando Detector de Rostos (Tiny Face Detector)...");
    await faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL);
    
    if (onProgress) onProgress("Carregando Reconhecimento Facial (68 Landmark)...");
    await faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL);
    
    if (onProgress) onProgress("Carregando Reconhecimento de Identidade (Face Recognition)...");
    await faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL);
    
    modelsLoaded = true;
    if (onProgress) onProgress("Pronto!");
    return true;
  } catch (err) {
    console.error("Erro no download dos modelos do CDN:", err);
    if (onProgress) onProgress("Erro ao fazer download dos arquivos de rede do CDN.");
    throw err;
  }
}

export function isLoaded(): boolean {
  return modelsLoaded;
}
