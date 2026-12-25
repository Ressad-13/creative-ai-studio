/**
 * Chunk planning for resumable uploads (PUT <signed URL> with Content-Range).
 *
 * The backend expects `Content-Range: bytes <start>-<end>/<total>` with an
 * inclusive end, `<start>` equal to the bytes it already received, and never
 * a byte beyond size_bytes (backend/app/api/routes/media.py).
 */

export interface ChunkRange {
  /** First byte (inclusive). */
  start: number;
  /** End (exclusive), i.e. start + length. */
  end: number;
}

/** The next chunk to send after `received` bytes, or null when every byte was sent. */
export function nextChunk(received: number, size: number, chunkSize: number): ChunkRange | null {
  if (!Number.isInteger(size) || size <= 0) throw new RangeError("La taille du fichier doit être un entier positif.");
  if (!Number.isInteger(chunkSize) || chunkSize <= 0) throw new RangeError("La taille d'un morceau doit être un entier positif.");
  if (!Number.isInteger(received) || received < 0 || received > size) {
    throw new RangeError("La taille reçue est en dehors du fichier.");
  }
  if (received === size) return null;
  return { start: received, end: Math.min(received + chunkSize, size) };
}

/** Every chunk of a file from `received` on (used by tests and progress estimates). */
export function planChunks(size: number, chunkSize: number, received = 0): ChunkRange[] {
  const chunks: ChunkRange[] = [];
  for (let chunk = nextChunk(received, size, chunkSize); chunk; chunk = nextChunk(chunk.end, size, chunkSize)) {
    chunks.push(chunk);
  }
  return chunks;
}

/** `bytes <start>-<end inclusive>/<total>` for a chunk. */
export function contentRange({ start, end }: ChunkRange, total: number): string {
  if (!(end > start) || start < 0 || end > total) throw new RangeError("Plage de morceau invalide.");
  return `bytes ${start}-${end - 1}/${total}`;
}

/** Percentage (0-100, integer, floored so 100 means every byte). */
export function percent(done: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.floor((done / total) * 100)));
}
