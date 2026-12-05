import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Camera,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Film,
  ImagePlus,
  Layers,
  Link2,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  Wand2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { usePlatform } from '../../store/PlatformContext';
import {
  VideoTimelineClip,
  VideoTimelineFrame,
  VideoTimelineGenerationMode,
  VideoTimelineResolution,
  VideoTransitionType,
} from '../../types';
import {
  extractFilmstripFrames,
  extractVideoFrameAt,
  fileToTimelineFrame,
  formatTimecode,
  secondsToFrames,
  TIMELINE_FPS,
} from '../../lib/videoFrames';

const CAMERA_MOTIONS = [
  'Static',
  'Slow Dolly In',
  'Dolly Out',
  'Smooth Pan Left',
  'Smooth Pan Right',
  'Orbit Right',
  'Crane Pull-Back',
  'Handheld Tracking',
];

const GENERATION_MODES: Array<{
  id: VideoTimelineGenerationMode;
  label: string;
  maxSec: number;
  hint: string;
}> = [
  { id: 'text-to-video', label: 'Text', maxSec: 15, hint: 'Direct text-to-video synthesis (3–15s)' },
  { id: 'image-to-video', label: 'Start Frame', maxSec: 15, hint: 'Animate from Start Keyframe (3–15s)' },
  { id: 'interpolate', label: '2-Frame', maxSec: 10, hint: 'Interpolate Start → End Keyframe (3–10s)' },
  { id: 'extend', label: 'Extend', maxSec: 10, hint: 'Continue previous rendered clip (3–10s)' },
];

const TRANSITION_OPTIONS: Array<{
  id: VideoTransitionType;
  label: string;
  short: string;
  cue: string;
}> = [
  { id: 'cut', label: 'Hard Cut', short: 'CUT', cue: '' },
  { id: 'crossfade', label: 'Crossfade', short: 'X-FADE', cue: 'smooth steady tail suitable for a soft crossfade' },
  { id: 'dissolve', label: 'Film Dissolve', short: 'DISS', cue: 'gentle luminance settle at the final frames for a film dissolve' },
  { id: 'dip-to-black', label: 'Dip to Black', short: 'DIP', cue: 'gradual dim and quiet motion settle at the ending frames' },
  { id: 'wipe-left', label: 'Wipe Left', short: 'WIPE', cue: 'horizontal motion energy exiting left for a directional wipe' },
  { id: 'omni-morph', label: 'Omni Bridge', short: 'MORPH', cue: 'stable concluding frame ready for 2-frame Omni Flash morph interpolation' },
];

interface ClipTiming {
  clip: VideoTimelineClip;
  index: number;
  startSec: number;
  endSec: number;
}

