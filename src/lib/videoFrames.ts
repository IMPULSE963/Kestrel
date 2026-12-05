import { VideoTimelineFrame } from '../types';

export const TIMELINE_FPS = 24;

export function formatTimecode(seconds: number, fps = TIMELINE_FPS): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const frames = Math.floor((safe - Math.floor(safe)) * fps);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(frames).padStart(2, '0')}`;
}

export function secondsToFrames(seconds: number, fps = TIMELINE_FPS): number {
  return Math.max(0, Math.round(seconds * fps));
}

export function fileToTimelineFrame(file: File): Promise<VideoTimelineFrame> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Please select a PNG, JPEG, or WebP image file.'));
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      reject(new Error('Image exceeds 12 MB limit.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx === -1) {
        reject(new Error('Malformed image data URL.'));
        return;
      }
      resolve({
        dataUrl,
        base64: dataUrl.slice(commaIdx + 1),
        mimeType: file.type || 'image/png',
        label: file.name,
      });
    };
    reader.readAsDataURL(file);
  });
}

function loadVideoElement(videoSrc: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';

    const cleanup = () => {
      video.removeEventListener('loadeddata', onLoaded);
      video.removeEventListener('error', onError);
    };

    const onLoaded = () => {
      cleanup();
      resolve(video);
    };

    const onError = () => {
      cleanup();
      reject(new Error('Unable to decode video frames in browser.'));
    };

    video.addEventListener('loadeddata', onLoaded, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.src = videoSrc;
    video.load();
  });
}

function seekVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve) => {
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
    const clamped = Math.max(0, Math.min(Math.max(0, duration - 0.04), timeSec));

    if (Math.abs(video.currentTime - clamped) < 0.02) {
      resolve();
      return;
    }

    const timeout = window.setTimeout(() => {
      video.removeEventListener('seeked', onSeeked);
      resolve();
    }, 1500);

    const onSeeked = () => {
      window.clearTimeout(timeout);
      resolve();
    };

    video.addEventListener('seeked', onSeeked, { once: true });
    video.currentTime = clamped;
  });
}

export async function extractVideoFrameAt(
  videoSrc: string,
  targetTimeSec: number | 'start' | 'end',
  label: string,
  maxWidth = 960
): Promise<VideoTimelineFrame> {
  const video = await loadVideoElement(videoSrc);
  const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
  const seekTarget =
    targetTimeSec === 'start'
      ? 0.05
      : targetTimeSec === 'end'
      ? Math.max(0, duration - 0.08)
      : targetTimeSec;

  await seekVideo(video, seekTarget);

  const vw = video.videoWidth || 1280;
  const vh = video.videoHeight || 720;
  const scale = vw > maxWidth ? maxWidth / vw : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(vw * scale));
  canvas.height = Math.max(1, Math.round(vh * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable for frame extraction.');
  }
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

  const dataUrl = canvas.toDataURL('image/png');
  const commaIdx = dataUrl.indexOf(',');
  return {
    dataUrl,
    base64: commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : '',
    mimeType: 'image/png',
    label,
  };
}

export async function extractFilmstripFrames(
  videoSrc: string,
  frameCount = 5,
  thumbWidth = 180
): Promise<string[]> {
  try {
    const video = await loadVideoElement(videoSrc);
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
    const vw = video.videoWidth || 640;
    const vh = video.videoHeight || 360;
    const scale = thumbWidth / vw;

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vw * scale));
    canvas.height = Math.max(1, Math.round(vh * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return [];

    const frames: string[] = [];
    for (let i = 0; i < frameCount; i++) {
      const ratio = frameCount === 1 ? 0.5 : i / (frameCount - 1);
      const t = Math.max(0.04, Math.min(Math.max(0.04, duration - 0.06), ratio * duration));
      await seekVideo(video, t);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      frames.push(canvas.toDataURL('image/jpeg', 0.72));
    }
    return frames;
  } catch {
    return [];
  }
}
