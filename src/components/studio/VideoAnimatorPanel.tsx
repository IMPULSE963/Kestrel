import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Download,
  Film,
  ImagePlus,
  Loader2,
  Play,
  RefreshCw,
  Trash2,
  Wand2,
} from 'lucide-react';
import { usePlatform } from '../../store/PlatformContext';
import { VideoGenerationJob } from '../../types';

const MOTION_PRESETS = [
  'Gentle camera push-in with subtle natural lighting drift and fine atmospheric depth.',
  'Smooth horizontal pan across the scene as soft ambient motion brings details to life.',
  'Dynamic subtle parallax motion with crisp depth separation and cinematic pacing.',
];

export function VideoAnimatorPanel() {
  const {
    videoJobs,
    addVideoJob,
    updateVideoJob,
    recordTrace,
    pushToast,
    setStudioVideoDraft,
    setStudioHasImage,
  } = usePlatform();

  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imageMime, setImageMime] = useState<string>('image/png');
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [imageName, setImageName] = useState<string>('');
  const [isDragging, setIsDragging] = useState(false);

  const [prompt, setPrompt] = useState(MOTION_PRESETS[0]);
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16'>('16:9');
  const [duration, setDuration] = useState<string>('6s');
  const [resolution, setResolution] = useState<'720p' | '1080p'>('720p');

  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [followUpPrompt, setFollowUpPrompt] = useState('');
  const [isExtending, setIsExtending] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setStudioVideoDraft(`${prompt}\n${followUpPrompt}`.trim());
  }, [prompt, followUpPrompt, setStudioVideoDraft]);

  useEffect(() => {
    setStudioHasImage(Boolean(imageBase64));
  }, [imageBase64, setStudioHasImage]);

  useEffect(() => {
    if (!isGenerating && !isExtending) {
      setElapsedSec(0);
      return;
    }
    const start = Date.now();
    const interval = window.setInterval(() => {
      setElapsedSec((Date.now() - start) / 1000);
    }, 100);
    return () => window.clearInterval(interval);
  }, [isGenerating, isExtending]);

  const activeJob =
    videoJobs.find((j) => j.id === activeJobId) || videoJobs[0] || null;

  const processUploadedFile = (file: File) => {
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Please select a valid image file (PNG, JPEG, or WebP).');
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setErrorMsg('Image exceeds 12 MB limit. Please choose a smaller image.');
      return;
    }
    setErrorMsg(null);
    setImageName(file.name);
    setImageMime(file.type || 'image/png');

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      setImagePreviewUrl(dataUrl);
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx !== -1) {
        setImageBase64(dataUrl.slice(commaIdx + 1));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleGenerateVideo = async () => {
    if (!imageBase64) {
      setErrorMsg('Upload a source image first to animate it into video.');
      return;
    }
    if (!prompt.trim()) {
      setErrorMsg('Enter a motion prompt describing how the image should animate.');
      return;
    }
    if (isGenerating || isExtending) return;

    setErrorMsg(null);
    setIsGenerating(true);

    const jobId = `vid-${Date.now()}`;
    const newJob: VideoGenerationJob = {
      id: jobId,
      prompt: prompt.trim(),
      aspectRatio,
      duration,
      resolution,
      sourceImageName: imageName,
      sourceImageDataUrl: imagePreviewUrl || undefined,
      status: 'generating',
      createdAt: new Date().toISOString(),
    };
    addVideoJob(newJob);
    setActiveJobId(jobId);

    const startedAt = Date.now();
    try {
      const res = await fetch('/api/video/animate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64,
          mimeType: imageMime,
          prompt: prompt.trim(),
          aspectRatio,
          duration,
          resolution,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Video animation failed.');
      }

      updateVideoJob(jobId, {
        status: 'completed',
        videoDataUrl: data.videoDataUrl,
        interactionId: data.interactionId,
        latencyMs: data.latencyMs,
      });

      recordTrace({
        pillar: 'studio',
        action: `Animate Image (${aspectRatio}, ${duration})`,
        model: 'gemini-omni-1.2-flash',
        interactionId: data.interactionId,
        latencyMs: data.latencyMs,
        totalTokens: data.totalTokens,
        status: 'ok',
        requestSummary: `${imageName || 'image'}: ${prompt.trim().slice(0, 140)}`,
        responseSummary: `Rendered ${aspectRatio} ${resolution} ${duration} video`,
      });

      pushToast('Video animation completed', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Video generation failed.';
      setErrorMsg(msg);
      updateVideoJob(jobId, {
        status: 'error',
        error: msg,
        latencyMs: Date.now() - startedAt,
      });
      recordTrace({
        pillar: 'studio',
        action: `Animate Image (${aspectRatio})`,
        model: 'gemini-omni-1.2-flash',
        latencyMs: Date.now() - startedAt,
        status: 'error',
        requestSummary: prompt.trim().slice(0, 140),
        responseSummary: '',
        error: msg,
      });
    } finally {
      setIsGenerating(false);
    }
  };

  const handleFollowUpEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeJob?.interactionId || !followUpPrompt.trim() || isGenerating || isExtending) return;

    setErrorMsg(null);
    setIsExtending(true);

    const jobId = `vid-edit-${Date.now()}`;
    const childJob: VideoGenerationJob = {
      id: jobId,
      prompt: followUpPrompt.trim(),
      aspectRatio: activeJob.aspectRatio,
      duration,
      resolution,
      sourceImageName: activeJob.sourceImageName,
      sourceImageDataUrl: activeJob.sourceImageDataUrl,
      parentJobId: activeJob.id,
      status: 'generating',
      createdAt: new Date().toISOString(),
    };
    addVideoJob(childJob);
    setActiveJobId(jobId);

    const startedAt = Date.now();
    try {
      const res = await fetch('/api/video/animate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          previousInteractionId: activeJob.interactionId,
          prompt: followUpPrompt.trim(),
          aspectRatio: activeJob.aspectRatio,
          duration,
          resolution,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Video follow-up edit failed.');
      }

      updateVideoJob(jobId, {
        status: 'completed',
        videoDataUrl: data.videoDataUrl,
        interactionId: data.interactionId,
        latencyMs: data.latencyMs,
      });
      setFollowUpPrompt('');

      recordTrace({
        pillar: 'studio',
        action: 'Multi-turn Video Edit / Extend',
        model: 'gemini-omni-1.2-flash',
        interactionId: data.interactionId,
        latencyMs: data.latencyMs,
        totalTokens: data.totalTokens,
        status: 'ok',
        requestSummary: followUpPrompt.trim().slice(0, 140),
        responseSummary: `Updated ${activeJob.aspectRatio} video turn`,
      });
      pushToast('Updated video turn ready', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Follow-up video edit failed.';
      setErrorMsg(msg);
      updateVideoJob(jobId, {
        status: 'error',
        error: msg,
        latencyMs: Date.now() - startedAt,
      });
    } finally {
      setIsExtending(false);
    }
  };

  const handleDownloadVideo = (job: VideoGenerationJob) => {
    if (!job.videoDataUrl) return;
    const a = document.createElement('a');
    a.href = job.videoDataUrl;
    a.download = `kestrel-omni-${job.aspectRatio.replace(':', 'x')}-${job.id}.mp4`;
    a.click();
  };

  return (
    <div className="h-full grid grid-cols-1 lg:grid-cols-[420px_minmax(0,1fr)] overflow-hidden bg-[#0B0D11]">
      {/* LEFT CONFIGURATION RAIL */}
      <div className="border-r border-[#242A35] bg-[#12151B] overflow-y-auto p-5 space-y-5">
        <div>
          <h2 className="text-base font-semibold text-[#F1F5F9]">Animate Image to Video</h2>
          <p className="text-xs text-[#94A3B8] mt-1 leading-relaxed">
            Upload a still frame and render motion video with{' '}
            <span className="font-mono text-[#CBD5E1]">gemini-omni-1.2-flash</span> via the
            Interactions API.
          </p>
        </div>

        {/* Photo Upload Dropzone */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-[#E2E8F0]">Source Image</span>
            {imagePreviewUrl && (
              <button
                type="button"
                onClick={() => {
                  setImageBase64(null);
                  setImagePreviewUrl(null);
                  setImageName('');
                }}
                className="inline-flex items-center gap-1 text-[#94A3B8] hover:text-red-400 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>Clear</span>
              </button>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) processUploadedFile(file);
              e.target.value = '';
            }}
          />

          {imagePreviewUrl ? (
            <div className="rounded-md border border-[#242A35] bg-[#0B0D11] overflow-hidden">
              <img
                src={imagePreviewUrl}
                alt={imageName || 'Uploaded source frame'}
                className="w-full max-h-52 object-contain bg-[#0B0D11]"
              />
              <div className="flex items-center justify-between px-3 py-2 border-t border-[#242A35] text-xs text-[#94A3B8]">
                <span className="font-mono truncate">{imageName}</span>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="text-[#60A5FA] hover:underline whitespace-nowrap ml-2 cursor-pointer"
                >
                  Replace
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) processUploadedFile(file);
              }}
              className={`w-full rounded-md border border-dashed px-4 py-8 text-center transition-colors cursor-pointer ${
                isDragging
                  ? 'border-[#3B82F6] bg-[#3B82F6]/10'
                  : 'border-[#2E3646] bg-[#0B0D11] hover:border-[#475569]'
              }`}
            >
              <ImagePlus className="w-6 h-6 mx-auto text-[#64748B] mb-2" />
              <p className="text-xs font-medium text-[#E2E8F0]">
                Drop a photo here or click to browse
              </p>
              <p className="text-[11px] text-[#64748B] mt-1">PNG, JPEG, or WebP up to 12 MB</p>
            </button>
          )}
        </div>

        {/* Aspect Ratio Selector (16:9 Landscape / 9:16 Portrait) */}
        <div className="space-y-2">
          <span className="block text-xs font-medium text-[#E2E8F0]">Aspect Ratio</span>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { value: '16:9', title: '16:9 Landscape', sub: 'Widescreen desktop' },
                { value: '9:16', title: '9:16 Portrait', sub: 'Vertical mobile' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setAspectRatio(opt.value)}
                className={`p-2.5 rounded-md border text-left transition-colors cursor-pointer ${
                  aspectRatio === opt.value
                    ? 'border-[#3B82F6] bg-[#3B82F6]/12 text-[#F1F5F9]'
                    : 'border-[#242A35] bg-[#0B0D11] text-[#94A3B8] hover:border-[#333C4B]'
                }`}
              >
                <div className="text-xs font-mono font-medium">{opt.title}</div>
                <div className="text-[11px] text-[#64748B] mt-0.5">{opt.sub}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Duration & Resolution */}
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label htmlFor="video-duration" className="block text-xs font-medium text-[#E2E8F0]">
              Duration
            </label>
            <select
              id="video-duration"
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-2.5 py-2 text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
            >
              <option value="4s">4s</option>
              <option value="6s">6s</option>
              <option value="8s">8s</option>
              <option value="10s">10s</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="video-resolution" className="block text-xs font-medium text-[#E2E8F0]">
              Resolution
            </label>
            <select
              id="video-resolution"
              value={resolution}
              onChange={(e) => setResolution(e.target.value as '720p' | '1080p')}
              className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-2.5 py-2 text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-[#3B82F6]"
            >
              <option value="720p">720p HD</option>
              <option value="1080p">1080p Full HD</option>
            </select>
          </div>
        </div>

        {/* Motion Prompt */}
        <div className="space-y-2">
          <label htmlFor="video-motion-prompt" className="block text-xs font-medium text-[#E2E8F0]">
            Motion & Camera Direction
          </label>
          <textarea
            id="video-motion-prompt"
            rows={4}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Describe camera movement, environmental motion, and pacing..."
            className="w-full bg-[#0B0D11] border border-[#242A35] rounded-md px-3 py-2 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6] leading-relaxed resize-y"
          />
          <div className="flex flex-wrap gap-1.5">
            {MOTION_PRESETS.map((preset, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setPrompt(preset)}
                className="text-[11px] text-[#94A3B8] hover:text-[#F1F5F9] underline underline-offset-2 cursor-pointer"
              >
                Preset {i + 1}
              </button>
            ))}
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-md border border-red-900/60 bg-red-950/30 p-3 flex items-start gap-2 text-xs text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        <button
          type="button"
          onClick={handleGenerateVideo}
          disabled={isGenerating || isExtending || !imageBase64}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 disabled:cursor-not-allowed text-xs font-medium text-white transition-colors cursor-pointer"
        >
          {isGenerating ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span className="font-mono tabular-nums">
                Rendering video · {elapsedSec.toFixed(1)}s
              </span>
            </>
          ) : (
            <>
              <Film className="w-4 h-4" />
              <span>Animate into Video</span>
            </>
          )}
        </button>
      </div>

      {/* RIGHT VIDEO STAGE & MULTI-TURN EXTENDER */}
      <div className="flex flex-col min-w-0 min-h-0 overflow-y-auto p-6 space-y-5">
        <div className="flex items-center justify-between gap-4 border-b border-[#242A35] pb-3">
          <div>
            <h3 className="text-sm font-semibold text-[#F1F5F9]">Render Output</h3>
            <p className="text-xs text-[#64748B] font-mono tabular-nums">
              {activeJob
                ? `${activeJob.aspectRatio} · ${activeJob.resolution} · ${activeJob.duration}${
                    activeJob.latencyMs ? ` · ${(activeJob.latencyMs / 1000).toFixed(1)}s` : ''
                  }`
                : 'gemini-omni-1.2-flash · 16:9 or 9:16'}
            </p>
          </div>
          {activeJob?.videoDataUrl && (
            <button
              type="button"
              onClick={() => handleDownloadVideo(activeJob)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#242A35] bg-[#181C24] hover:border-[#333C4B] text-xs font-medium text-[#F1F5F9] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download MP4</span>
            </button>
          )}
        </div>

        {/* Main Viewport */}
        <div className="flex-1 min-h-[340px] flex items-center justify-center rounded-md border border-[#242A35] bg-[#12151B] p-4">
          {!activeJob ? (
            <div className="text-center max-w-sm space-y-2">
              <Play className="w-8 h-8 mx-auto text-[#475569]" />
              <p className="text-sm font-medium text-[#E2E8F0]">No video rendered yet</p>
              <p className="text-xs text-[#64748B] leading-relaxed">
                Upload a reference photo on the left, choose 16:9 landscape or 9:16 portrait, and
                animate it with Gemini Omni Flash.
              </p>
            </div>
          ) : activeJob.status === 'generating' ? (
            <div className="text-center space-y-3">
              <Loader2 className="w-8 h-8 mx-auto animate-spin text-[#3B82F6]" />
              <div>
                <p className="text-sm font-medium text-[#F1F5F9]">
                  Generating {activeJob.aspectRatio} video with gemini-omni-1.2-flash
                </p>
                <p className="text-xs font-mono text-[#94A3B8] tabular-nums mt-1">
                  Elapsed: {elapsedSec.toFixed(1)}s · Video synthesis typically takes 20–90 seconds
                </p>
              </div>
            </div>
          ) : activeJob.status === 'error' ? (
            <div className="max-w-md text-center space-y-2">
              <AlertCircle className="w-7 h-7 mx-auto text-red-400" />
              <p className="text-sm font-medium text-red-300">Video generation failed</p>
              <p className="text-xs text-[#94A3B8] leading-relaxed">{activeJob.error}</p>
            </div>
          ) : (
            <video
              key={activeJob.id}
              src={activeJob.videoDataUrl}
              controls
              autoPlay
              loop
              muted
              playsInline
              className={`rounded border border-[#242A35] bg-black ${
                activeJob.aspectRatio === '9:16'
                  ? 'max-h-[540px] w-auto aspect-[9/16]'
                  : 'w-full max-w-3xl aspect-video'
              }`}
            />
          )}
        </div>

        {/* Multi-turn Video Follow-up Edit / Extend */}
        {activeJob?.status === 'completed' && activeJob.interactionId && (
          <form
            onSubmit={handleFollowUpEdit}
            className="rounded-md border border-[#242A35] bg-[#12151B] p-4 space-y-2.5"
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#F1F5F9]">
                Multi-turn Video Edit or Extension
              </span>
              <span className="font-mono text-[11px] text-[#64748B]">
                Chained via previous_interaction_id
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={followUpPrompt}
                onChange={(e) => setFollowUpPrompt(e.target.value)}
                placeholder="e.g., Continue the scene as the camera pulls back, or shift lighting to twilight..."
                className="flex-1 bg-[#0B0D11] border border-[#242A35] rounded-md px-3 py-2 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#3B82F6]"
              />
              <button
                type="submit"
                disabled={isExtending || isGenerating || !followUpPrompt.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#181C24] border border-[#242A35] hover:border-[#3B82F6] disabled:opacity-45 text-xs font-medium text-[#F1F5F9] transition-colors whitespace-nowrap cursor-pointer"
              >
                {isExtending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3B82F6]" />
                ) : (
                  <Wand2 className="w-3.5 h-3.5 text-[#60A5FA]" />
                )}
                <span>{isExtending ? 'Rendering...' : 'Edit / Extend'}</span>
              </button>
            </div>
          </form>
        )}

        {/* Session Render History */}
        {videoJobs.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-[#94A3B8]">
              <span className="font-medium">Session Renders ({videoJobs.length})</span>
              <span>Select a render to replay or branch</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
              {videoJobs.map((job) => (
                <button
                  key={job.id}
                  type="button"
                  onClick={() => setActiveJobId(job.id)}
                  className={`p-3 rounded-md border text-left transition-colors cursor-pointer ${
                    activeJob?.id === job.id
                      ? 'border-[#3B82F6] bg-[#181C24]'
                      : 'border-[#242A35] bg-[#12151B] hover:border-[#333C4B]'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] font-mono text-[#94A3B8] tabular-nums">
                    <span>
                      {job.aspectRatio} · {job.duration}
                    </span>
                    <span
                      className={
                        job.status === 'completed'
                          ? 'text-emerald-400'
                          : job.status === 'error'
                          ? 'text-red-400'
                          : 'text-[#60A5FA]'
                      }
                    >
                      {job.status}
                    </span>
                  </div>
                  <p className="text-xs text-[#E2E8F0] line-clamp-2 mt-1 leading-snug">
                    {job.prompt}
                  </p>
                  {job.parentJobId && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-[#64748B] mt-1">
                      <RefreshCw className="w-3 h-3" />
                      Follow-up turn
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
