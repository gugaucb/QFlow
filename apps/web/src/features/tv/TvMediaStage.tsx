import { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  TvMediaDuckingController,
  TvMediaSource,
  YouTubePlayerLike,
} from '../../lib/tv-media-ducking.js';

interface WindowWithYT {
  YT?: {
    Player?: new (
      elementId: string,
      options: {
        events?: {
          onReady?: (event: { target: YouTubePlayerLike }) => void;
          onError?: () => void;
        };
      },
    ) => YouTubePlayerLike;
  };
}

export interface TvMediaStageProps {
  source: TvMediaSource;
  muted: boolean;
  duckingController: TvMediaDuckingController;
  onMediaError: () => void;
}

/**
 * Institutional video stage supporting HTML5 MP4/WebM (`crossorigin="anonymous"`
 * for Web Audio `GainNode` ducking) and best-effort `YT.Player` / IFrame `postMessage` embeds.
 * Any load/playback error silently notifies `onMediaError` to fall back to Fullscreen.
 */
export function TvMediaStage({
  source,
  muted,
  duckingController,
  onMediaError,
}: TvMediaStageProps) {
  const { t } = useTranslation('tv');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const iframeId = useId();

  const sourceKind = source.kind;
  const sourceKey = source.kind === 'youtube' ? source.embedUrl : source.src;

  useEffect(() => {
    if (sourceKind !== 'video') {
      duckingController.attachVideoElement(null);
      return;
    }
    const el = videoRef.current;
    duckingController.attachVideoElement(el);
    return () => {
      duckingController.attachVideoElement(null);
    };
  }, [sourceKind, sourceKey, duckingController]);

  useEffect(() => {
    if (sourceKind !== 'youtube') {
      duckingController.attachYouTubePlayer(null);
      duckingController.attachYouTubeIframe?.(null);
      return;
    }

    duckingController.attachYouTubeIframe?.(iframeRef.current);

    const win =
      typeof window !== 'undefined'
        ? (window as unknown as WindowWithYT)
        : undefined;
    const PlayerCtor = win?.YT?.Player;
    if (!PlayerCtor) {
      return () => {
        duckingController.attachYouTubeIframe?.(null);
      };
    }

    let player: YouTubePlayerLike | null = null;
    try {
      player = new PlayerCtor(iframeId, {
        events: {
          onReady: (event) => {
            duckingController.attachYouTubePlayer(event.target);
          },
          onError: () => {
            onMediaError();
          },
        },
      });
    } catch {
      // Best-effort YT.Player binding
    }

    return () => {
      duckingController.attachYouTubePlayer(null);
      duckingController.attachYouTubeIframe?.(null);
      try {
        player?.destroy?.();
      } catch {
        // Ignore cleanup failures
      }
    };
  }, [sourceKind, sourceKey, iframeId, duckingController, onMediaError]);

  if (source.kind === 'youtube') {
    return (
      <div
        data-testid="tv-media-youtube"
        className="relative h-full w-full bg-black"
      >
        <iframe
          ref={iframeRef}
          id={iframeId}
          src={source.embedUrl}
          title={t('media.institutionalTitle')}
          referrerPolicy="strict-origin-when-cross-origin"
          allow="autoplay; encrypted-media; picture-in-picture"
          allowFullScreen
          onError={onMediaError}
          className="h-full w-full border-0"
        />
      </div>
    );
  }

  return (
    <div className="relative h-full w-full bg-black">
      <video
        ref={videoRef}
        data-testid="tv-media-video"
        src={source.src}
        crossOrigin="anonymous"
        autoPlay
        loop
        playsInline
        muted={muted}
        onError={onMediaError}
        className="h-full w-full object-cover"
      />
    </div>
  );
}
