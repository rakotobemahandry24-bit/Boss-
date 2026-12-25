import type { SSEEventPayload } from '../types';

// Session token is held strictly in JS memory (never written to localStorage/sessionStorage).
let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest<T = Record<string, unknown>>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const res = await fetch(`/api${path}`, {
    ...options,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status);
  }
  return data as T;
}

// Client-side image compression for fast mobile uploads
export async function compressImageToDataUrl(file: File, maxDimension = 1440, quality = 0.82): Promise<string> {
  if (file.type === 'image/gif') {
    return readFileAsDataUrl(file);
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          if (width > height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const outputMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        resolve(canvas.toDataURL(outputMime, quality));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

// Upload exact original file bytes (no image compression, no video size restrictions, supports audio clips)
export async function uploadMediaFile(
  file: File,
): Promise<{ url: string; mediaType: 'image' | 'video' | 'audio'; sizeBytes: number }> {
  const mime = (file.type || '').toLowerCase();
  const ext = (file.name || '').toLowerCase().split('.').pop() || '';
  const isImage = mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp', 'heic', 'heif'].includes(ext);
  const isVideo =
    mime.startsWith('video/') || ['mp4', 'webm', 'mov', 'mkv', 'avi', '3gp', 'm4v', 'ogv', 'mpg'].includes(ext);
  const isAudio = mime.startsWith('audio/') || ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'opus'].includes(ext);

  if (!isImage && !isVideo && !isAudio) {
    throw new Error('Format de fichier non pris en charge (photo, vidéo ou audio).');
  }

  const headers = new Headers();
  headers.set('Content-Type', mime || (isVideo ? 'video/mp4' : isAudio ? 'audio/webm' : 'image/jpeg'));
  headers.set('X-File-Name', encodeURIComponent(file.name || (isVideo ? 'video.mp4' : isAudio ? 'voice.webm' : 'photo.jpg')));
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const res = await fetch('/api/upload/raw', {
    method: 'POST',
    headers,
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data?.error || `Upload failed (${res.status})`, res.status);
  }
  return data as { url: string; mediaType: 'image' | 'video' | 'audio'; sizeBytes: number };
}

// Fetch-based SSE subscription using Authorization Bearer header (no query string tokens)
export function connectRealtimeEvents(
  onEvent: (event: SSEEventPayload) => void,
  onStatusChange?: (connected: boolean) => void,
): () => void {
  const controller = new AbortController();
  let stopped = false;

  async function run() {
    while (!stopped && memoryToken) {
      try {
        const res = await fetch('/api/events', {
          headers: { Authorization: `Bearer ${memoryToken}` },
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          onStatusChange?.(false);
          if (res.status === 401) break;
          await new Promise((r) => setTimeout(r, 3000));
          continue;
        }
        onStatusChange?.(true);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!stopped) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() || '';
          for (const block of blocks) {
            const line = block.split('\n').find((l) => l.startsWith('data:'));
            if (!line) continue;
            const jsonText = line.slice(5).trim();
            if (!jsonText) continue;
            try {
              onEvent(JSON.parse(jsonText) as SSEEventPayload);
            } catch {
              // ignore malformed event
            }
          }
        }
      } catch {
        if (stopped) break;
        onStatusChange?.(false);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }

  run();
  return () => {
    stopped = true;
    controller.abort();
  };
}

export function formatRelativeTime(isoDate: string): string {
  const date = new Date(isoDate);
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 60) return 'now';
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  const day = Math.floor(hr / 24);
  if (day < 7) return `${day}d`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatCount(n = 0): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function validateSafeMediaSrc(url?: string | null): string {
  if (!url) return '';
  if (url.startsWith('/api/media/') || url.startsWith('/src/assets/images/')) return url;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return url;
  } catch {
    return '';
  }
  return '';
}