export function VideoTimelineEditor() {
  const {
    timelineClips,
    setTimelineClips,
    recordTrace,
    pushToast,
    setManagedAgentActivity,
  } = usePlatform();

  // Global sequence settings
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16'>('16:9');
  const [resolution, setResolution] = useState<VideoTimelineResolution>('720p');
  const [pxPerSec, setPxPerSec] = useState<number>(48);

  // Selection & Inspector focus
  const [selectedClipId, setSelectedClipId] = useState<string>(
    () => timelineClips[0]?.id || ''
  );
  const [inspectorSection, setInspectorSection] = useState<'clip' | 'transition'>('clip');

  // Playback & Playhead state
  const [playheadSec, setPlayheadSec] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isLooping, setIsLooping] = useState<boolean>(true);
  const [isMuted, setIsMuted] = useState<boolean>(true);

  // Render queue & keyframe generation state
  const [renderingClipId, setRenderingClipId] = useState<string | null>(null);
  const [isBatchRendering, setIsBatchRendering] = useState<boolean>(false);
  const [renderElapsedSec, setRenderElapsedSec] = useState<number>(0);
  const [generatingKeyframeSlot, setGeneratingKeyframeSlot] = useState<'start' | 'end' | null>(
    null
  );
  const [bridgingAfterClipId, setBridgingAfterClipId] = useState<string | null>(null);

  // Drag resize state for timeline duration handles
  const [resizingState, setResizingState] = useState<{
    clipId: string;
    startX: number;
    initialDuration: number;
    maxDuration: number;
  } | null>(null);

  const batchCancelRef = useRef<boolean>(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const rulerRef = useRef<HTMLDivElement | null>(null);
  const startFileInputRef = useRef<HTMLInputElement | null>(null);
  const endFileInputRef = useRef<HTMLInputElement | null>(null);
  const scrubbingRef = useRef<boolean>(false);

  // Keep selectedClipId valid if clips change
  useEffect(() => {
    if (timelineClips.length === 0) return;
    if (!timelineClips.some((c) => c.id === selectedClipId)) {
      setSelectedClipId(timelineClips[0].id);
    }
  }, [timelineClips, selectedClipId]);

  // Compute cumulative clip timings along master timeline
  const clipTimings = useMemo<ClipTiming[]>(() => {
    let cursor = 0;
    return timelineClips.map((clip, index) => {
      const startSec = cursor;
      const endSec = cursor + clip.durationSec;
      cursor = endSec;
      return { clip, index, startSec, endSec };
    });
  }, [timelineClips]);

  const totalDurationSec = useMemo(
    () => (clipTimings.length > 0 ? clipTimings[clipTimings.length - 1].endSec : 0),
    [clipTimings]
  );

  const selectedTiming = useMemo(
    () => clipTimings.find((t) => t.clip.id === selectedClipId) || clipTimings[0] || null,
    [clipTimings, selectedClipId]
  );
  const selectedClip = selectedTiming?.clip || null;
  const selectedIndex = selectedTiming?.index ?? -1;
  const previousClip = selectedIndex > 0 ? timelineClips[selectedIndex - 1] : null;
  const nextClip =
    selectedIndex >= 0 && selectedIndex < timelineClips.length - 1
      ? timelineClips[selectedIndex + 1]
      : null;

  // Clip currently under the playhead
  const playheadTiming = useMemo<ClipTiming | null>(() => {
    if (clipTimings.length === 0) return null;
    const found = clipTimings.find(
      (t) => playheadSec >= t.startSec && playheadSec < t.endSec
    );
    return found || clipTimings[clipTimings.length - 1];
  }, [clipTimings, playheadSec]);

  const localClipTimeSec = playheadTiming
    ? Math.max(0, playheadSec - playheadTiming.startSec)
    : 0;

  // Compute active transition effect at current playhead position
  const activeTransitionEffect = useMemo(() => {
    if (!playheadTiming) return null;
    const { clip, index, endSec } = playheadTiming;
    const hasNext = index < clipTimings.length - 1;
    if (!hasNext || clip.transitionOut === 'cut' || clip.transitionDurationSec <= 0) {
      return null;
    }
    const timeRemaining = endSec - playheadSec;
    if (timeRemaining <= clip.transitionDurationSec && timeRemaining >= 0) {
      const progress = Math.max(
        0,
        Math.min(1, 1 - timeRemaining / clip.transitionDurationSec)
      );
      return {
        type: clip.transitionOut,
        progress,
        nextClip: clipTimings[index + 1].clip,
      };
    }
    return null;
  }, [playheadTiming, clipTimings, playheadSec]);

  // Clamp playhead if total duration shrinks
  useEffect(() => {
    if (playheadSec > totalDurationSec) {
      setPlayheadSec(Math.max(0, totalDurationSec));
    }
  }, [totalDurationSec, playheadSec]);

  // Live render timer
  useEffect(() => {
    if (!renderingClipId && !bridgingAfterClipId) {
      setRenderElapsedSec(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setRenderElapsedSec((Date.now() - started) / 1000);
    }, 100);
    return () => window.clearInterval(timer);
  }, [renderingClipId, bridgingAfterClipId]);

  // Master playhead playback loop (requestAnimationFrame)
  useEffect(() => {
    if (!isPlaying || totalDurationSec <= 0) return;
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const deltaSec = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      setPlayheadSec((prev) => {
        const next = prev + deltaSec;
        if (next >= totalDurationSec) {
          if (isLooping) {
            return 0;
          }
          setIsPlaying(false);
          return totalDurationSec;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, isLooping, totalDurationSec]);

  // Sync HTML5 video element to playhead position & playing state
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playheadTiming?.clip.videoDataUrl) return;

    const vidDur =
      Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : playheadTiming.clip.durationSec;
    const clampedLocal = Math.max(0, Math.min(Math.max(0, vidDur - 0.03), localClipTimeSec));

    if (isPlaying) {
      if (Math.abs(video.currentTime - clampedLocal) > 0.35) {
        video.currentTime = clampedLocal;
      }
      if (video.paused) {
        video.play().catch(() => {});
      }
    } else {
      if (!video.paused) {
        video.pause();
      }
      if (Math.abs(video.currentTime - clampedLocal) > 0.02) {
        video.currentTime = clampedLocal;
      }
    }
  }, [isPlaying, localClipTimeSec, playheadTiming?.clip.id, playheadTiming?.clip.videoDataUrl, playheadTiming?.clip.durationSec]);

  // Drag-to-resize clip duration on timeline
  useEffect(() => {
    if (!resizingState) return;
    const handleMouseMove = (e: MouseEvent) => {
      const deltaPx = e.clientX - resizingState.startX;
      const deltaSec = Math.round(deltaPx / pxPerSec);
      const nextDur = Math.max(
        3,
        Math.min(resizingState.maxDuration, resizingState.initialDuration + deltaSec)
      );
      setTimelineClips((prev) =>
        prev.map((c) =>
          c.id === resizingState.clipId
            ? { ...c, durationSec: nextDur, updatedAt: new Date().toISOString() }
            : c
        )
      );
    };
    const handleMouseUp = () => {
      setResizingState(null);
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [resizingState, pxPerSec, setTimelineClips]);

  const updateClip = useCallback(
    (clipId: string, patch: Partial<VideoTimelineClip>) => {
      setTimelineClips((prev) =>
        prev.map((c) =>
          c.id === clipId ? { ...c, ...patch, updatedAt: new Date().toISOString() } : c
        )
      );
    },
    [setTimelineClips]
  );

  const handleModeChange = (clip: VideoTimelineClip, mode: VideoTimelineGenerationMode) => {
    const maxSec = mode === 'interpolate' || mode === 'extend' ? 10 : 15;
    updateClip(clip.id, {
      mode,
      durationSec: Math.min(clip.durationSec, maxSec),
      error: undefined,
    });
  };

  const handleAddClip = (mode: VideoTimelineGenerationMode = 'text-to-video') => {
    const nextNum = timelineClips.length + 1;
    const newClip: VideoTimelineClip = {
      id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      title: `Shot ${String(nextNum).padStart(2, '0')} · ${
        mode === 'extend' ? 'Extension' : mode === 'interpolate' ? 'Keyframe Morph' : 'Scene'
      }`,
      prompt:
        mode === 'extend'
          ? 'Continue the preceding scene seamlessly with steady cinematic pacing and natural motion.'
          : 'Crisp cinematic shot with natural lighting, realistic textures, and steady camera composition.',
      cameraMotion: mode === 'extend' ? 'Slow Dolly In' : 'Smooth Pan Right',
      mode,
      durationSec: mode === 'extend' || mode === 'interpolate' ? 5 : 6,
      transitionOut: 'crossfade',
      transitionDurationSec: 0.5,
      filmstripFrames: [],
      status: 'draft',
      updatedAt: new Date().toISOString(),
    };
    setTimelineClips((prev) => [...prev, newClip]);
    setSelectedClipId(newClip.id);
    setInspectorSection('clip');
  };

  const handleDuplicateClip = (clip: VideoTimelineClip) => {
    const copy: VideoTimelineClip = {
      ...clip,
      id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      title: `${clip.title} (Copy)`,
      updatedAt: new Date().toISOString(),
    };
    setTimelineClips((prev) => {
      const idx = prev.findIndex((c) => c.id === clip.id);
      const next = [...prev];
      next.splice(idx + 1, 0, copy);
      return next;
    });
    setSelectedClipId(copy.id);
  };

  const handleDeleteClip = (clipId: string) => {
    if (timelineClips.length <= 1) {
      pushToast('Timeline requires at least one clip', 'info');
      return;
    }
    const idx = timelineClips.findIndex((c) => c.id === clipId);
    const remaining = timelineClips.filter((c) => c.id !== clipId);
    setTimelineClips(remaining);
    if (selectedClipId === clipId) {
      const nextSelection = remaining[Math.max(0, idx - 1)] || remaining[0];
      if (nextSelection) setSelectedClipId(nextSelection.id);
    }
  };

  const handleMoveClip = (clipId: string, delta: -1 | 1) => {
    setTimelineClips((prev) => {
      const idx = prev.findIndex((c) => c.id === clipId);
      const target = idx + delta;
      if (idx === -1 || target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const handleUploadKeyframe = async (slot: 'start' | 'end', file: File) => {
    if (!selectedClip) return;
    try {
      const frame = await fileToTimelineFrame(file);
      updateClip(
        selectedClip.id,
        slot === 'start' ? { startFrame: frame } : { endFrame: frame }
      );
      pushToast(`Attached ${slot === 'start' ? 'Start' : 'End'} keyframe (${file.name})`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to load keyframe image.', 'error');
    }
  };

  const handleGenerateKeyframe = async (slot: 'start' | 'end') => {
    if (!selectedClip || generatingKeyframeSlot || renderingClipId) return;
    const basePrompt = selectedClip.prompt.trim();
    if (!basePrompt) {
      pushToast('Enter a scene prompt first so the keyframe can be generated', 'info');
      return;
    }
    const slotPrompt =
      slot === 'start'
        ? `Opening first frame of scene: ${basePrompt}`
        : `Concluding final frame of scene after ${selectedClip.cameraMotion}: ${basePrompt}`;

    setGeneratingKeyframeSlot(slot);
    setManagedAgentActivity('active', `Generating ${slot} keyframe via Gemini Image`);
    try {
      const res = await fetch('/api/video/keyframe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: slotPrompt,
          aspectRatio,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Keyframe generation failed.');
      }
      const frame: VideoTimelineFrame = {
        dataUrl: data.dataUrl,
        base64: data.base64,
        mimeType: data.mimeType || 'image/png',
        label: `AI ${slot === 'start' ? 'Start' : 'End'} Frame`,
      };
      updateClip(
        selectedClip.id,
        slot === 'start' ? { startFrame: frame } : { endFrame: frame }
      );
      recordTrace({
        pillar: 'studio',
        action: `Timeline Keyframe (${slot})`,
        model: 'gemini-omni-1.2-flash',
        latencyMs: data.latencyMs || 0,
        totalTokens: data.totalTokens,
        status: 'ok',
        requestSummary: slotPrompt.slice(0, 140),
        responseSummary: `Generated ${aspectRatio} ${slot} keyframe`,
      });
      pushToast(`Generated ${slot} keyframe`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Keyframe generation failed.', 'error');
    } finally {
      setGeneratingKeyframeSlot(null);
      setManagedAgentActivity('idle');
    }
  };

  const handleCapturePrevTailFrame = async () => {
    if (!selectedClip || !previousClip?.videoDataUrl) {
      pushToast('Render the preceding clip first to capture its tail frame', 'info');
      return;
    }
    try {
      const frame = await extractVideoFrameAt(
        previousClip.videoDataUrl,
        'end',
        `Tail of ${previousClip.title}`
      );
      updateClip(selectedClip.id, { startFrame: frame });
      pushToast(`Captured final frame from ${previousClip.title}`, 'success');
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Could not extract frame from preceding clip.',
        'error'
      );
    }
  };

  const handleCaptureCurrentMonitorFrame = async (target: 'next-start' | 'current-end') => {
    if (!playheadTiming?.clip.videoDataUrl) {
      pushToast('Move the playhead onto a rendered clip to capture a frame', 'info');
      return;
    }
    try {
      const frame = await extractVideoFrameAt(
        playheadTiming.clip.videoDataUrl,
        localClipTimeSec,
        `${playheadTiming.clip.title} @ ${formatTimecode(localClipTimeSec)}`
      );
      if (target === 'current-end') {
        updateClip(playheadTiming.clip.id, { endFrame: frame });
        pushToast(`Saved frame at ${formatTimecode(localClipTimeSec)} as End Keyframe`, 'success');
      } else {
        const nextTiming = clipTimings[playheadTiming.index + 1];
        if (!nextTiming) {
          pushToast('No following clip exists on the timeline', 'info');
          return;
        }
        updateClip(nextTiming.clip.id, { startFrame: frame });
        setSelectedClipId(nextTiming.clip.id);
        pushToast(`Injected frame into ${nextTiming.clip.title} Start Keyframe`, 'success');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Frame capture failed.', 'error');
    }
  };

  // Core Omni Flash clip renderer (used by single render and batch queue)
  const renderClipWithOmni = useCallback(
    async (
      clip: VideoTimelineClip,
      overridePrevInteractionId?: string
    ): Promise<{ interactionId?: string; videoDataUrl?: string } | null> => {
      const clipIdx = timelineClips.findIndex((c) => c.id === clip.id);
      const prevClipForExtend = clipIdx > 0 ? timelineClips[clipIdx - 1] : null;
      const effectivePrevId =
        overridePrevInteractionId ||
        clip.parentInteractionId ||
        prevClipForExtend?.interactionId;

      if (clip.mode === 'image-to-video' && !clip.startFrame) {
        updateClip(clip.id, {
          status: 'error',
          error: 'Attach or generate a Start Keyframe before rendering in Start Frame mode.',
        });
        return null;
      }
      if (clip.mode === 'interpolate' && (!clip.startFrame || !clip.endFrame)) {
        updateClip(clip.id, {
          status: 'error',
          error: '2-Frame Interpolation requires both Start and End Keyframes.',
        });
        return null;
      }
      if (clip.mode === 'extend' && !effectivePrevId) {
        updateClip(clip.id, {
          status: 'error',
          error:
            'Extend mode chains from the preceding clip. Render the previous clip first or switch to Text / Start Frame mode.',
        });
        return null;
      }

      setRenderingClipId(clip.id);
      setManagedAgentActivity(
        'active',
        `Rendering ${clip.title} via gemini-omni-1.2-flash (${clip.durationSec}s)`
      );
      updateClip(clip.id, { status: 'generating', error: undefined });

      const transitionMeta = TRANSITION_OPTIONS.find((t) => t.id === clip.transitionOut);
      const startedAt = Date.now();

      try {
        const res = await fetch('/api/video/timeline/render', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: clip.mode,
            prompt: clip.prompt,
            cameraMotion: clip.cameraMotion,
            transitionCue: transitionMeta?.cue || '',
            aspectRatio,
            durationSec: clip.durationSec,
            resolution,
            startFrameBase64: clip.startFrame?.base64,
            startFrameMime: clip.startFrame?.mimeType,
            endFrameBase64: clip.endFrame?.base64,
            endFrameMime: clip.endFrame?.mimeType,
            previousInteractionId: clip.mode === 'extend' ? effectivePrevId : undefined,
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Omni Flash timeline render failed.');
        }

        // Extract frame-by-frame filmstrip thumbnails from rendered video
        const filmstrip = data.videoDataUrl
          ? await extractFilmstripFrames(data.videoDataUrl, 5, 160)
          : [];

        updateClip(clip.id, {
          status: 'ready',
          videoDataUrl: data.videoDataUrl,
          interactionId: data.interactionId,
          parentInteractionId: clip.mode === 'extend' ? effectivePrevId : undefined,
          durationSec: data.durationSec || clip.durationSec,
          latencyMs: data.latencyMs,
          totalTokens: data.totalTokens,
          filmstripFrames: filmstrip,
          error: undefined,
        });

        recordTrace({
          pillar: 'studio',
          action: `Timeline Render (${clip.mode}, ${data.duration || `${clip.durationSec}s`})`,
          model: 'gemini-omni-1.2-flash',
          interactionId: data.interactionId,
          latencyMs: data.latencyMs || Date.now() - startedAt,
          totalTokens: data.totalTokens,
          status: 'ok',
          requestSummary: `${clip.title}: ${clip.prompt.slice(0, 120)}`,
          responseSummary: `Rendered ${aspectRatio} ${resolution} ${data.duration || `${clip.durationSec}s`} clip`,
        });

        return { interactionId: data.interactionId, videoDataUrl: data.videoDataUrl };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Omni Flash render failed.';
        updateClip(clip.id, {
          status: 'error',
          error: msg,
          latencyMs: Date.now() - startedAt,
        });
        recordTrace({
          pillar: 'studio',
          action: `Timeline Render (${clip.mode})`,
          model: 'gemini-omni-1.2-flash',
          latencyMs: Date.now() - startedAt,
          status: 'error',
          requestSummary: `${clip.title}: ${clip.prompt.slice(0, 120)}`,
          responseSummary: '',
          error: msg,
        });
        return null;
      } finally {
        setRenderingClipId(null);
        setManagedAgentActivity('idle');
      }
    },
    [
      timelineClips,
      aspectRatio,
      resolution,
      updateClip,
      recordTrace,
      setManagedAgentActivity,
    ]
  );

  const handleRenderSelectedClip = async () => {
    if (!selectedClip || renderingClipId || isBatchRendering) return;
    const result = await renderClipWithOmni(selectedClip);
    if (result) {
      pushToast(`Rendered ${selectedClip.title}`, 'success');
      if (selectedTiming) {
        setPlayheadSec(selectedTiming.startSec);
      }
    }
  };

  const handleRenderAllUnrendered = async () => {
    if (renderingClipId || isBatchRendering) return;
    const pending = timelineClips.filter((c) => c.status !== 'ready');
    if (pending.length === 0) {
      pushToast('All timeline clips are already rendered', 'info');
      return;
    }

    batchCancelRef.current = false;
    setIsBatchRendering(true);

    let lastInteractionId: string | undefined;
    let renderedOk = 0;

    for (const clip of timelineClips) {
      if (batchCancelRef.current) break;
      if (clip.status === 'ready') {
        lastInteractionId = clip.interactionId || lastInteractionId;
        continue;
      }
      setSelectedClipId(clip.id);
      const res = await renderClipWithOmni(clip, lastInteractionId);
      if (res?.interactionId) {
        lastInteractionId = res.interactionId;
        renderedOk += 1;
      } else {
        // Stop sequence if a clip fails so user can inspect the real error
        break;
      }
    }

    setIsBatchRendering(false);
    if (renderedOk > 0) {
      pushToast(`Rendered ${renderedOk} timeline clip${renderedOk === 1 ? '' : 's'}`, 'success');
    }
  };

  // Synthesize an Omni Flash 2-frame transition bridge clip between Clip i and Clip i+1
  const handleSynthesizeOmniBridge = async () => {
    if (!selectedClip || !nextClip || renderingClipId || bridgingAfterClipId) return;

    let startFrame: VideoTimelineFrame | undefined = selectedClip.endFrame || selectedClip.startFrame;
    let endFrame: VideoTimelineFrame | undefined = nextClip.startFrame;

    try {
      if (selectedClip.videoDataUrl) {
        startFrame = await extractVideoFrameAt(
          selectedClip.videoDataUrl,
          'end',
          `Tail of ${selectedClip.title}`
        );
      }
      if (nextClip.videoDataUrl) {
        endFrame = await extractVideoFrameAt(
          nextClip.videoDataUrl,
          'start',
          `Head of ${nextClip.title}`
        );
      }
    } catch {
      // Fallback to attached keyframes if video decoding unavailable
    }

    if (!startFrame || !endFrame) {
      pushToast(
        'Render both adjacent clips (or attach keyframes to both) to synthesize an Omni Morph Bridge',
        'info'
      );
      return;
    }

    const bridgeId = `clip-bridge-${Date.now()}`;
    const bridgeDuration = Math.max(3, Math.min(5, Math.round(selectedClip.transitionDurationSec * 3) || 3));
    const bridgeClip: VideoTimelineClip = {
      id: bridgeId,
      title: `Bridge · ${selectedClip.title.split('·')[0].trim()} → ${nextClip.title.split('·')[0].trim()}`,
      prompt: `Seamless frame-by-frame morph transition bridging from "${selectedClip.title}" into "${nextClip.title}" with fluid lighting and camera continuity.`,
      cameraMotion: 'Slow Dolly In',
      mode: 'interpolate',
      durationSec: bridgeDuration,
      transitionOut: 'cut',
      transitionDurationSec: 0,
      startFrame,
      endFrame,
      filmstripFrames: [],
      status: 'generating',
      updatedAt: new Date().toISOString(),
    };

    setBridgingAfterClipId(selectedClip.id);
    setManagedAgentActivity('active', 'Synthesizing Omni Flash 2-frame morph bridge');

    setTimelineClips((prev) => {
      const idx = prev.findIndex((c) => c.id === selectedClip.id);
      const next = [...prev];
      next[idx] = { ...next[idx], transitionOut: 'cut', transitionDurationSec: 0 };
      next.splice(idx + 1, 0, bridgeClip);
      return next;
    });
    setSelectedClipId(bridgeId);
    setInspectorSection('clip');

    const startedAt = Date.now();
    try {
      const res = await fetch('/api/video/timeline/render', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'interpolate',
          prompt: bridgeClip.prompt,
          cameraMotion: bridgeClip.cameraMotion,
          aspectRatio,
          durationSec: bridgeDuration,
          resolution,
          startFrameBase64: startFrame.base64,
          startFrameMime: startFrame.mimeType,
          endFrameBase64: endFrame.base64,
          endFrameMime: endFrame.mimeType,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Bridge synthesis failed.');

      const filmstrip = data.videoDataUrl
        ? await extractFilmstripFrames(data.videoDataUrl, 4, 150)
        : [];

      updateClip(bridgeId, {
        status: 'ready',
        videoDataUrl: data.videoDataUrl,
        interactionId: data.interactionId,
        latencyMs: data.latencyMs,
        totalTokens: data.totalTokens,
        filmstripFrames: filmstrip,
      });

      recordTrace({
        pillar: 'studio',
        action: `Omni Morph Bridge (${bridgeDuration}s)`,
        model: 'gemini-omni-1.2-flash',
        interactionId: data.interactionId,
        latencyMs: data.latencyMs || Date.now() - startedAt,
        totalTokens: data.totalTokens,
        status: 'ok',
        requestSummary: bridgeClip.title,
        responseSummary: `Interpolated ${bridgeDuration}s morph bridge`,
      });
      pushToast('Omni Flash morph bridge synthesized', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Omni bridge failed.';
      updateClip(bridgeId, {
        status: 'error',
        error: msg,
        latencyMs: Date.now() - startedAt,
      });
      pushToast(msg, 'error');
    } finally {
      setBridgingAfterClipId(null);
      setManagedAgentActivity('idle');
    }
  };

  // Timeline scrubbing on ruler
  const scrubFromClientX = useCallback(
    (clientX: number) => {
      if (!rulerRef.current || totalDurationSec <= 0) return;
      const rect = rulerRef.current.getBoundingClientRect();
      const x = Math.max(0, clientX - rect.left);
      const t = Math.max(0, Math.min(totalDurationSec, x / pxPerSec));
      setPlayheadSec(t);
    },
    [pxPerSec, totalDurationSec]
  );

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!scrubbingRef.current) return;
      scrubFromClientX(e.clientX);
    };
    const onUp = () => {
      scrubbingRef.current = false;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [scrubFromClientX]);

  // Transport helpers
  const stepFrames = (deltaFrames: number) => {
    setIsPlaying(false);
    const frameDuration = 1 / TIMELINE_FPS;
    setPlayheadSec((prev) =>
      Math.max(0, Math.min(totalDurationSec, prev + deltaFrames * frameDuration))
    );
  };

  const jumpCut = (direction: -1 | 1) => {
    setIsPlaying(false);
    const cutPoints = [0, ...clipTimings.map((t) => t.endSec)];
    if (direction === -1) {
      const prevCut = [...cutPoints].reverse().find((c) => c < playheadSec - 0.05) ?? 0;
      setPlayheadSec(prevCut);
    } else {
      const nextCut = cutPoints.find((c) => c > playheadSec + 0.05) ?? totalDurationSec;
      setPlayheadSec(nextCut);
    }
  };

  const handleExportEdl = () => {
    const manifest = {
      project: 'Kestrel Studio Video Timeline',
      model: 'gemini-omni-1.2-flash',
      exportedAt: new Date().toISOString(),
      aspectRatio,
      resolution,
      fps: TIMELINE_FPS,
      totalDurationSec,
      totalFrames: secondsToFrames(totalDurationSec),
      clips: clipTimings.map((t) => ({
        index: t.index + 1,
        id: t.clip.id,
        title: t.clip.title,
        mode: t.clip.mode,
        startSec: t.startSec,
        endSec: t.endSec,
        durationSec: t.clip.durationSec,
        prompt: t.clip.prompt,
        cameraMotion: t.clip.cameraMotion,
        transitionOut: t.clip.transitionOut,
        transitionDurationSec: t.clip.transitionDurationSec,
        interactionId: t.clip.interactionId || null,
        status: t.clip.status,
      })),
    };
    const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kestrel-timeline-edl-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast('Exported timeline EDL manifest', 'success');
  };

  const handleDownloadActiveClip = () => {
    const target = playheadTiming?.clip.videoDataUrl ? playheadTiming.clip : selectedClip;
    if (!target?.videoDataUrl) return;
    const a = document.createElement('a');
    a.href = target.videoDataUrl;
    a.download = `${target.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.mp4`;
    a.click();
  };

  const readyCount = timelineClips.filter((c) => c.status === 'ready').length;
  const timelineCanvasWidth = Math.max(640, Math.ceil(totalDurationSec * pxPerSec) + 96);
  const rulerTicks = useMemo(() => {
    const total = Math.max(12, Math.ceil(totalDurationSec) + 2);
    const ticks: number[] = [];
    for (let s = 0; s <= total; s++) {
      ticks.push(s);
    }
    return ticks;
  }, [totalDurationSec]);

  const currentModeSpec =
    GENERATION_MODES.find((m) => m.id === selectedClip?.mode) || GENERATION_MODES[0];

  // Dynamic transition style for the Program Monitor video container
  const monitorTransitionStyle = useMemo<React.CSSProperties>(() => {
    if (!activeTransitionEffect) return {};
    const { type, progress } = activeTransitionEffect;
    if (type === 'crossfade' || type === 'dissolve') {
      return { opacity: Math.max(0.15, 1 - progress * 0.85) };
    }
    if (type === 'wipe-left') {
      return { clipPath: `inset(0 ${Math.round(progress * 100)}% 0 0)` };
    }
    return {};
  }, [activeTransitionEffect]);

  return (
    <div className="h-full flex flex-col bg-[#0B0D11] overflow-hidden select-none">
      {/* TOP SEQUENCE TOOLBAR */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-4 py-2 border-b border-[#242A35] bg-[#12151B]">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="text-[#94A3B8]">Format</span>
            <div className="inline-flex rounded border border-[#242A35] bg-[#0B0D11] p-0.5">
              {(['16:9', '9:16'] as const).map((ar) => (
                <button
                  key={ar}
                  type="button"
                  onClick={() => setAspectRatio(ar)}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono transition-colors whitespace-nowrap cursor-pointer ${
                    aspectRatio === ar
                      ? 'bg-[#181C24] text-[#F1F5F9]'
                      : 'text-[#64748B] hover:text-[#CBD5E1]'
                  }`}
                >
                  {ar}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <label htmlFor="timeline-res" className="text-[#94A3B8]">
              Resolution
            </label>
            <select
              id="timeline-res"
              value={resolution}
              onChange={(e) => setResolution(e.target.value as VideoTimelineResolution)}
              className="bg-[#0B0D11] border border-[#242A35] rounded px-2 py-1 text-[11px] font-mono text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
            >
              <option value="360p">360p Fast</option>
              <option value="720p">720p HD</option>
              <option value="1080p">1080p FHD</option>
              <option value="4k">4K UHD</option>
            </select>
          </div>

          <span className="hidden md:inline text-[#242A35]">|</span>

          <div className="flex items-center gap-2 text-[11px] font-mono text-[#94A3B8] tabular-nums">
            <span>{TIMELINE_FPS} fps</span>
            <span aria-hidden="true">·</span>
            <span>
              {formatTimecode(totalDurationSec)} ({secondsToFrames(totalDurationSec)}f)
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {readyCount}/{timelineClips.length} rendered
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleAddClip('text-to-video')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs text-[#E2E8F0] transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Clip</span>
          </button>

          <button
            type="button"
            onClick={handleExportEdl}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs text-[#E2E8F0] transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export EDL</span>
          </button>

          {isBatchRendering ? (
            <button
              type="button"
              onClick={() => {
                batchCancelRef.current = true;
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-red-800/70 bg-red-950/40 hover:bg-red-950/60 text-xs font-medium text-red-200 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>Stop Queue</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleRenderAllUnrendered}
              disabled={Boolean(renderingClipId) || readyCount === timelineClips.length}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 disabled:cursor-not-allowed text-xs font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              <Film className="w-3.5 h-3.5" />
              <span>
                {readyCount === timelineClips.length
                  ? 'All Rendered'
                  : `Render All (${timelineClips.length - readyCount})`}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* UPPER WORKSPACE: PROGRAM MONITOR (LEFT) + INSPECTOR (RIGHT) */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_390px] overflow-hidden">
        {/* PROGRAM MONITOR COLUMN */}
        <div className="flex flex-col min-w-0 min-h-0 bg-[#0B0D11]">
          {/* Monitor Viewport */}
          <div className="flex-1 min-h-0 relative flex items-center justify-center p-4 overflow-hidden bg-[#080A0E]">
            {playheadTiming && (
              <div
                className={`relative flex items-center justify-center rounded border border-[#242A35] bg-[#12151B] overflow-hidden ${
                  aspectRatio === '9:16'
                    ? 'h-full max-h-[380px] aspect-[9/16]'
                    : 'w-full max-w-2xl max-h-full aspect-video'
                }`}
              >
                {/* Next clip underlay during crossfade / dissolve / wipe transitions */}
                {activeTransitionEffect &&
                  activeTransitionEffect.type !== 'dip-to-black' &&
                  (activeTransitionEffect.nextClip.startFrame?.dataUrl ||
                    activeTransitionEffect.nextClip.filmstripFrames[0]) && (
                    <img
                      src={
                        activeTransitionEffect.nextClip.startFrame?.dataUrl ||
                        activeTransitionEffect.nextClip.filmstripFrames[0]
                      }
                      alt={activeTransitionEffect.nextClip.title}
                      className="absolute inset-0 w-full h-full object-cover"
                    />
                  )}

                {/* Active clip content */}
                {playheadTiming.clip.status === 'generating' ? (
                  <div className="relative z-10 text-center p-6 space-y-2.5 max-w-sm">
                    <Loader2 className="w-7 h-7 mx-auto animate-spin text-[#3B82F6]" />
                    <p className="text-xs font-medium text-[#F1F5F9]">
                      Rendering {playheadTiming.clip.title}
                    </p>
                    <p className="text-[11px] font-mono text-[#94A3B8] tabular-nums">
                      gemini-omni-1.2-flash · {playheadTiming.clip.mode} ·{' '}
                      {playheadTiming.clip.durationSec}s · {renderElapsedSec.toFixed(1)}s
                    </p>
                  </div>
                ) : playheadTiming.clip.status === 'ready' && playheadTiming.clip.videoDataUrl ? (
                  <video
                    ref={videoRef}
                    key={playheadTiming.clip.id}
                    src={playheadTiming.clip.videoDataUrl}
                    muted={isMuted}
                    playsInline
                    style={monitorTransitionStyle}
                    className="relative z-10 w-full h-full object-contain bg-black"
                  />
                ) : playheadTiming.clip.status === 'error' ? (
                  <div className="relative z-10 max-w-md text-center p-6 space-y-2.5">
                    <AlertCircle className="w-6 h-6 mx-auto text-red-400" />
                    <p className="text-xs font-medium text-red-300">
                      {playheadTiming.clip.title} render failed
                    </p>
                    <p className="text-[11px] text-[#94A3B8] leading-relaxed">
                      {playheadTiming.clip.error}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedClipId(playheadTiming.clip.id);
                        void renderClipWithOmni(playheadTiming.clip);
                      }}
                      disabled={Boolean(renderingClipId)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#181C24] border border-[#242A35] hover:border-[#3B82F6] text-xs text-[#F1F5F9] cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry Render</span>
                    </button>
                  </div>
                ) : (
                  /* Draft storyboard frame preview */
                  <div
                    style={monitorTransitionStyle}
                    className="relative z-10 w-full h-full flex flex-col justify-between p-4 bg-[#12151B]"
                  >
                    {playheadTiming.clip.startFrame?.dataUrl ? (
                      <>
                        <img
                          src={playheadTiming.clip.startFrame.dataUrl}
                          alt={playheadTiming.clip.startFrame.label}
                          className="absolute inset-0 w-full h-full object-cover opacity-55"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-black/30" />
                      </>
                    ) : null}

                    <div className="relative z-10 flex items-center justify-between text-[11px] font-mono text-[#CBD5E1]">
                      <span>
                        {playheadTiming.clip.title} · {playheadTiming.clip.mode}
                      </span>
                      <span className="tabular-nums">
                        {playheadTiming.clip.durationSec}s · {aspectRatio}
                      </span>
                    </div>

                    <div className="relative z-10 my-auto max-w-md mx-auto text-center space-y-3">
                      {playheadTiming.clip.startFrame && playheadTiming.clip.endFrame && (
                        <div className="inline-flex items-center gap-2 text-[11px] font-mono text-[#E2E8F0]">
                          <img
                            src={playheadTiming.clip.startFrame.dataUrl}
                            alt="Start keyframe"
                            className="w-16 h-9 object-cover rounded border border-[#3B82F6]"
                          />
                          <ArrowRight className="w-3.5 h-3.5 text-[#60A5FA]" />
                          <img
                            src={playheadTiming.clip.endFrame.dataUrl}
                            alt="End keyframe"
                            className="w-16 h-9 object-cover rounded border border-[#3B82F6]"
                          />
                        </div>
                      )}
                      <p className="text-xs text-[#E2E8F0] leading-relaxed line-clamp-3">
                        {playheadTiming.clip.prompt}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedClipId(playheadTiming.clip.id);
                          void renderClipWithOmni(playheadTiming.clip);
                        }}
                        disabled={Boolean(renderingClipId)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 text-xs font-medium text-white transition-colors cursor-pointer"
                      >
                        <Film className="w-3.5 h-3.5" />
                        <span>Render Clip with Omni Flash</span>
                      </button>
                    </div>

                    <div className="relative z-10 flex items-center justify-between text-[11px] text-[#94A3B8] font-mono">
                      <span>Camera: {playheadTiming.clip.cameraMotion}</span>
                      <span>
                        Out: {TRANSITION_OPTIONS.find((t) => t.id === playheadTiming.clip.transitionOut)?.label}
                      </span>
                    </div>
                  </div>
                )}

                {/* Dip-to-black transition scrim */}
                {activeTransitionEffect?.type === 'dip-to-black' && (
                  <div
                    className="pointer-events-none absolute inset-0 z-20 bg-black"
                    style={{ opacity: Math.min(1, activeTransitionEffect.progress) }}
                  />
                )}

                {/* Subtle Transition HUD overlay when playhead crosses a transition window */}
                {activeTransitionEffect && (
                  <div className="pointer-events-none absolute bottom-2 right-2 z-30 px-2 py-0.5 rounded bg-black/75 border border-[#242A35] text-[10px] font-mono text-[#CBD5E1] tabular-nums">
                    {TRANSITION_OPTIONS.find((t) => t.id === activeTransitionEffect.type)?.label} ·{' '}
                    {Math.round(activeTransitionEffect.progress * 100)}%
                  </div>
                )}
              </div>
            )}
          </div>

          {/* MONITOR TRANSPORT & FRAME STEPPER BAR */}
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-t border-[#242A35] bg-[#12151B]">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => jumpCut(-1)}
                title="Previous cut point"
                className="p-1.5 rounded text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#181C24] cursor-pointer"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => stepFrames(-1)}
                title="Step back 1 frame (-1f)"
                className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded text-[11px] font-mono text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#181C24] cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>1f</span>
              </button>
              <button
                type="button"
                onClick={() => setIsPlaying((p) => !p)}
                title={isPlaying ? 'Pause sequence' : 'Play sequence'}
                className="inline-flex items-center justify-center w-8 h-7 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-white transition-colors cursor-pointer"
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => stepFrames(1)}
                title="Step forward 1 frame (+1f)"
                className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded text-[11px] font-mono text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#181C24] cursor-pointer"
              >
                <span>1f</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => jumpCut(1)}
                title="Next cut point"
                className="p-1.5 rounded text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#181C24] cursor-pointer"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setIsLooping((v) => !v)}
                title={isLooping ? 'Loop enabled' : 'Loop disabled'}
                className={`p-1.5 rounded transition-colors cursor-pointer ${
                  isLooping
                    ? 'text-[#60A5FA] bg-[#181C24]'
                    : 'text-[#64748B] hover:text-[#CBD5E1]'
                }`}
              >
                <Repeat className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setIsMuted((v) => !v)}
                title={isMuted ? 'Unmute playback' : 'Mute playback'}
                className="p-1.5 rounded text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#181C24] cursor-pointer"
              >
                {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
            </div>

            <div className="text-xs font-mono text-[#E2E8F0] tabular-nums">
              {formatTimecode(playheadSec)}{' '}
              <span className="text-[#64748B]">/ {formatTimecode(totalDurationSec)}</span>
              <span className="text-[#64748B] ml-2">
                F{String(secondsToFrames(playheadSec)).padStart(3, '0')}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!playheadTiming?.clip.videoDataUrl}
                onClick={() => handleCaptureCurrentMonitorFrame('next-start')}
                title="Capture current frame into next clip Start Keyframe"
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] disabled:opacity-40 text-[11px] text-[#CBD5E1] whitespace-nowrap cursor-pointer"
              >
                <Camera className="w-3 h-3" />
                <span>Frame → Next</span>
              </button>
              <button
                type="button"
                disabled={!(playheadTiming?.clip.videoDataUrl || selectedClip?.videoDataUrl)}
                onClick={handleDownloadActiveClip}
                title="Download rendered MP4 clip"
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] disabled:opacity-40 text-[11px] text-[#CBD5E1] whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3 h-3" />
                <span>MP4</span>
              </button>
            </div>
          </div>
        </div>

        {/* RIGHT CLIP & TRANSITION INSPECTOR */}
        <aside className="border-l border-[#242A35] bg-[#12151B] flex flex-col min-h-0 overflow-hidden">
          {/* Inspector Mode Switcher */}
          <div className="shrink-0 flex items-center justify-between gap-2 px-4 py-2.5 border-b border-[#242A35]">
            <div className="inline-flex rounded border border-[#242A35] bg-[#0B0D11] p-0.5">
              <button
                type="button"
                onClick={() => setInspectorSection('clip')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  inspectorSection === 'clip'
                    ? 'bg-[#181C24] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                <SlidersHorizontal className="w-3 h-3" />
                <span>Clip &amp; Frames</span>
              </button>
              <button
                type="button"
                onClick={() => setInspectorSection('transition')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  inspectorSection === 'transition'
                    ? 'bg-[#181C24] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                <Layers className="w-3 h-3" />
                <span>Transition</span>
              </button>
            </div>

            {selectedClip && (
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => handleMoveClip(selectedClip.id, -1)}
                  disabled={selectedIndex <= 0}
                  title="Move clip earlier"
                  className="p-1 text-[#64748B] hover:text-[#F1F5F9] disabled:opacity-30 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleMoveClip(selectedClip.id, 1)}
                  disabled={selectedIndex >= timelineClips.length - 1}
                  title="Move clip later"
                  className="p-1 text-[#64748B] hover:text-[#F1F5F9] disabled:opacity-30 cursor-pointer"
                >
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDuplicateClip(selectedClip)}
                  title="Duplicate clip"
                  className="p-1 text-[#64748B] hover:text-[#F1F5F9] cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteClip(selectedClip.id)}
                  disabled={timelineClips.length <= 1}
                  title="Delete clip"
                  className="p-1 text-[#64748B] hover:text-red-400 disabled:opacity-30 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {selectedClip && (
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {inspectorSection === 'clip' ? (
                <>
                  {/* Clip Title */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="clip-title" className="font-medium text-[#E2E8F0]">
                        Clip Label
                      </label>
                      <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                        #{selectedIndex + 1} · {formatTimecode(selectedTiming?.startSec || 0)}–
                        {formatTimecode(selectedTiming?.endSec || 0)}
                      </span>
                    </div>
                    <input
                      id="clip-title"
                      type="text"
                      value={selectedClip.title}
                      onChange={(e) => updateClip(selectedClip.id, { title: e.target.value })}
                      className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-2.5 py-1.5 text-xs text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
                    />
                  </div>

                  {/* Generation Mode */}
                  <div className="space-y-1.5">
                    <span className="block text-xs font-medium text-[#E2E8F0]">
                      Omni Generation Mode
                    </span>
                    <div className="grid grid-cols-4 gap-1 p-0.5 rounded-md bg-[#0B0D11] border border-[#242A35]">
                      {GENERATION_MODES.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => handleModeChange(selectedClip, m.id)}
                          className={`px-1.5 py-1.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                            selectedClip.mode === m.id
                              ? 'bg-[#181C24] text-[#F1F5F9]'
                              : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] text-[#64748B]">{currentModeSpec.hint}</p>
                  </div>

                  {/* Duration Controls */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="clip-duration" className="font-medium text-[#E2E8F0]">
                        Clip Duration
                      </label>
                      <span className="font-mono text-[#60A5FA] tabular-nums">
                        {selectedClip.durationSec}s · {secondsToFrames(selectedClip.durationSec)}f
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          updateClip(selectedClip.id, {
                            durationSec: Math.max(3, selectedClip.durationSec - 1),
                          })
                        }
                        disabled={selectedClip.durationSec <= 3}
                        className="px-2 py-1 rounded border border-[#242A35] bg-[#0B0D11] text-xs font-mono text-[#CBD5E1] hover:border-[#333C4B] disabled:opacity-35 cursor-pointer"
                      >
                        -1s
                      </button>
                      <input
                        id="clip-duration"
                        type="range"
                        min={3}
                        max={currentModeSpec.maxSec}
                        step={1}
                        value={selectedClip.durationSec}
                        onChange={(e) =>
                          updateClip(selectedClip.id, { durationSec: Number(e.target.value) })
                        }
                        className="flex-1 accent-[#3B82F6] cursor-pointer"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          updateClip(selectedClip.id, {
                            durationSec: Math.min(
                              currentModeSpec.maxSec,
                              selectedClip.durationSec + 1
                            ),
                          })
                        }
                        disabled={selectedClip.durationSec >= currentModeSpec.maxSec}
                        className="px-2 py-1 rounded border border-[#242A35] bg-[#0B0D11] text-xs font-mono text-[#CBD5E1] hover:border-[#333C4B] disabled:opacity-35 cursor-pointer"
                      >
                        +1s
                      </button>
                    </div>
                  </div>

                  {/* Extend Chain Status */}
                  {selectedClip.mode === 'extend' && (
                    <div className="rounded-md border border-[#242A35] bg-[#0B0D11] p-2.5 text-xs space-y-1">
                      <div className="flex items-center justify-between text-[#E2E8F0]">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          <Link2 className="w-3.5 h-3.5 text-[#60A5FA]" />
                          <span>Continuation Parent</span>
                        </span>
                        <span
                          className={`font-mono text-[11px] ${
                            previousClip?.interactionId ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {previousClip?.interactionId ? 'Linked' : 'Parent unrendered'}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#94A3B8]">
                        {previousClip
                          ? previousClip.interactionId
                            ? `Chains seamlessly from ${previousClip.title} via previous_interaction_id.`
                            : `Render "${previousClip.title}" first (or use Render All) to chain seamlessly.`
                          : 'Extend mode requires a preceding clip on the timeline.'}
                      </p>
                    </div>
                  )}

                  {/* Keyframe Controls (Start & End Frame) */}
                  {(selectedClip.mode === 'image-to-video' ||
                    selectedClip.mode === 'interpolate' ||
                    selectedClip.mode === 'extend') && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-[#E2E8F0]">
                          {selectedClip.mode === 'interpolate'
                            ? 'Start & End Keyframes'
                            : selectedClip.mode === 'extend'
                            ? 'Optional Reference Frame'
                            : 'Start Keyframe'}
                        </span>
                        <div className="flex items-center gap-2">
                          {previousClip?.videoDataUrl && (
                            <button
                              type="button"
                              onClick={handleCapturePrevTailFrame}
                              className="text-[11px] text-[#60A5FA] hover:underline cursor-pointer"
                            >
                              Use Prev Tail
                            </button>
                          )}
                          {selectedClip.mode === 'interpolate' &&
                            (selectedClip.startFrame || selectedClip.endFrame) && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateClip(selectedClip.id, {
                                    startFrame: selectedClip.endFrame,
                                    endFrame: selectedClip.startFrame,
                                  })
                                }
                                className="inline-flex items-center gap-1 text-[11px] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                              >
                                <ArrowLeftRight className="w-3 h-3" />
                                <span>Swap</span>
                              </button>
                            )}
                        </div>
                      </div>

                      <input
                        ref={startFileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleUploadKeyframe('start', file);
                          e.target.value = '';
                        }}
                      />
                      <input
                        ref={endFileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleUploadKeyframe('end', file);
                          e.target.value = '';
                        }}
                      />

                      <div
                        className={`grid gap-2 ${
                          selectedClip.mode === 'interpolate' ? 'grid-cols-2' : 'grid-cols-1'
                        }`}
                      >
                        {/* Start Frame Card */}
                        <div className="rounded-md border border-[#242A35] bg-[#0B0D11] p-2 space-y-2">
                          <div className="flex items-center justify-between text-[11px] text-[#94A3B8]">
                            <span>Start Frame</span>
                            {selectedClip.startFrame && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateClip(selectedClip.id, { startFrame: undefined })
                                }
                                className="text-[#64748B] hover:text-red-400 cursor-pointer"
                              >
                                Clear
                              </button>
                            )}
                          </div>
                          {selectedClip.startFrame ? (
                            <img
                              src={selectedClip.startFrame.dataUrl}
                              alt={selectedClip.startFrame.label}
                              className="w-full h-20 object-cover rounded border border-[#242A35]"
                            />
                          ) : (
                            <div className="h-20 rounded border border-dashed border-[#242A35] flex items-center justify-center text-[11px] text-[#64748B]">
                              No frame attached
                            </div>
                          )}
                          <div className="grid grid-cols-2 gap-1">
                            <button
                              type="button"
                              onClick={() => startFileInputRef.current?.click()}
                              className="inline-flex items-center justify-center gap-1 py-1 rounded border border-[#242A35] bg-[#12151B] hover:border-[#333C4B] text-[11px] text-[#CBD5E1] cursor-pointer"
                            >
                              <ImagePlus className="w-3 h-3" />
                              <span>Upload</span>
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(generatingKeyframeSlot) || Boolean(renderingClipId)}
                              onClick={() => void handleGenerateKeyframe('start')}
                              className="inline-flex items-center justify-center gap-1 py-1 rounded border border-[#242A35] bg-[#12151B] hover:border-[#3B82F6] disabled:opacity-45 text-[11px] text-[#CBD5E1] cursor-pointer"
                            >
                              {generatingKeyframeSlot === 'start' ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Wand2 className="w-3 h-3 text-[#60A5FA]" />
                              )}
                              <span>Generate</span>
                            </button>
                          </div>
                        </div>

                        {/* End Frame Card (for 2-frame interpolation) */}
                        {selectedClip.mode === 'interpolate' && (
                          <div className="rounded-md border border-[#242A35] bg-[#0B0D11] p-2 space-y-2">
                            <div className="flex items-center justify-between text-[11px] text-[#94A3B8]">
                              <span>End Frame</span>
                              {selectedClip.endFrame && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateClip(selectedClip.id, { endFrame: undefined })
                                  }
                                  className="text-[#64748B] hover:text-red-400 cursor-pointer"
                                >
                                  Clear
                                </button>
                              )}
                            </div>
                            {selectedClip.endFrame ? (
                              <img
                                src={selectedClip.endFrame.dataUrl}
                                alt={selectedClip.endFrame.label}
                                className="w-full h-20 object-cover rounded border border-[#242A35]"
                              />
                            ) : (
                              <div className="h-20 rounded border border-dashed border-[#242A35] flex items-center justify-center text-[11px] text-[#64748B]">
                                No frame attached
                              </div>
                            )}
                            <div className="grid grid-cols-2 gap-1">
                              <button
                                type="button"
                                onClick={() => endFileInputRef.current?.click()}
                                className="inline-flex items-center justify-center gap-1 py-1 rounded border border-[#242A35] bg-[#12151B] hover:border-[#333C4B] text-[11px] text-[#CBD5E1] cursor-pointer"
                              >
                                <ImagePlus className="w-3 h-3" />
                                <span>Upload</span>
                              </button>
                              <button
                                type="button"
                                disabled={
                                  Boolean(generatingKeyframeSlot) || Boolean(renderingClipId)
                                }
                                onClick={() => void handleGenerateKeyframe('end')}
                                className="inline-flex items-center justify-center gap-1 py-1 rounded border border-[#242A35] bg-[#12151B] hover:border-[#3B82F6] disabled:opacity-45 text-[11px] text-[#CBD5E1] cursor-pointer"
                              >
                                {generatingKeyframeSlot === 'end' ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Wand2 className="w-3 h-3 text-[#60A5FA]" />
                                )}
                                <span>Generate</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Camera Motion */}
                  <div className="space-y-1">
                    <label htmlFor="clip-camera" className="block text-xs font-medium text-[#E2E8F0]">
                      Camera Direction
                    </label>
                    <select
                      id="clip-camera"
                      value={selectedClip.cameraMotion}
                      onChange={(e) =>
                        updateClip(selectedClip.id, { cameraMotion: e.target.value })
                      }
                      className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-2.5 py-1.5 text-xs text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
                    >
                      {CAMERA_MOTIONS.map((motion) => (
                        <option key={motion} value={motion}>
                          {motion}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Scene Prompt */}
                  <div className="space-y-1">
                    <label htmlFor="clip-prompt" className="block text-xs font-medium text-[#E2E8F0]">
                      Scene &amp; Motion Prompt
                    </label>
                    <textarea
                      id="clip-prompt"
                      rows={4}
                      value={selectedClip.prompt}
                      onChange={(e) => updateClip(selectedClip.id, { prompt: e.target.value })}
                      placeholder="Describe subjects, lighting, motion trajectory, and visual continuity..."
                      className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-2.5 py-2 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6] leading-relaxed resize-y"
                    />
                  </div>

                  {selectedClip.error && (
                    <div className="rounded-md border border-red-900/60 bg-red-950/30 p-2.5 flex items-start gap-2 text-xs text-red-300">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{selectedClip.error}</span>
                    </div>
                  )}

                  {/* Render Action */}
                  <button
                    type="button"
                    onClick={handleRenderSelectedClip}
                    disabled={Boolean(renderingClipId) || Boolean(bridgingAfterClipId) || isBatchRendering}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 disabled:cursor-not-allowed text-xs font-medium text-white transition-colors cursor-pointer"
                  >
                    {renderingClipId === selectedClip.id ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span className="font-mono tabular-nums">
                          Rendering · {renderElapsedSec.toFixed(1)}s
                        </span>
                      </>
                    ) : (
                      <>
                        <Film className="w-3.5 h-3.5" />
                        <span>
                          {selectedClip.status === 'ready'
                            ? `Re-Render Clip (${selectedClip.durationSec}s)`
                            : `Render Clip (${selectedClip.durationSec}s)`}
                        </span>
                      </>
                    )}
                  </button>
                </>
              ) : (
                /* TRANSITION INSPECTOR SECTION */
                <div className="space-y-4">
                  <div>
                    <h3 className="text-xs font-semibold text-[#F1F5F9]">
                      Outgoing Transition · {selectedClip.title}
                    </h3>
                    <p className="text-[11px] text-[#94A3B8] mt-0.5">
                      {nextClip
                        ? `Controls the cut seam into "${nextClip.title}".`
                        : 'Final clip in sequence. Add another clip to configure an outgoing transition.'}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    {TRANSITION_OPTIONS.map((tr) => (
                      <button
                        key={tr.id}
                        type="button"
                        disabled={!nextClip}
                        onClick={() =>
                          updateClip(selectedClip.id, {
                            transitionOut: tr.id,
                            transitionDurationSec:
                              tr.id === 'cut'
                                ? 0
                                : selectedClip.transitionDurationSec || 0.75,
                          })
                        }
                        className={`p-2 rounded-md border text-left transition-colors disabled:opacity-40 cursor-pointer ${
                          selectedClip.transitionOut === tr.id
                            ? 'border-[#3B82F6] bg-[#3B82F6]/12 text-[#F1F5F9]'
                            : 'border-[#242A35] bg-[#0B0D11] text-[#94A3B8] hover:border-[#333C4B]'
                        }`}
                      >
                        <div className="text-xs font-medium">{tr.label}</div>
                        <div className="text-[10px] font-mono text-[#64748B] mt-0.5">
                          {tr.short}
                        </div>
                      </button>
                    ))}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="transition-dur" className="font-medium text-[#E2E8F0]">
                        Transition Duration
                      </label>
                      <span className="font-mono text-[#60A5FA] tabular-nums">
                        {selectedClip.transitionOut === 'cut'
                          ? '0.00s'
                          : `${selectedClip.transitionDurationSec.toFixed(2)}s`}
                      </span>
                    </div>
                    <input
                      id="transition-dur"
                      type="range"
                      min={0.25}
                      max={2.0}
                      step={0.25}
                      disabled={!nextClip || selectedClip.transitionOut === 'cut'}
                      value={selectedClip.transitionDurationSec || 0.5}
                      onChange={(e) =>
                        updateClip(selectedClip.id, {
                          transitionDurationSec: Number(e.target.value),
                        })
                      }
                      className="w-full accent-[#3B82F6] disabled:opacity-35 cursor-pointer"
                    />
                  </div>

                  {/* Generative Omni Flash Transition Bridge */}
                  {nextClip && (
                    <div className="rounded-md border border-[#242A35] bg-[#0B0D11] p-3 space-y-2.5">
                      <div className="space-y-1">
                        <div className="text-xs font-medium text-[#F1F5F9]">
                          Omni Flash 2-Frame Morph Bridge
                        </div>
                        <p className="text-[11px] text-[#94A3B8] leading-relaxed">
                          Extracts the final frame of{' '}
                          <span className="text-[#E2E8F0]">{selectedClip.title}</span> and the
                          opening frame of{' '}
                          <span className="text-[#E2E8F0]">{nextClip.title}</span>, then
                          interpolates a seamless AI transition clip between them.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(renderingClipId) || Boolean(bridgingAfterClipId)}
                        onClick={handleSynthesizeOmniBridge}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-[#3B82F6]/60 bg-[#3B82F6]/15 hover:bg-[#3B82F6]/25 disabled:opacity-45 text-xs font-medium text-[#F1F5F9] transition-colors cursor-pointer"
                      >
                        {bridgingAfterClipId === selectedClip.id ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#60A5FA]" />
                            <span className="font-mono tabular-nums">
                              Synthesizing Bridge · {renderElapsedSec.toFixed(1)}s
                            </span>
                          </>
                        ) : (
                          <>
                            <Wand2 className="w-3.5 h-3.5 text-[#60A5FA]" />
                            <span>Synthesize AI Bridge Clip</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </aside>
      </div>

      {/* BOTTOM MULTI-TRACK NLE TIMELINE DECK */}
      <div className="h-[238px] shrink-0 border-t border-[#242A35] bg-[#0F1218] flex flex-col overflow-hidden">
        {/* Timeline Deck Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-4 py-1.5 border-b border-[#242A35] bg-[#12151B] text-xs">
          <div className="flex items-center gap-3">
            <span className="font-medium text-[#E2E8F0]">Sequence Timeline</span>
            <span className="text-[11px] text-[#64748B] hidden sm:inline">
              Drag right clip edge to adjust duration · Click seam badges to edit transitions
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleAddClip('extend')}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#242A35] bg-[#0B0D11] hover:border-[#333C4B] text-[11px] text-[#CBD5E1] whitespace-nowrap cursor-pointer"
            >
              <Link2 className="w-3 h-3 text-[#60A5FA]" />
              <span>+ Extend Clip</span>
            </button>
            <div className="flex items-center gap-1.5 pl-2 border-l border-[#242A35]">
              <button
                type="button"
                onClick={() => setPxPerSec((z) => Math.max(28, z - 8))}
                title="Zoom out timeline"
                className="p-1 text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <input
                type="range"
                min={28}
                max={92}
                step={4}
                value={pxPerSec}
                onChange={(e) => setPxPerSec(Number(e.target.value))}
                aria-label="Timeline zoom"
                className="w-20 accent-[#3B82F6] cursor-pointer"
              />
              <button
                type="button"
                onClick={() => setPxPerSec((z) => Math.min(92, z + 8))}
                title="Zoom in timeline"
                className="p-1 text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Track Headers (Left) + Scrollable Tracks Canvas (Right) */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Fixed Track Labels Rail */}
          <div className="w-24 shrink-0 border-r border-[#242A35] bg-[#12151B] flex flex-col text-[11px] font-mono text-[#94A3B8]">
            <div className="h-7 shrink-0 flex items-center px-3 border-b border-[#242A35] text-[10px] text-[#64748B]">
              TIMECODE
            </div>
            <div className="h-[104px] shrink-0 flex flex-col justify-center px-3 border-b border-[#242A35]/70">
              <span className="text-[#E2E8F0] font-semibold">V1</span>
              <span className="text-[10px] text-[#64748B]">Omni Video</span>
            </div>
            <div className="flex-1 flex flex-col justify-center px-3">
              <span className="text-[#CBD5E1] font-semibold">T1</span>
              <span className="text-[10px] text-[#64748B]">Transitions</span>
            </div>
          </div>

          {/* Scrollable Ruler & Tracks */}
          <div className="flex-1 overflow-x-auto overflow-y-hidden relative">
            <div
              className="relative h-full flex flex-col"
              style={{ width: `${timelineCanvasWidth}px` }}
            >
              {/* Timecode Ruler (Click & drag to scrub) */}
              <div
                ref={rulerRef}
                onMouseDown={(e) => {
                  scrubbingRef.current = true;
                  setIsPlaying(false);
                  scrubFromClientX(e.clientX);
                }}
                className="h-7 shrink-0 relative border-b border-[#242A35] bg-[#12151B] cursor-ew-resize"
              >
                {rulerTicks.map((sec) => (
                  <div
                    key={sec}
                    className="absolute top-0 bottom-0 border-l border-[#242A35] pl-1 pt-1 text-[10px] font-mono text-[#64748B] tabular-nums pointer-events-none"
                    style={{ left: `${sec * pxPerSec}px` }}
                  >
                    {sec % 2 === 0 || pxPerSec >= 56 ? `${sec}s` : ''}
                  </div>
                ))}
              </div>

              {/* V1 VIDEO & FILMSTRIP TRACK */}
              <div className="h-[104px] shrink-0 relative border-b border-[#242A35]/70 bg-[#0B0D11]">
                {clipTimings.map((timing) => {
                  const { clip, index, startSec } = timing;
                  const widthPx = Math.max(76, clip.durationSec * pxPerSec);
                  const leftPx = startSec * pxPerSec;
                  const isSelected = clip.id === selectedClipId;
                  const maxDur =
                    clip.mode === 'interpolate' || clip.mode === 'extend' ? 10 : 15;
                  const transitionMeta = TRANSITION_OPTIONS.find(
                    (t) => t.id === clip.transitionOut
                  );

                  return (
                    <React.Fragment key={clip.id}>
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          setSelectedClipId(clip.id);
                          setInspectorSection('clip');
                          setPlayheadSec(startSec);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedClipId(clip.id);
                            setInspectorSection('clip');
                            setPlayheadSec(startSec);
                          }
                        }}
                        style={{
                          left: `${leftPx}px`,
                          width: `${widthPx - 2}px`,
                        }}
                        className={`absolute top-2 bottom-2 rounded-md border overflow-hidden flex flex-col justify-between transition-colors cursor-pointer ${
                          isSelected
                            ? 'border-[#3B82F6] bg-[#181C24] z-10'
                            : clip.status === 'error'
                            ? 'border-red-800/70 bg-[#14171F]'
                            : 'border-[#2A3241] bg-[#141821] hover:border-[#475569]'
                        }`}
                      >
                        {/* Filmstrip thumbnail strip background */}
                        {clip.filmstripFrames.length > 0 ? (
                          <div className="absolute inset-0 flex opacity-45 pointer-events-none">
                            {clip.filmstripFrames.map((src, i) => (
                              <img
                                key={i}
                                src={src}
                                alt=""
                                className="h-full flex-1 object-cover border-r border-black/30 last:border-r-0"
                              />
                            ))}
                          </div>
                        ) : clip.startFrame?.dataUrl ? (
                          <div className="absolute inset-0 flex opacity-35 pointer-events-none">
                            <img
                              src={clip.startFrame.dataUrl}
                              alt=""
                              className="h-full flex-1 object-cover"
                            />
                            {clip.endFrame?.dataUrl && (
                              <img
                                src={clip.endFrame.dataUrl}
                                alt=""
                                className="h-full flex-1 object-cover border-l border-[#3B82F6]/40"
                              />
                            )}
                          </div>
                        ) : null}

                        {/* Dark legibility scrim */}
                        <div className="absolute inset-0 bg-gradient-to-b from-black/75 via-black/35 to-black/80 pointer-events-none" />

                        {/* Clip Top Row */}
                        <div className="relative z-10 flex items-center justify-between gap-1 px-2 pt-1.5 text-[11px]">
                          <span className="font-medium text-[#F1F5F9] truncate">
                            {clip.title}
                          </span>
                          <span
                            className={`font-mono text-[10px] shrink-0 ${
                              clip.status === 'ready'
                                ? 'text-emerald-400'
                                : clip.status === 'generating'
                                ? 'text-[#60A5FA]'
                                : clip.status === 'error'
                                ? 'text-red-400'
                                : 'text-[#94A3B8]'
                            }`}
                          >
                            {clip.status === 'generating' ? 'Rendering' : clip.status}
                          </span>
                        </div>

                        {/* Clip Bottom Row */}
                        <div className="relative z-10 flex items-center justify-between gap-1 px-2 pb-1.5 text-[10px] font-mono text-[#CBD5E1] tabular-nums">
                          <span className="truncate text-[#94A3B8]">
                            {clip.mode === 'text-to-video'
                              ? 'TXT'
                              : clip.mode === 'image-to-video'
                              ? 'I2V'
                              : clip.mode === 'interpolate'
                              ? '2F-INT'
                              : 'EXT'}
                          </span>
                          <span>
                            {clip.durationSec}s · {secondsToFrames(clip.durationSec)}f
                          </span>
                        </div>

                        {/* Interactive Right-Edge Duration Resize Handle */}
                        <div
                          role="separator"
                          aria-orientation="vertical"
                          title={`Drag to resize duration (3s–${maxDur}s)`}
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            setSelectedClipId(clip.id);
                            setResizingState({
                              clipId: clip.id,
                              startX: e.clientX,
                              initialDuration: clip.durationSec,
                              maxDuration: maxDur,
                            });
                          }}
                          className="absolute top-0 right-0 bottom-0 w-2 cursor-col-resize hover:bg-[#3B82F6]/60 z-20"
                        />
                      </div>

                      {/* Seam Transition Node between Clip i and Clip i+1 */}
                      {index < clipTimings.length - 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedClipId(clip.id);
                            setInspectorSection('transition');
                            setPlayheadSec(Math.max(0, timing.endSec - Math.min(0.5, clip.transitionDurationSec / 2)));
                          }}
                          style={{ left: `${timing.endSec * pxPerSec}px` }}
                          title={`Edit transition after ${clip.title}`}
                          className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 px-1.5 py-0.5 rounded border text-[9px] font-mono transition-colors whitespace-nowrap cursor-pointer ${
                            isSelected && inspectorSection === 'transition'
                              ? 'border-[#3B82F6] bg-[#1E3A8A] text-white'
                              : clip.transitionOut === 'cut'
                              ? 'border-[#2E3646] bg-[#0F1218] text-[#64748B] hover:text-[#CBD5E1]'
                              : 'border-[#3B82F6]/60 bg-[#12151B] text-[#93C5FD] hover:border-[#3B82F6]'
                          }`}
                        >
                          {transitionMeta?.short || 'CUT'}
                        </button>
                      )}
                    </React.Fragment>
                  );
                })}
              </div>

              {/* T1 TRANSITION OVERLAPS & CONTINUITY TRACK */}
              <div className="flex-1 relative bg-[#0D1016]">
                {clipTimings.map((timing) => {
                  const { clip, index, startSec, endSec } = timing;
                  const hasTransition =
                    index < clipTimings.length - 1 &&
                    clip.transitionOut !== 'cut' &&
                    clip.transitionDurationSec > 0;
                  const transWidth = Math.max(26, clip.transitionDurationSec * pxPerSec);
                  const transLeft = Math.max(0, endSec * pxPerSec - transWidth / 2);

                  return (
                    <React.Fragment key={`t1-${clip.id}`}>
                      {clip.mode === 'extend' && index > 0 && (
                        <div
                          style={{
                            left: `${Math.max(0, startSec * pxPerSec - 20)}px`,
                            width: '40px',
                          }}
                          className="absolute top-1.5 text-center text-[9px] font-mono text-emerald-400/90 pointer-events-none"
                        >
                          chain→
                        </div>
                      )}
                      {hasTransition && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedClipId(clip.id);
                            setInspectorSection('transition');
                          }}
                          style={{
                            left: `${transLeft}px`,
                            width: `${transWidth}px`,
                          }}
                          className="absolute top-2 bottom-2 rounded border border-[#3B82F6]/45 bg-[#3B82F6]/15 hover:bg-[#3B82F6]/25 flex items-center justify-center text-[9px] font-mono text-[#93C5FD] tabular-nums truncate px-1 cursor-pointer"
                        >
                          {clip.transitionDurationSec.toFixed(2)}s
                        </button>
                      )}
                    </React.Fragment>
                  );
                })}
              </div>

              {/* VERTICAL MASTER PLAYHEAD NEEDLE */}
              <div
                className="pointer-events-none absolute top-0 bottom-0 z-30 w-px bg-[#3B82F6]"
                style={{ left: `${playheadSec * pxPerSec}px` }}
              >
                <div className="w-2.5 h-2.5 -ml-[5px] bg-[#3B82F6] rotate-45 -mt-1" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
