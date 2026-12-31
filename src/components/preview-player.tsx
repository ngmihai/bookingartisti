"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

const MAX_SECONDS = 30;
const EVENT_NAME = "ba:preview";

function PlayIcon({ className = "size-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M8 5.5v13l11-6.5L8 5.5Z" />
    </svg>
  );
}

function StopIcon({ className = "size-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <rect x="6" y="6" width="12" height="12" rx="2" />
    </svg>
  );
}

function formatSeconds(value: number) {
  const safe = Math.max(0, Math.ceil(value));
  return `0:${String(safe).padStart(2, "0")}`;
}

export type PreviewRef = { id: string; kind: "audio_preview" | "video_preview" };

export function PreviewPlayer({
  preview,
  artistName,
  variant = "card",
}: {
  preview: PreviewRef;
  artistName: string;
  variant?: "card" | "profile";
}) {
  const t = useTranslations("Catalogue");
  const [playing, setPlaying] = useState(false);
  const [mountedSrc, setMountedSrc] = useState(false);
  const [durationCap, setDurationCap] = useState<number | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const mediaRef = useRef<HTMLAudioElement | HTMLVideoElement | null>(null);
  const src = `/api/v1/previews/${preview.id}`;
  const isVideo = preview.kind === "video_preview";

  function stopPlayback() {
    const el = mediaRef.current;
    if (el) {
      el.pause();
      try {
        el.currentTime = 0;
      } catch {
        // Ignore seek errors before metadata loads.
      }
    }
    setPlaying(false);
    setRemaining(null);
  }

  useEffect(() => {
    function handleOther(event: Event) {
      const custom = event as CustomEvent<string>;
      if (custom.detail !== preview.id) {
        stopPlayback();
      }
    }
    window.addEventListener(EVENT_NAME, handleOther);
    return () => {
      window.removeEventListener(EVENT_NAME, handleOther);
    };
  }, [preview.id]);

  useEffect(() => {
    if (!playing || !mountedSrc) return;
    const el = mediaRef.current;
    if (!el) return;
    void el.play().catch(() => {
      setPlaying(false);
      setRemaining(null);
    });
  }, [playing, mountedSrc]);

  function toggle() {
    if (playing) {
      stopPlayback();
      return;
    }
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: preview.id }));
    setRemaining(durationCap);
    if (!mountedSrc) {
      setMountedSrc(true);
    }
    setPlaying(true);
  }

  function handleLoadedMetadata(event: React.SyntheticEvent<HTMLAudioElement | HTMLVideoElement>) {
    const duration = event.currentTarget.duration;
    if (Number.isFinite(duration) && duration > 0) {
      const cap = Math.min(MAX_SECONDS, duration);
      setDurationCap(cap);
      setRemaining(Math.max(0, cap - event.currentTarget.currentTime));
    }
  }

  function handleTimeUpdate(event: React.SyntheticEvent<HTMLAudioElement | HTMLVideoElement>) {
    const el = event.currentTarget;
    const cap =
      Number.isFinite(el.duration) && el.duration > 0
        ? Math.min(MAX_SECONDS, el.duration)
        : durationCap ?? MAX_SECONDS;
    if (el.currentTime >= cap) {
      stopPlayback();
      return;
    }
    setRemaining(Math.max(0, cap - el.currentTime));
  }

  const label = playing
    ? t("stopPreviewFor", { name: artistName })
    : t("playPreviewFor", { name: artistName });

  const mediaElement = mountedSrc ? (
    isVideo ? (
      <video
        ref={(node) => {
          mediaRef.current = node;
        }}
        src={src}
        playsInline
        preload="none"
        onLoadedMetadata={handleLoadedMetadata}
        onTimeUpdate={handleTimeUpdate}
        onEnded={stopPlayback}
        onError={stopPlayback}
        className={
          variant === "card"
            ? playing
              ? "pointer-events-none absolute inset-0 z-[5] h-full w-full rounded-xl object-cover"
              : "hidden"
            : playing
              ? "mt-3 w-full max-w-md rounded-xl border border-rule bg-black"
              : "hidden"
        }
      />
    ) : (
      <audio
        ref={(node) => {
          mediaRef.current = node;
        }}
        src={src}
        preload="none"
        onLoadedMetadata={handleLoadedMetadata}
        onTimeUpdate={handleTimeUpdate}
        onEnded={stopPlayback}
        onError={stopPlayback}
      />
    )
  ) : null;

  const caption = playing
    ? remaining !== null ? formatSeconds(remaining) : t("stopPreview")
    : t("demo");

  if (variant === "profile") {
    return (
      <>
        <button type="button" onClick={toggle} aria-pressed={playing} aria-label={label}
          title={label} className="artist-listen">
          <span className="demo-symbol">
            {playing ? <StopIcon /> : <PlayIcon className="size-4" />}
          </span>
          <span className="tabular-nums">{caption}</span>
        </button>
        {mediaElement}
      </>
    );
  }

  return (
    <>
      {isVideo && mediaElement}
      <button
        type="button"
        onClick={toggle}
        aria-pressed={playing}
        aria-label={label}
        title={label}
        className={`absolute top-3 right-3 z-10 inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold shadow-md backdrop-blur-sm transition-colors ${
          playing
            ? "border-accent bg-accent text-[#161615]"
            : "border-white/25 bg-[#161615]/80 text-[#faf9f3] hover:bg-[#161615]"
        }`}
      >
        {playing ? <StopIcon className="size-3" /> : <PlayIcon className="size-3" />}
        <span className="tabular-nums">{caption}</span>
      </button>
      {!isVideo && mediaElement}
    </>
  );
}
