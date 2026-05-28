/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Calculates the Euclidean distance between two face descriptors.
 * In face-api.js, a distance of <= 0.6 indicates a match (lower is more similar,
 * 0.45-0.5 is a standard confident match).
 */
export function calculateDistance(desc1: number[], desc2: number[]): number {
  if (desc1.length !== desc2.length) return Infinity;
  let sum = 0;
  for (let i = 0; i < desc1.length; i++) {
    sum += Math.pow(desc1[i] - desc2[i], 2);
  }
  return Math.sqrt(sum);
}

/**
 * Finds the best match among registered people for a given query descriptor vector.
 * Returns the matched person and the distance score.
 */
export function findBestMatch(
  queryDescriptor: number[],
  registeredPeople: { id: string; name: string; phone: string; descriptor: number[] }[],
  threshold = 0.55
): { person: typeof registeredPeople[0] | null; distance: number } {
  let bestMatch: typeof registeredPeople[0] | null = null;
  let minDistance = Infinity;

  for (const person of registeredPeople) {
    if (!person.descriptor || person.descriptor.length === 0) continue;
    const dist = calculateDistance(queryDescriptor, person.descriptor);
    if (dist < minDistance) {
      minDistance = dist;
      bestMatch = person;
    }
  }

  if (minDistance <= threshold && bestMatch) {
    return { person: bestMatch, distance: minDistance };
  }

  return { person: null, distance: minDistance };
}

/**
 * Clean helper to convert a Float32Array to standard number array for serialization.
 */
export function toArray(floatArray: Float32Array | number[]): number[] {
  return Array.from(floatArray);
}
