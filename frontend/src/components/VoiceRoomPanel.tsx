"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AudioWaveform,
  Check,
  Expand,
  HeadphoneOff,
  Headphones,
  LayoutGrid,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  MonitorOff,
  PanelBottom,
  PanelRight,
  PhoneOff,
  PictureInPicture2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Shrink,
  SlidersHorizontal,
  Sparkles,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  DisconnectReason,
  LocalAudioTrack,
  Room,
  RoomEvent,
  Track,
  type Participant,
} from "livekit-client";
import { api } from "@/lib/api";
import type { ChannelDTO, UserSummary } from "@/lib/types";
import { evaluateSpeechActivity, shapeEnvelopeBands, type VadSampleState } from "@/lib/voiceActivity";
import {
  OpenWorkVoiceDspProcessor,
  VOICE_DSP_PRESETS,
  applyVoicePreset,
  computeClarityStages,
  type VoiceDspLiveStats,
} from "@/lib/voiceDsp";
import {
  DEFAULT_VOICE_PREFS,
  loadVoicePrefs,
  playDiscordTone,
  saveVoicePrefs,
  type VoiceAudioPrefs,
  type VoiceAudioPresetId,
} from "@/lib/voiceSounds";
import { VoiceSpectrum } from "./VoiceSpectrum";
import { WorkspaceSideChat } from "./WorkspaceSideChat";

interface VoiceRoomPanelProps {
  channel: ChannelDTO;
  retrySignal?: number;
  sideChatChannels?: ChannelDTO[];
  currentUser?: UserSummary;
  canSendMessages?: boolean;
  workspaceSideChatOpen?: boolean;
  onToggleWorkspaceSideChat?: () => void;
  wsEvents?: {
    subscribe: (channelId: string) => void;
    sendTyping: (channelId: string) => void;
    stopTyping?: (channelId: string) => void;
    lastEvent: { type: string; channel_id?: string; payload?: unknown; seq: number } | null;
  };
  onStatusChange?: (status: "connecting" | "connected" | "error") => void;
  onSpeakingUsersChange?: (userIds: string[]) => void;
  onSpeakingSpectraChange?: (spectra: Record<string, number[]>) => void;
  onDisconnected: () => void;
}

type CallViewMode = "docked" | "mini" | "fullscreen";

// Serialize join->leave->rejoin calls per channel so quick retries or React StrictMode remounts
// never race `POST /voice-leave` after a newer `POST /voice-token`.
const pendingVoiceJoin: Record<string, Promise<unknown>> = {};
const pendingVoiceLeave: Record<string, Promise<void>> = {};

interface MediaTile {
  key: string;
  identity: string;
  name: string;
  source: Track.Source;
  track: Track;
  isLocal: boolean;
}

interface CallParticipant {
  identity: string;
  name: string;
  isLocal: boolean;
  micEnabled: boolean;
  camEnabled: boolean;
  screenEnabled: boolean;
}

function TrackVideo({
  track,
  muted,
  kind,
  className = "w-full h-full object-contain bg-black rounded-lg",
}: {
  track: Track;
  muted: boolean;
  kind: "camera" | "screen";
  className?: string;
}) {
  const elRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track]);

  return (
    <video
      ref={elRef}
      data-nexus-call-video={kind}
      autoPlay
      playsInline
      muted={muted}
      className={className}
    />
  );
}

function RemoteAudioSink({
  track,
  muted,
  volume,
  outputDeviceId,
}: {
  track: Track;
  muted: boolean;
  volume: number;
  outputDeviceId: string;
}) {
  const elRef = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track]);

  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    el.muted = muted;
    el.volume = Math.max(0, Math.min(1, volume));
  }, [muted, volume]);

  useEffect(() => {
    const el = elRef.current as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (!el || !outputDeviceId || typeof el.setSinkId !== "function") return;
    el.setSinkId(outputDeviceId).catch(() => {});
  }, [outputDeviceId]);

  return <audio ref={elRef} autoPlay muted={muted} />;
}

function leaveChannelServer(channelId: string): Promise<void> {
  const p = api
    .leaveVoice(channelId)
    .then(() => undefined)
    .catch(() => undefined)
    .finally(() => {
      if (pendingVoiceLeave[channelId] === p) {
        delete pendingVoiceLeave[channelId];
      }
    });
  pendingVoiceLeave[channelId] = p;
  return p;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function VoiceRoomPanel({
  channel,
  retrySignal = 0,
  sideChatChannels = [],
  currentUser,
  canSendMessages = true,
  workspaceSideChatOpen = false,
  onToggleWorkspaceSideChat,
  wsEvents,
  onStatusChange,
  onSpeakingUsersChange,
  onSpeakingSpectraChange,
  onDisconnected,
}: VoiceRoomPanelProps) {
  const roomRef = useRef<Room | null>(null);
  const onDisconnectedRef = useRef(onDisconnected);
  const onStatusChangeRef = useRef(onStatusChange);
  const onSpeakingUsersChangeRef = useRef(onSpeakingUsersChange);
  const onSpeakingSpectraChangeRef = useRef(onSpeakingSpectraChange);
  const joinedServerRef = useRef(false);
  const mediaBusyRef = useRef<{ cam: boolean; scr: boolean; mic: boolean; deaf: boolean }>({
    cam: false,
    scr: false,
    mic: false,
    deaf: false,
  });

  const fullscreenContainerRef = useRef<HTMLDivElement | null>(null);
  const menuWrapRef = useRef<HTMLDivElement | null>(null);
  const audioMenuWrapRef = useRef<HTMLDivElement | null>(null);
  const pipFallbackVideoRef = useRef<HTMLVideoElement | null>(null);
  const pipFallbackTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pipFallbackStreamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    onDisconnectedRef.current = onDisconnected;
  }, [onDisconnected]);

  useEffect(() => {
    onStatusChangeRef.current = onStatusChange;
  }, [onStatusChange]);

  useEffect(() => {
    onSpeakingUsersChangeRef.current = onSpeakingUsersChange;
  }, [onSpeakingUsersChange]);

  useEffect(() => {
    onSpeakingSpectraChangeRef.current = onSpeakingSpectraChange;
  }, [onSpeakingSpectraChange]);

  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<"connecting" | "connected" | "error">("connecting");
  const [errorMsg, setErrorMsg] = useState("");
  const [mediaNotice, setMediaNotice] = useState("");
  const [audioPlaybackBlocked, setAudioPlaybackBlocked] = useState(false);
  const [hangupBusy, setHangupBusy] = useState(false);
  const [canVideoScreen, setCanVideoScreen] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const wasMutedBeforeDeafenRef = useRef(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [screenOn, setScreenOn] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [screenBusy, setScreenBusy] = useState(false);

  const [expanded, setExpanded] = useState(true);
  const [viewMode, setViewMode] = useState<CallViewMode>("docked");
  const [showCallSideChat, setShowCallSideChat] = useState(false);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const [pipActive, setPipActive] = useState(false);
  const [browserFs, setBrowserFs] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  const [audioPrefs, setAudioPrefs] = useState<VoiceAudioPrefs>(() => loadVoicePrefs());
  const audioPrefsRef = useRef<VoiceAudioPrefs>(DEFAULT_VOICE_PREFS);
  useEffect(() => {
    audioPrefsRef.current = audioPrefs;
    saveVoicePrefs(audioPrefs);
  }, [audioPrefs]);

  const audioMenuOpenRef = useRef(false);
  useEffect(() => {
    audioMenuOpenRef.current = audioMenuOpen;
  }, [audioMenuOpen]);

  const micDspProcessorRef = useRef<OpenWorkVoiceDspProcessor | null>(null);
  const previewDspProcessorRef = useRef<OpenWorkVoiceDspProcessor | null>(null);
  const dspStatsLastTickRef = useRef(0);
  const [dspLiveStats, setDspLiveStats] = useState<VoiceDspLiveStats | null>(null);
  const [micTestActive, setMicTestActive] = useState(false);
  const micTestActiveRef = useRef(false);
  useEffect(() => {
    micTestActiveRef.current = micTestActive;
  }, [micTestActive]);
  const [micTestMode, setMicTestMode] = useState<"live" | "preview" | null>(null);
  const [micTestError, setMicTestError] = useState("");
  const micTestCleanupRef = useRef<(() => void) | null>(null);
  const micTestAudioRef = useRef<HTMLAudioElement | null>(null);

  const [devices, setDevices] = useState<{
    inputs: MediaDeviceInfo[];
    outputs: MediaDeviceInfo[];
    videos: MediaDeviceInfo[];
  }>({ inputs: [], outputs: [], videos: [] });

  const [miniSize, setMiniSize] = useState<{ width: number; height: number }>({
    width: 400,
    height: 290,
  });

  const [speakerLevels, setSpeakerLevels] = useState<Record<string, number>>({});
  const [speakerSpectra, setSpeakerSpectra] = useState<Record<string, number[]>>({});
  const [localInputLevel, setLocalInputLevel] = useState(0);
  const [participants, setParticipants] = useState<CallParticipant[]>([]);
  const [videoTiles, setVideoTiles] = useState<MediaTile[]>([]);
  const [audioTracks, setAudioTracks] = useState<{ key: string; identity: string; track: Track }[]>([]);

  const audioTracksRef = useRef(audioTracks);
  useEffect(() => {
    audioTracksRef.current = audioTracks;
  }, [audioTracks]);
  const micMutedRef = useRef(false);
  useEffect(() => {
    micMutedRef.current = micMuted;
  }, [micMuted]);
  const vadStateRef = useRef<Record<string, VadSampleState>>({});
  const lastReportedSpeakersRef = useRef<string>("");
  const prevMediaRef = useRef({ cam: false, scr: false });

  const syncDspProcessor = useCallback(async (room: Room | null, prefs: VoiceAudioPrefs) => {
    if (!room) return;
    const pub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
    const track = pub?.track;
    if (!(track instanceof LocalAudioTrack)) return;

    if (!prefs.dspEnabled) {
      if (track.getProcessor()) {
        await track.stopProcessor().catch(() => {});
      }
      micDspProcessorRef.current = null;
      if (micTestActiveRef.current && micTestAudioRef.current && !previewDspProcessorRef.current) {
        micTestAudioRef.current.srcObject = new MediaStream([track.mediaStreamTrack]);
        micTestAudioRef.current.play().catch(() => {});
      }
      return;
    }

    const existing = track.getProcessor();
    const activeDsp = micDspProcessorRef.current;
    if (existing && activeDsp && existing === activeDsp) {
      activeDsp.updatePrefs(prefs);
      return;
    }

    const processor = new OpenWorkVoiceDspProcessor(prefs);
    micDspProcessorRef.current = processor;
    try {
      await track.setProcessor(processor);
      if (micTestActiveRef.current && micTestAudioRef.current && !previewDspProcessorRef.current) {
        const nextTrack = processor.processedTrack ?? track.mediaStreamTrack;
        micTestAudioRef.current.srcObject = new MediaStream([nextTrack]);
        micTestAudioRef.current.play().catch(() => {});
      }
    } catch {
      if (micDspProcessorRef.current === processor) {
        micDspProcessorRef.current = null;
      }
    }
  }, []);

  const stopMicTest = useCallback(() => {
    micTestCleanupRef.current?.();
    micTestCleanupRef.current = null;
    previewDspProcessorRef.current = null;
    if (micTestAudioRef.current) {
      micTestAudioRef.current.pause();
      micTestAudioRef.current.srcObject = null;
    }
    setMicTestActive(false);
    setMicTestMode(null);
    setMicTestError("");
  }, []);

  useEffect(() => {
    previewDspProcessorRef.current?.updatePrefs(audioPrefs);
    if (status === "connected" && roomRef.current && !micMuted) {
      void syncDspProcessor(roomRef.current, audioPrefs);
    }
  }, [audioPrefs, status, micMuted, syncDspProcessor]);

  useEffect(() => {
    if (!audioMenuOpen && micTestActive) {
      stopMicTest();
    }
  }, [audioMenuOpen, micTestActive, stopMicTest]);

  useEffect(() => {
    return () => {
      stopMicTest();
    };
  }, [stopMicTest]);

  useEffect(() => {
    const el = micTestAudioRef.current as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (!el) return;
    el.volume = Math.max(0, Math.min(1, audioPrefs.outputVolume / 100));
    if (audioPrefs.outputDeviceId && typeof el.setSinkId === "function") {
      el.setSinkId(audioPrefs.outputDeviceId).catch(() => {});
    }
  }, [audioPrefs.outputDeviceId, audioPrefs.outputVolume]);

  const toggleMicTest = useCallback(async () => {
    if (micTestActive) {
      stopMicTest();
      return;
    }
    if (typeof window === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setMicTestError("Microphone loopback is unsupported in this browser.");
      return;
    }

    setMicTestError("");
    const prefs = audioPrefsRef.current;
    const room = roomRef.current;
    const livePub = status === "connected" && !micMuted ? room?.localParticipant.getTrackPublication(Track.Source.Microphone) : undefined;
    const liveTrack = livePub?.track;

    try {
      let cleanup = () => {};
      let monitorTrack: MediaStreamTrack | undefined;

      if (liveTrack instanceof LocalAudioTrack && liveTrack.mediaStreamTrack.readyState === "live") {
        const proc = liveTrack.getProcessor();
        const processed = proc && "processedTrack" in proc ? (proc.processedTrack as MediaStreamTrack | undefined) : undefined;
        monitorTrack = processed && processed.readyState === "live" ? processed : liveTrack.mediaStreamTrack;
      } else {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: prefs.inputDeviceId ? { exact: prefs.inputDeviceId } : undefined,
            noiseSuppression: prefs.noiseSuppression,
            echoCancellation: prefs.echoCancellation,
            autoGainControl: prefs.autoGainControl,
          },
        });
        const rawTrack = stream.getAudioTracks()[0];
        if (!rawTrack) {
          stream.getTracks().forEach((t) => t.stop());
          setMicTestError("No audio input track was returned by your microphone.");
          return;
        }
        const AudioCtx =
          window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const previewCtx = new AudioCtx();
          const previewProc = new OpenWorkVoiceDspProcessor(prefs);
          await previewProc.init({
            kind: Track.Kind.Audio,
            track: rawTrack,
            audioContext: previewCtx,
          });
          previewDspProcessorRef.current = previewProc;
          monitorTrack = previewProc.processedTrack ?? rawTrack;
          cleanup = () => {
            previewDspProcessorRef.current = null;
            void previewProc.destroy();
            stream.getTracks().forEach((t) => t.stop());
            previewCtx.close().catch(() => {});
          };
        } else {
          monitorTrack = rawTrack;
          cleanup = () => {
            stream.getTracks().forEach((t) => t.stop());
          };
        }
        setMicTestMode("preview");
      }

      if (liveTrack instanceof LocalAudioTrack && liveTrack.mediaStreamTrack.readyState === "live") {
        setMicTestMode("live");
      }

      if (!monitorTrack) {
        cleanup();
        setMicTestError("Microphone monitor stream could not start.");
        return;
      }

      const audioEl = micTestAudioRef.current as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
      if (!audioEl) {
        cleanup();
        return;
      }

      audioEl.srcObject = new MediaStream([monitorTrack]);
      audioEl.volume = Math.max(0, Math.min(1, prefs.outputVolume / 100));
      if (prefs.outputDeviceId && typeof audioEl.setSinkId === "function") {
        await audioEl.setSinkId(prefs.outputDeviceId).catch(() => {});
      }
      await audioEl.play();
      micTestCleanupRef.current = cleanup;
      setMicTestActive(true);
    } catch (err) {
      setMicTestError(err instanceof Error ? err.message : "Unable to start microphone monitor test.");
      setMicTestActive(false);
      setMicTestMode(null);
    }
  }, [micMuted, micTestActive, status, stopMicTest]);

  const refreshMediaDevices = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      setDevices({
        inputs: all.filter((d) => d.kind === "audioinput"),
        outputs: all.filter((d) => d.kind === "audiooutput"),
        videos: all.filter((d) => d.kind === "videoinput"),
      });
    } catch {
      // ignore permission-gated device enumeration failure
    }
  }, []);

  useEffect(() => {
    void refreshMediaDevices();
    if (typeof navigator !== "undefined" && navigator.mediaDevices?.addEventListener) {
      navigator.mediaDevices.addEventListener("devicechange", refreshMediaDevices);
      return () => navigator.mediaDevices.removeEventListener("devicechange", refreshMediaDevices);
    }
  }, [refreshMediaDevices]);

  const syncTracks = useCallback(
    (room: Room, notifyServer = false) => {
      const videos: MediaTile[] = [];
      const audios: { key: string; identity: string; track: Track }[] = [];
      const roster: CallParticipant[] = [];
      let localCam = false;
      let localScr = false;
      let localMic = false;

      const collect = (p: Participant, isLocal: boolean) => {
        let pMic = false;
        let pCam = false;
        let pScr = false;

        p.trackPublications.forEach((pub) => {
          const t = pub.track;
          const active = Boolean(t && !pub.isMuted && !t.isMuted);
          if (pub.source === Track.Source.Microphone && active) pMic = true;
          if (pub.source === Track.Source.Camera && active) pCam = true;
          if (pub.source === Track.Source.ScreenShare && active) pScr = true;

          if (!t) return;
          if (t.kind === Track.Kind.Video && active) {
            videos.push({
              key: `${p.identity}-${pub.trackSid || pub.source}`,
              identity: p.identity,
              name: p.name || p.identity,
              source: pub.source,
              track: t,
              isLocal,
            });
          } else if (!isLocal && t.kind === Track.Kind.Audio) {
            audios.push({ key: `${p.identity}-${pub.trackSid || pub.source}`, identity: p.identity, track: t });
          }
        });

        if (isLocal) {
          localMic = pMic;
          localCam = pCam;
          localScr = pScr;
        }
        roster.push({
          identity: p.identity,
          name: p.name || p.identity,
          isLocal,
          micEnabled: pMic,
          camEnabled: pCam,
          screenEnabled: pScr,
        });
      };

      collect(room.localParticipant, true);
      room.remoteParticipants.forEach((rp) => collect(rp, false));

      setParticipants(roster);
      setVideoTiles(videos);
      setAudioTracks(audios);
      setCameraOn(localCam);
      setScreenOn(localScr);
      if (localMic) setMicMuted(false);

      if (notifyServer && (prevMediaRef.current.cam !== localCam || prevMediaRef.current.scr !== localScr)) {
        prevMediaRef.current = { cam: localCam, scr: localScr };
        const micState = !localMic;
        api
          .updateVoiceState(channel.id, { mic_muted: micState, camera_on: localCam, screen_on: localScr })
          .catch(() => {});
      } else {
        prevMediaRef.current = { cam: localCam, scr: localScr };
      }
    },
    [channel.id]
  );

  // Real-time speech VAD analyser (time-domain RMS + 120Hz-3.6kHz vocal band + adaptive noise floor)
  // Triggers Discord-style active speaking rings strictly when voice is actually spoken.
  useEffect(() => {
    const room = roomRef.current;
    if (status !== "connected" || !room || typeof window === "undefined") {
      setSpeakerLevels({});
      setSpeakerSpectra({});
      setLocalInputLevel(0);
      vadStateRef.current = {};
      if (lastReportedSpeakersRef.current !== "") {
        lastReportedSpeakersRef.current = "";
        onSpeakingUsersChangeRef.current?.([]);
      }
      onSpeakingSpectraChangeRef.current?.({});
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    let ctx: AudioContext | null = null;
    if (AudioCtx) {
      try {
        ctx = new AudioCtx();
        if (ctx.state === "suspended") {
          ctx.resume().catch(() => {});
        }
      } catch {
        ctx = null;
      }
    }

    const nodes = new Map<
      string,
      {
        identity: string;
        streamTrackId: string;
        source: MediaStreamAudioSourceNode;
        analyser: AnalyserNode;
        timeBuf: Float32Array<ArrayBuffer>;
        freqBuf: Uint8Array<ArrayBuffer>;
      }
    >();

    const syncAnalyserNodes = () => {
      if (!ctx) return;
      const desired = new Map<string, { identity: string; mediaStreamTrack: MediaStreamTrack }>();
      const localMicPub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
      const localTrack = localMicPub?.track;
      const localProc = localTrack instanceof LocalAudioTrack ? localTrack.getProcessor() : undefined;
      const localStreamTrack =
        localProc &&
        "processedTrack" in localProc &&
        localProc.processedTrack &&
        (localProc.processedTrack as MediaStreamTrack).readyState === "live"
          ? (localProc.processedTrack as MediaStreamTrack)
          : localTrack?.mediaStreamTrack;
      if (
        !micMutedRef.current &&
        localStreamTrack &&
        localStreamTrack.readyState === "live" &&
        !localMicPub?.isMuted
      ) {
        desired.set(`local-${room.localParticipant.identity}`, {
          identity: room.localParticipant.identity,
          mediaStreamTrack: localStreamTrack,
        });
      }
      audioTracksRef.current.forEach((a) => {
        if (a.track.mediaStreamTrack && a.track.mediaStreamTrack.readyState === "live") {
          desired.set(a.key, {
            identity: a.identity,
            mediaStreamTrack: a.track.mediaStreamTrack,
          });
        }
      });

      for (const [key, node] of nodes.entries()) {
        const want = desired.get(key);
        if (!want || want.mediaStreamTrack.id !== node.streamTrackId) {
          node.source.disconnect();
          node.analyser.disconnect();
          nodes.delete(key);
        }
      }

      for (const [key, want] of desired.entries()) {
        if (!nodes.has(key)) {
          try {
            const source = ctx.createMediaStreamSource(new MediaStream([want.mediaStreamTrack]));
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 256;
            analyser.smoothingTimeConstant = 0.45;
            analyser.minDecibels = -68;
            analyser.maxDecibels = -18;
            source.connect(analyser);
            nodes.set(key, {
              identity: want.identity,
              streamTrackId: want.mediaStreamTrack.id,
              source,
              analyser,
              timeBuf: new Float32Array(new ArrayBuffer(analyser.fftSize * 4)),
              freqBuf: new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount)),
            });
          } catch {
            // ignore unusable track stream
          }
        }
      }
    };

    syncAnalyserNodes();
    const timer = setInterval(() => {
      syncAnalyserNodes();
      const now = Date.now();
      const prefs = audioPrefsRef.current;
      const manualGate = prefs.autoSensitivity ? null : prefs.manualSensitivity;
      const nextLevels: Record<string, number> = {};
      const nextSpectra: Record<string, number[]> = {};
      const speakingNow = new Set<string>();
      let measuredLocalInput = 0;

      if (ctx && ctx.state === "suspended" && !micMutedRef.current) {
        ctx.resume().catch(() => {});
      }

      const lkLevels = new Map<string, number>();
      const localIdentity = room.localParticipant.identity;
      const localMicPub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
      const localMicOpen = Boolean(!micMutedRef.current && localMicPub?.track && !localMicPub.isMuted);
      if (localMicOpen) {
        lkLevels.set(localIdentity, room.localParticipant.audioLevel || 0);
      }
      room.remoteParticipants.forEach((rp) => {
        const micPub = rp.getTrackPublication(Track.Source.Microphone);
        if (micPub && !micPub.isMuted) {
          lkLevels.set(rp.identity, rp.audioLevel || 0);
        }
      });

      for (const node of nodes.values()) {
        if (!lkLevels.has(node.identity)) continue;
        node.analyser.getFloatTimeDomainData(node.timeBuf);
        node.analyser.getByteFrequencyData(node.freqBuf);
        const vad = evaluateSpeechActivity(vadStateRef.current[node.identity], {
          timeSamples: node.timeBuf,
          freqBins: node.freqBuf,
          sampleRate: ctx?.sampleRate || 48000,
          fftSize: node.analyser.fftSize,
          now,
          livekitAudioLevel: lkLevels.get(node.identity) || 0,
          manualSensitivity: node.identity === localIdentity ? manualGate : null,
          bandCount: 8,
        });
        vadStateRef.current[node.identity] = vad;
        if (node.identity === localIdentity) {
          measuredLocalInput = Math.max(measuredLocalInput, vad.inputLevel);
        }
        if (vad.speaking) {
          speakingNow.add(node.identity);
          nextLevels[node.identity] = Math.max(nextLevels[node.identity] ?? 0, vad.level);
          nextSpectra[node.identity] = vad.bands;
        }
      }

      // Check participants without an active Web Audio analyser node using LiveKit audioLevel
      for (const [identity, lkLvl] of lkLevels.entries()) {
        if (speakingNow.has(identity)) continue;
        const hasNode = Array.from(nodes.values()).some((n) => n.identity === identity);
        if (hasNode) continue;
        const prevVad = vadStateRef.current[identity];
        const gate =
          identity === localIdentity && manualGate !== null
            ? manualGate
            : prevVad?.speaking
              ? 0.025
              : 0.045;
        const scaled = Math.min(1, Number((lkLvl * 2.2).toFixed(2)));
        if (identity === localIdentity) {
          measuredLocalInput = Math.max(measuredLocalInput, scaled);
        }
        if ((identity === localIdentity && manualGate !== null ? scaled : lkLvl) >= gate) {
          const lvl = Math.max(0.28, scaled);
          const bands = shapeEnvelopeBands(lvl, now, 8);
          const nextState: VadSampleState = {
            noiseFloor: prevVad?.noiseFloor ?? 0.006,
            speaking: true,
            holdUntil: now + 240,
            level: lvl,
            inputLevel: scaled,
            bands,
          };
          vadStateRef.current[identity] = nextState;
          speakingNow.add(identity);
          nextLevels[identity] = lvl;
          nextSpectra[identity] = bands;
        } else if (prevVad && prevVad.holdUntil > now) {
          const lvl = Math.max(0.18, Number((prevVad.level * 0.8).toFixed(2)));
          const bands = shapeEnvelopeBands(lvl, now, 8);
          vadStateRef.current[identity] = { ...prevVad, speaking: true, level: lvl, inputLevel: scaled, bands };
          speakingNow.add(identity);
          nextLevels[identity] = lvl;
          nextSpectra[identity] = bands;
        } else if (prevVad) {
          vadStateRef.current[identity] = {
            ...prevVad,
            speaking: false,
            holdUntil: 0,
            level: 0,
            inputLevel: scaled,
            bands: new Array<number>(8).fill(0),
          };
        }
      }

      // Immediately clear state for muted/absent participants
      for (const id of Object.keys(vadStateRef.current)) {
        if (!lkLevels.has(id)) {
          delete vadStateRef.current[id];
        }
      }

      setLocalInputLevel(localMicOpen ? measuredLocalInput : 0);
      setSpeakerLevels(nextLevels);
      setSpeakerSpectra(nextSpectra);

      if (audioMenuOpenRef.current && now - dspStatsLastTickRef.current >= 220) {
        dspStatsLastTickRef.current = now;
        setDspLiveStats(micDspProcessorRef.current ? micDspProcessorRef.current.getLiveStats() : null);
      }

      const sortedStr = Array.from(speakingNow).sort().join(",");
      if (sortedStr !== lastReportedSpeakersRef.current) {
        lastReportedSpeakersRef.current = sortedStr;
        onSpeakingUsersChangeRef.current?.(Array.from(speakingNow));
      }
      onSpeakingSpectraChangeRef.current?.(nextSpectra);
    }, 55);

    return () => {
      clearInterval(timer);
      for (const node of nodes.values()) {
        node.source.disconnect();
        node.analyser.disconnect();
      }
      nodes.clear();
      vadStateRef.current = {};
      ctx?.close().catch(() => {});
      if (lastReportedSpeakersRef.current !== "") {
        lastReportedSpeakersRef.current = "";
        onSpeakingUsersChangeRef.current?.([]);
      }
      onSpeakingSpectraChangeRef.current?.({});
    };
  }, [status]);

  // Close popovers on outside click
  useEffect(() => {
    if (!viewMenuOpen && !audioMenuOpen) return;
    function onDocDown(e: MouseEvent) {
      const target = e.target as Node;
      if (viewMenuOpen && menuWrapRef.current && !menuWrapRef.current.contains(target)) {
        setViewMenuOpen(false);
      }
      if (audioMenuOpen && audioMenuWrapRef.current && !audioMenuWrapRef.current.contains(target)) {
        setAudioMenuOpen(false);
      }
    }
    window.addEventListener("mousedown", onDocDown);
    return () => window.removeEventListener("mousedown", onDocDown);
  }, [viewMenuOpen, audioMenuOpen]);

  // Call duration timer while connected
  useEffect(() => {
    if (status !== "connected") {
      setElapsedSec(0);
      return;
    }
    const timer = setInterval(() => {
      setElapsedSec((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [status]);

  // Sync browser fullscreen & PiP state listeners
  useEffect(() => {
    function onFsChange() {
      setBrowserFs(Boolean(document.fullscreenElement));
    }
    function onPipLeave() {
      setPipActive(false);
      if (pipFallbackTimerRef.current) {
        clearInterval(pipFallbackTimerRef.current);
        pipFallbackTimerRef.current = null;
      }
      pipFallbackStreamRef.current?.getTracks().forEach((tr) => tr.stop());
      pipFallbackStreamRef.current = null;
    }
    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("leavepictureinpicture", onPipLeave);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      document.removeEventListener("leavepictureinpicture", onPipLeave);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let connectedOnce = false;
    let cleanupHandled = false;

    setStatus("connecting");
    onStatusChangeRef.current?.("connecting");
    setErrorMsg("");
    setMediaNotice("");
    setAudioPlaybackBlocked(false);
    setParticipants([]);
    setVideoTiles([]);
    setAudioTracks([]);
    setCameraOn(false);
    setScreenOn(false);
    prevMediaRef.current = { cam: false, scr: false };

    const room = new Room({ adaptiveStream: true, dynacast: true });
    roomRef.current = room;

    async function connectRoom() {
      try {
        await (pendingVoiceJoin[channel.id]?.catch(() => undefined) ?? Promise.resolve());
        if (cancelled) return;
        await (pendingVoiceLeave[channel.id] ?? Promise.resolve());
        if (cancelled) return;

        const joinReq = api.joinVoice(channel.id).finally(() => {
          if (pendingVoiceJoin[channel.id] === joinReq) {
            delete pendingVoiceJoin[channel.id];
          }
        });
        pendingVoiceJoin[channel.id] = joinReq;

        const join = await joinReq;
        if (cancelled) {
          void leaveChannelServer(channel.id);
          return;
        }
        joinedServerRef.current = true;
        setCanVideoScreen(join.can_video_screen);

        const refreshRoom = () => !cancelled && syncTracks(room);
        const refreshLocal = () => !cancelled && syncTracks(room, true);

        room.on(RoomEvent.TrackSubscribed, refreshRoom);
        room.on(RoomEvent.TrackUnsubscribed, refreshRoom);
        room.on(RoomEvent.TrackMuted, refreshLocal);
        room.on(RoomEvent.TrackUnmuted, refreshLocal);
        room.on(RoomEvent.LocalTrackPublished, refreshLocal);
        room.on(RoomEvent.LocalTrackUnpublished, refreshLocal);
        room.on(RoomEvent.ParticipantConnected, refreshRoom);
        room.on(RoomEvent.ParticipantDisconnected, refreshRoom);
        room.on(RoomEvent.AudioPlaybackStatusChanged, () => {
          if (!cancelled) {
            setAudioPlaybackBlocked(!room.canPlaybackAudio);
          }
        });
        room.on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
          if (cancelled || cleanupHandled) return;
          cleanupHandled = true;
          if (joinedServerRef.current) {
            joinedServerRef.current = false;
            void leaveChannelServer(channel.id);
          }
          if (reason === DisconnectReason.CLIENT_INITIATED) {
            onDisconnectedRef.current();
            return;
          }
          if (!connectedOnce) {
            return;
          }
          setParticipants([]);
          setVideoTiles([]);
          setAudioTracks([]);
          setCameraOn(false);
          setScreenOn(false);
          setStatus("error");
          onStatusChangeRef.current?.("error");
          if (reason === DisconnectReason.DUPLICATE_IDENTITY) {
            setErrorMsg("Disconnected because your account joined this voice room from another tab or device.");
          } else {
            setErrorMsg("Voice connection dropped unexpectedly. Click Retry to rejoin.");
          }
        });

        await room.connect(join.livekit_url, join.token);
        if (cancelled) {
          await room.disconnect().catch(() => {});
          return;
        }
        connectedOnce = true;

        await room.startAudio().catch(() => {});
        setAudioPlaybackBlocked(!room.canPlaybackAudio);

        try {
          const prefs = audioPrefsRef.current;
          await room.localParticipant.setMicrophoneEnabled(true, {
            deviceId: prefs.inputDeviceId || undefined,
            noiseSuppression: prefs.noiseSuppression,
            echoCancellation: prefs.echoCancellation,
            autoGainControl: prefs.autoGainControl,
          });
          await syncDspProcessor(room, prefs);
          setMicMuted(false);
          if (prefs.outputDeviceId) {
            await room.switchActiveDevice("audiooutput", prefs.outputDeviceId).catch(() => {});
          }
          void refreshMediaDevices();
          playDiscordTone("join", prefs.soundEffects);
        } catch (micErr) {
          setMicMuted(true);
          setMediaNotice(
            micErr instanceof Error
              ? `Microphone unavailable (${micErr.message}). You joined muted.`
              : "Microphone permission denied or unavailable. You joined muted."
          );
          api.updateVoiceState(channel.id, { mic_muted: true, camera_on: false, screen_on: false }).catch(() => {});
        }
        syncTracks(room);
        setStatus("connected");
        onStatusChangeRef.current?.("connected");
      } catch (err) {
        if (!cancelled) {
          if (joinedServerRef.current) {
            joinedServerRef.current = false;
            void leaveChannelServer(channel.id);
          }
          room.removeAllListeners();
          await room.disconnect().catch(() => {});
          setStatus("error");
          onStatusChangeRef.current?.("error");
          const msg = err instanceof Error ? err.message : "Failed to connect to voice server";
          setErrorMsg(`${msg} (Check LiveKit media server connectivity or click Retry.)`);
        }
      }
    }

    connectRoom();
    return () => {
      cancelled = true;
      cleanupHandled = true;
      if (roomRef.current === room) {
        roomRef.current = null;
      }
      room.removeAllListeners();
      room.disconnect().catch(() => {});
      if (document.pictureInPictureElement) {
        document.exitPictureInPicture().catch(() => {});
      }
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      if (pipFallbackTimerRef.current) {
        clearInterval(pipFallbackTimerRef.current);
        pipFallbackTimerRef.current = null;
      }
      pipFallbackStreamRef.current?.getTracks().forEach((tr) => tr.stop());
      pipFallbackStreamRef.current = null;
      if (joinedServerRef.current) {
        joinedServerRef.current = false;
        void leaveChannelServer(channel.id);
      }
      micDspProcessorRef.current = null;
      stopMicTest();
    };
  }, [channel.id, attempt, retrySignal, syncTracks, syncDspProcessor, stopMicTest]);

  async function toggleMic() {
    const room = roomRef.current;
    if (!room || status !== "connected" || mediaBusyRef.current.mic) return;
    mediaBusyRef.current.mic = true;
    const nextMuted = !micMuted;
    try {
      const prefs = audioPrefsRef.current;
      await room.localParticipant.setMicrophoneEnabled(!nextMuted, {
        deviceId: prefs.inputDeviceId || undefined,
        noiseSuppression: prefs.noiseSuppression,
        echoCancellation: prefs.echoCancellation,
        autoGainControl: prefs.autoGainControl,
      });
      if (!nextMuted) {
        await syncDspProcessor(room, prefs);
      } else {
        micDspProcessorRef.current = null;
      }
      setMicMuted(nextMuted);
      if (!nextMuted && deafened) {
        setDeafened(false);
      }
      playDiscordTone(nextMuted ? "mute" : "unmute", prefs.soundEffects);
      setMediaNotice("");
      syncTracks(room);
      api.updateVoiceState(channel.id, { mic_muted: nextMuted, camera_on: cameraOn, screen_on: screenOn }).catch(() => {});
    } catch (err) {
      setMicMuted(true);
      setMediaNotice(err instanceof Error ? err.message : "Unable to access microphone");
    } finally {
      mediaBusyRef.current.mic = false;
    }
  }

  async function toggleDeafen() {
    const room = roomRef.current;
    if (!room || status !== "connected" || mediaBusyRef.current.deaf) return;
    mediaBusyRef.current.deaf = true;
    const nextDeafened = !deafened;
    const prefs = audioPrefsRef.current;
    try {
      if (nextDeafened) {
        wasMutedBeforeDeafenRef.current = micMuted;
        setDeafened(true);
        if (!micMuted) {
          await room.localParticipant.setMicrophoneEnabled(false);
          setMicMuted(true);
          api.updateVoiceState(channel.id, { mic_muted: true, camera_on: cameraOn, screen_on: screenOn }).catch(() => {});
        }
        playDiscordTone("deafen", prefs.soundEffects);
      } else {
        setDeafened(false);
        if (!wasMutedBeforeDeafenRef.current) {
          await room.localParticipant.setMicrophoneEnabled(true, {
            deviceId: prefs.inputDeviceId || undefined,
            noiseSuppression: prefs.noiseSuppression,
            echoCancellation: prefs.echoCancellation,
            autoGainControl: prefs.autoGainControl,
          });
          await syncDspProcessor(room, prefs);
          setMicMuted(false);
          api.updateVoiceState(channel.id, { mic_muted: false, camera_on: cameraOn, screen_on: screenOn }).catch(() => {});
        }
        playDiscordTone("undeafen", prefs.soundEffects);
      }
      syncTracks(room);
    } catch (err) {
      setMediaNotice(err instanceof Error ? err.message : "Could not toggle audio deafen");
    } finally {
      mediaBusyRef.current.deaf = false;
    }
  }

  async function switchDevice(kind: "audioinput" | "audiooutput" | "videoinput", deviceId: string) {
    setAudioPrefs((prev) => ({
      ...prev,
      inputDeviceId: kind === "audioinput" ? deviceId : prev.inputDeviceId,
      outputDeviceId: kind === "audiooutput" ? deviceId : prev.outputDeviceId,
      videoDeviceId: kind === "videoinput" ? deviceId : prev.videoDeviceId,
    }));
    const room = roomRef.current;
    if (room && status === "connected" && deviceId) {
      await room.switchActiveDevice(kind, deviceId).catch((e) => {
        setMediaNotice(e instanceof Error ? e.message : `Could not switch ${kind}`);
      });
    }
  }

  async function updateAudioProcessing(patch: Partial<Pick<VoiceAudioPrefs, "noiseSuppression" | "echoCancellation" | "autoGainControl">>) {
    const next = { ...audioPrefs, ...patch };
    setAudioPrefs(next);
    const room = roomRef.current;
    const micTrack = room?.localParticipant.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack;
    if (micTrack && typeof micTrack.applyConstraints === "function") {
      await micTrack
        .applyConstraints({
          noiseSuppression: next.noiseSuppression,
          echoCancellation: next.echoCancellation,
          autoGainControl: next.autoGainControl,
        })
        .catch(() => {});
    }
  }

  async function toggleCamera() {
    const room = roomRef.current;
    if (!room || !canVideoScreen || status !== "connected" || mediaBusyRef.current.cam) return;
    mediaBusyRef.current.cam = true;
    setCameraBusy(true);
    const next = !cameraOn;
    try {
      if (next) {
        await room.localParticipant.setCameraEnabled(true);
        setMediaNotice("");
      } else {
        const pub = room.localParticipant.getTrackPublication(Track.Source.Camera);
        if (pub?.track) {
          await room.localParticipant.unpublishTrack(pub.track, true);
        } else {
          await room.localParticipant.setCameraEnabled(false);
        }
        setMediaNotice("");
      }
      syncTracks(room, true);
      const activeCam = Boolean(
        (() => {
          const p = room.localParticipant.getTrackPublication(Track.Source.Camera);
          return p?.track && !p.isMuted && !p.track.isMuted;
        })()
      );
      setCameraOn(activeCam);
      api
        .updateVoiceState(channel.id, { mic_muted: micMuted, camera_on: activeCam, screen_on: screenOn })
        .catch(() => {});
    } catch (err) {
      setCameraOn(false);
      setMediaNotice(err instanceof Error ? err.message : "Unable to access camera");
    } finally {
      mediaBusyRef.current.cam = false;
      setCameraBusy(false);
    }
  }

  async function toggleScreenShare() {
    const room = roomRef.current;
    if (!room || !canVideoScreen || status !== "connected" || mediaBusyRef.current.scr) return;
    mediaBusyRef.current.scr = true;
    setScreenBusy(true);
    const next = !screenOn;
    try {
      await room.localParticipant.setScreenShareEnabled(next, { audio: true });
      setMediaNotice("");
      syncTracks(room, true);
      const pub = room.localParticipant.getTrackPublication(Track.Source.ScreenShare);
      const activeScr = Boolean(pub?.track && !pub.isMuted && !pub.track.isMuted);
      setScreenOn(activeScr);
      api
        .updateVoiceState(channel.id, { mic_muted: micMuted, camera_on: cameraOn, screen_on: activeScr })
        .catch(() => {});
    } catch (err) {
      setMediaNotice(err instanceof Error ? err.message : "Screen share cancelled or unavailable");
    } finally {
      mediaBusyRef.current.scr = false;
      setScreenBusy(false);
    }
  }

  async function toggleBrowserFullscreen() {
    setViewMenuOpen(false);
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      if (viewMode !== "fullscreen") {
        setViewMode("fullscreen");
        requestAnimationFrame(() => {
          fullscreenContainerRef.current?.requestFullscreen?.().catch(() => {});
        });
      } else {
        await fullscreenContainerRef.current?.requestFullscreen?.();
      }
    } catch {
      setMediaNotice("Browser fullscreen request was blocked.");
    }
  }

  async function togglePictureInPicture() {
    setViewMenuOpen(false);
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        setPipActive(false);
        return;
      }
      if (!document.pictureInPictureEnabled) {
        setMediaNotice("Picture-in-Picture is not supported in this browser.");
        return;
      }
      const screenEl = document.querySelector<HTMLVideoElement>('video[data-nexus-call-video="screen"]');
      const camEl = document.querySelector<HTMLVideoElement>('video[data-nexus-call-video="camera"]');
      const targetVideo = screenEl || camEl;
      if (targetVideo && targetVideo.readyState >= 1) {
        await targetVideo.requestPictureInPicture();
        setPipActive(true);
        return;
      }

      // Voice-only fallback PiP via lightweight canvas stream
      const canvas = document.createElement("canvas");
      canvas.width = 480;
      canvas.height = 270;
      const ctx = canvas.getContext("2d");
      const draw = () => {
        if (!ctx) return;
        ctx.fillStyle = "#09090b";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.strokeStyle = "#3f3f46";
        ctx.lineWidth = 2;
        ctx.strokeRect(12, 12, canvas.width - 24, canvas.height - 24);
        ctx.fillStyle = "#10b981";
        ctx.beginPath();
        ctx.arc(38, 44, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#f4f4f5";
        ctx.font = "600 22px system-ui, sans-serif";
        ctx.fillText(channel.name, 56, 51);
        ctx.fillStyle = "#a1a1aa";
        ctx.font = "400 16px system-ui, sans-serif";
        ctx.fillText(`Connected (${participants.length || 1} in call)`, 32, 92);
        ctx.fillStyle = micMuted ? "#f87171" : "#34d399";
        ctx.fillText(micMuted ? "Microphone muted" : "Microphone live", 32, 126);
      };
      draw();
      if (pipFallbackTimerRef.current) clearInterval(pipFallbackTimerRef.current);
      pipFallbackTimerRef.current = setInterval(draw, 1000);
      const stream = canvas.captureStream(4);
      pipFallbackStreamRef.current = stream;
      const v = pipFallbackVideoRef.current;
      if (!v) return;
      v.srcObject = stream;
      await v.play();
      await v.requestPictureInPicture();
      setPipActive(true);
    } catch (err) {
      setMediaNotice(err instanceof Error ? err.message : "Could not enter Picture-in-Picture");
    }
  }

  function startMiniResize(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = miniSize.width;
    const startH = miniSize.height;

    const onMove = (ev: PointerEvent) => {
      const maxW = Math.min(760, window.innerWidth - 32);
      const maxH = Math.min(560, window.innerHeight - 32);
      const nextW = Math.max(280, Math.min(maxW, startW + (startX - ev.clientX)));
      const nextH = Math.max(210, Math.min(maxH, startH + (startY - ev.clientY)));
      setMiniSize({ width: Math.round(nextW), height: Math.round(nextH) });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  async function enableAudioPlayback() {
    const room = roomRef.current;
    if (!room) return;
    await room.startAudio().catch(() => {});
    setAudioPlaybackBlocked(!room.canPlaybackAudio);
  }

  function handleRetry() {
    setAttempt((n) => n + 1);
  }

  async function handleHangup() {
    setHangupBusy(true);
    playDiscordTone("leave", audioPrefsRef.current.soundEffects);
    const room = roomRef.current;
    roomRef.current = null;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture().catch(() => {});
      }
      if (document.fullscreenElement) {
        await document.exitFullscreen().catch(() => {});
      }
      room?.removeAllListeners();
      await room?.disconnect().catch(() => {});
      if (joinedServerRef.current) {
        joinedServerRef.current = false;
        await leaveChannelServer(channel.id);
      }
    } finally {
      onDisconnectedRef.current();
    }
  }

  const screenTile = videoTiles.find((t) => t.source === Track.Source.ScreenShare);
  const cameraTiles = videoTiles.filter((t) => t.source !== Track.Source.ScreenShare);

  const participantVideoTile = (identity: string) =>
    cameraTiles.find((t) => t.identity === identity);

  function renderViewMenu(align: "up" | "down") {
    return (
      <div className="relative" ref={menuWrapRef}>
        <button
          type="button"
          onClick={() => setViewMenuOpen((v) => !v)}
          title="Call Layout & View Options"
          className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-medium transition ${
            viewMenuOpen
              ? "bg-indigo-600 text-white"
              : "bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
          }`}
        >
          <LayoutGrid className="w-4 h-4" />
          <span className="hidden sm:inline">View</span>
        </button>

        {viewMenuOpen && (
          <div
            className={`absolute right-0 ${
              align === "up" ? "bottom-11" : "top-11"
            } z-[70] w-60 rounded-xl border border-zinc-700 bg-zinc-900/98 p-1.5 shadow-2xl space-y-0.5 text-xs backdrop-blur`}
          >
            <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Call Layout
            </div>
            <button
              type="button"
              onClick={() => {
                if (document.fullscreenElement) {
                  document.exitFullscreen().catch(() => {});
                }
                setViewMode("docked");
                setExpanded(true);
                setViewMenuOpen(false);
              }}
              className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-zinc-800 text-zinc-200"
            >
              <span className="inline-flex items-center gap-2">
                <PanelBottom className="w-3.5 h-3.5 text-zinc-400" /> Docked Bar
              </span>
              {viewMode === "docked" && <Check className="w-3.5 h-3.5 text-emerald-400" />}
            </button>
            <button
              type="button"
              onClick={() => {
                if (document.fullscreenElement) {
                  document.exitFullscreen().catch(() => {});
                }
                setViewMode("mini");
                setViewMenuOpen(false);
              }}
              className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-zinc-800 text-zinc-200"
            >
              <span className="inline-flex items-center gap-2">
                <PanelRight className="w-3.5 h-3.5 text-indigo-400" /> Side Mini-Player (Resizable)
              </span>
              {viewMode === "mini" && <Check className="w-3.5 h-3.5 text-emerald-400" />}
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode("fullscreen");
                setViewMenuOpen(false);
              }}
              className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-zinc-800 text-zinc-200"
            >
              <span className="inline-flex items-center gap-2">
                <Maximize2 className="w-3.5 h-3.5 text-emerald-400" /> Fullscreen Stage (Meet)
              </span>
              {viewMode === "fullscreen" && <Check className="w-3.5 h-3.5 text-emerald-400" />}
            </button>
            <div className="my-1 border-t border-zinc-800" />
            <button
              type="button"
              onClick={togglePictureInPicture}
              className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-zinc-800 text-zinc-200"
            >
              <span className="inline-flex items-center gap-2">
                <PictureInPicture2 className="w-3.5 h-3.5 text-amber-400" />{" "}
                {pipActive ? "Exit Picture-in-Picture" : "Picture-in-Picture"}
              </span>
              {pipActive && <Check className="w-3.5 h-3.5 text-emerald-400" />}
            </button>
            <button
              type="button"
              onClick={toggleBrowserFullscreen}
              className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-zinc-800 text-zinc-200"
            >
              <span className="inline-flex items-center gap-2">
                {browserFs ? (
                  <Shrink className="w-3.5 h-3.5 text-sky-400" />
                ) : (
                  <Expand className="w-3.5 h-3.5 text-sky-400" />
                )}
                {browserFs ? "Exit Browser Fullscreen" : "Browser Fullscreen"}
              </span>
            </button>
          </div>
        )}
      </div>
    );
  }

  function renderAudioMenu(align: "up" | "down") {
    const localIdentity = roomRef.current?.localParticipant.identity || "";
    const localBands = speakerSpectra[localIdentity] || [];
    const localSpeaking = localIdentity ? isParticipantSpeaking(localIdentity, !micMuted) : false;
    const clarityStages = computeClarityStages(audioPrefs);
    const selectAudioPreset = (presetId: VoiceAudioPresetId) => {
      setAudioPrefs((prev) => applyVoicePreset(prev, presetId));
    };

    return (
      <div className="relative" ref={audioMenuWrapRef}>
        <button
          type="button"
          onClick={() => {
            void refreshMediaDevices();
            setViewMenuOpen(false);
            setAudioMenuOpen((v) => !v);
          }}
          aria-expanded={audioMenuOpen}
          aria-label="Voice, Mic and Sound Settings"
          title="Voice, Mic & Sound Settings"
          className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
            audioMenuOpen
              ? "bg-indigo-600 text-white shadow-sm shadow-indigo-500/30"
              : "bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
          }`}
        >
          <SlidersHorizontal className="w-4 h-4" />
          <span
            className={`hidden sm:inline-block w-1.5 h-1.5 rounded-full ${
              audioPrefs.dspEnabled ? "bg-emerald-400" : "bg-zinc-500"
            }`}
            aria-hidden="true"
          />
        </button>

        {audioMenuOpen && (
          <div
            role="dialog"
            aria-label="Voice, Mic and Sound Settings"
            className={`absolute right-0 ${
              align === "up" ? "bottom-12" : "top-12"
            } z-[70] w-[376px] sm:w-[416px] max-w-[calc(100vw-1.5rem)] max-h-[min(75vh,620px)] flex flex-col overflow-hidden rounded-2xl border border-zinc-700/90 bg-zinc-950/98 shadow-2xl text-xs backdrop-blur-xl`}
          >
            {/* Header */}
            <div className="shrink-0 flex items-center justify-between gap-2 border-b border-zinc-800/90 bg-zinc-900/75 px-4 py-3">
              <div className="flex items-center gap-2 min-w-0">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-500/15 border border-indigo-400/30 text-indigo-300 shrink-0">
                  <AudioWaveform className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-sm text-zinc-100 truncate">Voice, Mic &amp; Sound</span>
                    <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300 whitespace-nowrap">
                      Web Audio DSP
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400 truncate">
                    Open-source voice clarity filters &amp; hardware routing
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setAudioPrefs((p) => ({ ...p, soundEffects: !p.soundEffects }))}
                  aria-pressed={audioPrefs.soundEffects}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                    audioPrefs.soundEffects
                      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/20"
                      : "border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Chimes: {audioPrefs.soundEffects ? "On" : "Off"}
                </button>
                <button
                  type="button"
                  onClick={() => setAudioMenuOpen(false)}
                  aria-label="Close audio settings"
                  className="rounded-lg p-1 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto ow-scroll-gutter p-4 space-y-4">
              {/* 1. Open-Source Clarity Profiles */}
              <section aria-labelledby="voice-dsp-presets-heading" className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span id="voice-dsp-presets-heading" className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                    Clarity Profile
                  </span>
                  <span className="text-[11px] text-zinc-400 truncate max-w-[230px]" title={clarityStages.join(" · ")}>
                    {clarityStages.join(" · ")}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {VOICE_DSP_PRESETS.map((preset) => {
                    const active = audioPrefs.audioPreset === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => selectAudioPreset(preset.id)}
                        aria-pressed={active}
                        className={`text-left rounded-xl border px-3 py-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                          active
                            ? "border-indigo-500/70 bg-indigo-500/15 text-zinc-100 shadow-sm shadow-indigo-950/50"
                            : "border-zinc-800 bg-zinc-900/70 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-900"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="font-semibold text-xs">{preset.label}</span>
                          {active && <Check className="w-3.5 h-3.5 text-indigo-300 shrink-0" />}
                        </div>
                        <p className="mt-0.5 text-[11px] text-zinc-400 leading-snug">{preset.tagline}</p>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* 2. Open-Source Filter & Clarity Chain */}
              <section className="rounded-xl border border-zinc-800/90 bg-zinc-900/55 p-3 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
                    <span className="text-xs font-semibold text-zinc-100">Open-Source Filters &amp; Clarity</span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setAudioPrefs((p) => ({
                        ...p,
                        dspEnabled: !p.dspEnabled,
                        audioPreset: !p.dspEnabled && p.audioPreset === "raw" ? "clarity" : p.audioPreset,
                      }))
                    }
                    aria-pressed={audioPrefs.dspEnabled}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-medium border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                      audioPrefs.dspEnabled
                        ? "border-cyan-500/50 bg-cyan-500/15 text-cyan-200"
                        : "border-zinc-700 bg-zinc-950 text-zinc-400"
                    }`}
                  >
                    {audioPrefs.dspEnabled ? "DSP On" : "DSP Off"}
                  </button>
                </div>

                {/* Vocal Clarity Boost Slider */}
                <div className={`space-y-1.5 transition-opacity ${audioPrefs.dspEnabled ? "opacity-100" : "opacity-50 pointer-events-none"}`}>
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="clarity-boost-range" className="flex items-center gap-2 text-[11px] font-medium text-zinc-200">
                      <input
                        id="clarity-boost-toggle"
                        type="checkbox"
                        checked={audioPrefs.clarityBoost}
                        onChange={(e) => setAudioPrefs((p) => ({ ...p, clarityBoost: e.target.checked }))}
                        className="rounded border-zinc-600 bg-zinc-950 accent-cyan-500"
                      />
                      <span>Vocal Clarity (+3 kHz Presence &amp; De-Mud)</span>
                    </label>
                    <span className="font-mono text-[11px] text-cyan-300 tabular-nums">
                      {audioPrefs.clarityBoost ? `+${audioPrefs.clarityGainDb.toFixed(1)} dB` : "Off"}
                    </span>
                  </div>
                  <input
                    id="clarity-boost-range"
                    type="range"
                    min={0}
                    max={60}
                    step={5}
                    disabled={!audioPrefs.dspEnabled || !audioPrefs.clarityBoost}
                    value={Math.round(audioPrefs.clarityGainDb * 10)}
                    onChange={(e) =>
                      setAudioPrefs((p) => ({ ...p, clarityGainDb: Number(e.target.value) / 10 }))
                    }
                    className="w-full accent-cyan-400 cursor-pointer disabled:opacity-40"
                  />
                  <p className="text-[10px] text-zinc-400">
                    Lifts speech consonant definition around 3 kHz while attenuating 240 Hz laptop resonance.
                  </p>
                </div>

                {/* Filter Toggle Rows */}
                <div className={`space-y-1.5 pt-1 border-t border-zinc-800/80 transition-opacity ${audioPrefs.dspEnabled ? "opacity-100" : "opacity-50 pointer-events-none"}`}>
                  {(
                    [
                      {
                        key: "highPassFilter",
                        title: "High-Pass Rumble Filter (85–100 Hz)",
                        desc: "Cuts fan hum, AC vibration & desk thump",
                      },
                      {
                        key: "compressorEnabled",
                        title: "Studio Dynamics Compressor",
                        desc: "Evens out quiet speech & limits loud bursts",
                      },
                      {
                        key: "noiseGateEnabled",
                        title: "Soft Noise Gate",
                        desc: "Drops background keyboard noise between words",
                      },
                    ] as const
                  ).map((item) => {
                    const checked = audioPrefs[item.key];
                    return (
                      <button
                        key={item.key}
                        type="button"
                        disabled={!audioPrefs.dspEnabled}
                        aria-pressed={checked}
                        onClick={() => setAudioPrefs((p) => ({ ...p, [item.key]: !p[item.key] }))}
                        className={`w-full flex items-center justify-between gap-2.5 rounded-lg border px-2.5 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                          checked
                            ? "border-emerald-500/40 bg-emerald-500/10 text-zinc-100"
                            : "border-zinc-800 bg-zinc-950/75 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-[11px]">{item.title}</div>
                          <div className="text-[10px] text-zinc-400 truncate">{item.desc}</div>
                        </div>
                        <span
                          className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                            checked
                              ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                              : "bg-zinc-900 text-zinc-400 border border-zinc-700"
                          }`}
                        >
                          {checked ? "Active" : "Off"}
                        </span>
                      </button>
                    );
                  })}

                  {audioPrefs.dspEnabled && audioPrefs.noiseGateEnabled && (
                    <div className="rounded-lg border border-zinc-800 bg-zinc-950/90 px-2.5 py-2 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <label htmlFor="noise-gate-threshold-range" className="text-zinc-300 font-medium">
                          Soft Gate Threshold
                        </label>
                        <div className="flex items-center gap-2">
                          {dspLiveStats?.active && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                dspLiveStats.gateOpen
                                  ? "bg-emerald-500/15 text-emerald-300"
                                  : "bg-zinc-800 text-zinc-400"
                              }`}
                            >
                              {dspLiveStats.gateOpen ? "Gate Open" : "Attenuated"}
                            </span>
                          )}
                          <span className="font-mono text-zinc-200 tabular-nums">{audioPrefs.noiseGateDb} dBFS</span>
                        </div>
                      </div>
                      <input
                        id="noise-gate-threshold-range"
                        type="range"
                        min={-65}
                        max={-25}
                        step={1}
                        value={audioPrefs.noiseGateDb}
                        onChange={(e) => setAudioPrefs((p) => ({ ...p, noiseGateDb: Number(e.target.value) }))}
                        className="w-full accent-emerald-400 cursor-pointer"
                      />
                    </div>
                  )}
                </div>
              </section>

              {/* 3. Live Mic Sensitivity, Spectrum & Self-Monitor */}
              <section className="space-y-2.5 pt-1 border-t border-zinc-800/80">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                    Mic Level &amp; Live Monitor
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setAudioPrefs((p) => ({ ...p, autoSensitivity: !p.autoSensitivity }))
                      }
                      aria-pressed={audioPrefs.autoSensitivity}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-medium border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                        audioPrefs.autoSensitivity
                          ? "border-indigo-500/50 bg-indigo-500/15 text-indigo-200"
                          : "border-zinc-700 bg-zinc-900 text-zinc-300"
                      }`}
                    >
                      {audioPrefs.autoSensitivity ? "Auto Gate" : "Manual Gate"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleMicTest()}
                      aria-pressed={micTestActive}
                      className={`rounded-md px-2.5 py-0.5 text-[11px] font-medium border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                        micTestActive
                          ? "border-amber-500/60 bg-amber-500/20 text-amber-200"
                          : "border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
                      }`}
                    >
                      {micTestActive ? "Stop Mic Test" : "Test Mic"}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/75 px-3 py-2.5">
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="relative h-2.5 rounded-full bg-zinc-800 overflow-hidden">
                      <div
                        className={`h-full transition-[width,background-color] duration-75 ${
                          localSpeaking ? "bg-emerald-400" : "bg-amber-400/70"
                        }`}
                        style={{ width: `${Math.min(100, Math.round(localInputLevel * 100))}%` }}
                      />
                      {!audioPrefs.autoSensitivity && (
                        <span
                          className="absolute inset-y-0 w-0.5 bg-white shadow"
                          style={{ left: `${Math.round(audioPrefs.manualSensitivity * 100)}%` }}
                        />
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className={localSpeaking ? "text-emerald-300 font-medium" : "text-zinc-400"}>
                        {micMuted
                          ? micTestActive
                            ? "Previewing filtered mic locally (room muted)"
                            : "Mic muted — use Test Mic to preview safely"
                          : localSpeaking
                            ? "Speaking cleanly (above VAD gate)"
                            : "Quiet / below speech gate"}
                      </span>
                      {dspLiveStats?.active && dspLiveStats.reductionDb > 0.2 && (
                        <span className="font-mono text-[10px] text-cyan-300 tabular-nums">
                          Limiter -{dspLiveStats.reductionDb} dB
                        </span>
                      )}
                    </div>
                  </div>
                  <VoiceSpectrum
                    bands={localBands}
                    active={localSpeaking}
                    bars={10}
                    heightPx={24}
                    showWhenIdle
                  />
                </div>

                {micTestActive && (
                  <p className="text-[11px] rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-amber-200">
                    {micTestMode === "live"
                      ? "Listening to your live outgoing voice stream. Use headphones to prevent speaker echo."
                      : "Previewing your mic locally through the open-source DSP filter chain without broadcasting."}
                  </p>
                )}

                {micTestError && (
                  <p className="text-[11px] rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-red-200">
                    {micTestError}
                  </p>
                )}

                {!audioPrefs.autoSensitivity && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <label htmlFor="manual-vad-threshold-range" className="text-zinc-300">
                        Manual Speech Ring Threshold
                      </label>
                      <span className="font-mono text-zinc-200 tabular-nums">
                        {Math.round(audioPrefs.manualSensitivity * 100)}%
                      </span>
                    </div>
                    <input
                      id="manual-vad-threshold-range"
                      type="range"
                      min={5}
                      max={85}
                      value={Math.round(audioPrefs.manualSensitivity * 100)}
                      onChange={(e) =>
                        setAudioPrefs((p) => ({
                          ...p,
                          manualSensitivity: Number(e.target.value) / 100,
                        }))
                      }
                      className="w-full accent-indigo-400 cursor-pointer"
                    />
                  </div>
                )}
              </section>

              {/* 4. Hardware Devices & Output Volume */}
              <section className="space-y-2.5 pt-2 border-t border-zinc-800/80">
                <span className="block text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                  Devices &amp; Speaker Level
                </span>

                <div className="space-y-2">
                  <div>
                    <label htmlFor="voice-input-device" className="block text-[11px] font-medium text-zinc-300 mb-1">
                      Input Microphone
                    </label>
                    <select
                      id="voice-input-device"
                      value={audioPrefs.inputDeviceId}
                      onChange={(e) => void switchDevice("audioinput", e.target.value)}
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-xs text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                    >
                      <option value="">System Default Mic</option>
                      {devices.inputs.map((d, i) => (
                        <option key={d.deviceId || i} value={d.deviceId}>
                          {d.label || `Microphone ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="voice-output-device" className="block text-[11px] font-medium text-zinc-300 mb-1">
                      Output Speaker / Headphones
                    </label>
                    <select
                      id="voice-output-device"
                      value={audioPrefs.outputDeviceId}
                      onChange={(e) => void switchDevice("audiooutput", e.target.value)}
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-xs text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                    >
                      <option value="">System Default Output</option>
                      {devices.outputs.map((d, i) => (
                        <option key={d.deviceId || i} value={d.deviceId}>
                          {d.label || `Output Device ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>

                  {canVideoScreen && devices.videos.length > 0 && (
                    <div>
                      <label htmlFor="voice-video-device" className="block text-[11px] font-medium text-zinc-300 mb-1">
                        Camera
                      </label>
                      <select
                        id="voice-video-device"
                        value={audioPrefs.videoDeviceId}
                        onChange={(e) => void switchDevice("videoinput", e.target.value)}
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-xs text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                      >
                        <option value="">Default Camera</option>
                        {devices.videos.map((d, i) => (
                          <option key={d.deviceId || i} value={d.deviceId}>
                            {d.label || `Camera ${i + 1}`}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <label htmlFor="voice-output-volume-range" className="inline-flex items-center gap-1.5 font-medium text-zinc-300">
                      {audioPrefs.outputVolume === 0 ? (
                        <VolumeX className="w-3.5 h-3.5 text-zinc-400" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5 text-zinc-300" />
                      )}
                      <span>Output Volume</span>
                    </label>
                    <span className="font-mono text-zinc-200 tabular-nums">{audioPrefs.outputVolume}%</span>
                  </div>
                  <input
                    id="voice-output-volume-range"
                    type="range"
                    min={0}
                    max={100}
                    value={audioPrefs.outputVolume}
                    onChange={(e) =>
                      setAudioPrefs((p) => ({ ...p, outputVolume: Number(e.target.value) }))
                    }
                    className="w-full accent-indigo-400 cursor-pointer"
                  />
                </div>
              </section>

              {/* 5. Hardware WebRTC Processing & Reset */}
              <section className="space-y-2.5 pt-2 border-t border-zinc-800/80">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    Browser WebRTC Capture
                  </span>
                  <button
                    type="button"
                    onClick={() => setAudioPrefs({ ...DEFAULT_VOICE_PREFS })}
                    className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded px-1.5 py-0.5"
                  >
                    <RotateCcw className="w-3 h-3" /> Reset
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ["noiseSuppression", "Noise Sup.", "RNNoise/NS"],
                      ["echoCancellation", "Echo Cancel", "AEC"],
                      ["autoGainControl", "Auto Gain", "AGC"],
                    ] as const
                  ).map(([key, label, sub]) => {
                    const enabled = audioPrefs[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={enabled}
                        onClick={() => void updateAudioProcessing({ [key]: !enabled })}
                        className={`rounded-xl border px-2 py-2 text-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                          enabled
                            ? "border-emerald-500/45 bg-emerald-500/12 text-emerald-100"
                            : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        <div className="flex items-center justify-center gap-1.5 text-[11px] font-medium">
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${enabled ? "bg-emerald-400" : "bg-zinc-600"}`}
                            aria-hidden="true"
                          />
                          <span>{label}</span>
                        </div>
                        <div className="mt-0.5 text-[10px] text-zinc-400">{sub}</div>
                      </button>
                    );
                  })}
                </div>
              </section>
            </div>
          </div>
        )}
      </div>
    );
  }

  function renderControlsBar(compact = false, menuAlign: "up" | "down" = "up") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {audioPlaybackBlocked && status === "connected" && (
          <button
            type="button"
            onClick={enableAudioPlayback}
            className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-xs font-medium text-amber-200"
          >
            <VolumeX className="w-4 h-4" /> Enable Audio
          </button>
        )}

        {status === "error" && (
          <button
            type="button"
            onClick={handleRetry}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white"
          >
            <RefreshCw className="w-4 h-4" /> Retry
          </button>
        )}

        <button
          type="button"
          disabled={status !== "connected"}
          onClick={toggleMic}
          aria-label={micMuted ? "Unmute Mic" : "Mute Mic"}
          title={micMuted ? "Unmute Mic" : "Mute Mic"}
          className={`p-2 rounded-lg text-xs transition disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
            micMuted ? "bg-red-500/20 text-red-300" : "bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
          }`}
        >
          {micMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
        </button>

        <button
          type="button"
          disabled={status !== "connected"}
          onClick={toggleDeafen}
          aria-label={deafened ? "Undeafen" : "Deafen (Mute Incoming + Mic)"}
          title={deafened ? "Undeafen Audio" : "Deafen"}
          className={`p-2 rounded-lg text-xs transition disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 ${
            deafened ? "bg-red-500/20 text-red-300" : "bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
          }`}
        >
          {deafened ? <HeadphoneOff className="w-4 h-4" /> : <Headphones className="w-4 h-4" />}
        </button>

        {renderAudioMenu(menuAlign)}

        {canVideoScreen && (
          <>
            <button
              type="button"
              disabled={status !== "connected" || cameraBusy}
              onClick={toggleCamera}
              aria-pressed={cameraOn}
              title={cameraOn ? "Turn Camera Off" : "Turn Camera On"}
              className={`p-2.5 rounded-xl text-[13px] transition disabled:opacity-40 disabled:cursor-not-allowed ${
                cameraOn ? "bg-white text-zinc-950 font-semibold" : "bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
              }`}
            >
              {cameraOn ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
            </button>
            <button
              type="button"
              disabled={status !== "connected" || screenBusy}
              onClick={toggleScreenShare}
              aria-pressed={screenOn}
              title={screenOn ? "Stop Screen Share" : "Share Screen"}
              className={`inline-flex items-center gap-1.5 ${compact ? "p-2.5" : "px-3.5 py-2.5"} rounded-xl text-[13px] font-medium transition disabled:opacity-40 disabled:cursor-not-allowed ${
                screenOn ? "bg-emerald-500 text-zinc-950 font-semibold" : "bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
              }`}
            >
              {screenOn ? <MonitorOff className="w-4 h-4" /> : <Monitor className="w-4 h-4" />}
              {!compact && <span className="hidden sm:inline">{screenOn ? "Sharing" : "Share Screen"}</span>}
            </button>
          </>
        )}

        {renderViewMenu(menuAlign)}

        {currentUser && wsEvents && sideChatChannels.some((c) => c.kind === "text" || c.kind === "git_feed") && (
          <button
            type="button"
            onClick={() => {
              if (viewMode === "fullscreen") setShowCallSideChat((v) => !v);
              else onToggleWorkspaceSideChat?.();
            }}
            title="Show Text Chat in Side"
            className={`inline-flex items-center gap-1.5 ${compact ? "p-2.5" : "px-3 py-2.5"} rounded-xl text-[13px] transition ${
              (viewMode === "fullscreen" ? showCallSideChat : workspaceSideChatOpen)
                ? "bg-white text-zinc-950 font-semibold"
                : "bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            {!compact && <span className="hidden lg:inline">Chat</span>}
          </button>
        )}

        {viewMode === "docked" && (videoTiles.length > 0 || status === "error") && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            title="Toggle Video Stage"
            className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300"
          >
            {expanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        )}

        <button
          type="button"
          disabled={hangupBusy}
          onClick={handleHangup}
          title="Leave Call"
          className={`inline-flex items-center gap-1.5 ${compact ? "px-3 py-2.5" : "px-3.5 py-2.5"} rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-[13px] font-semibold text-white`}
        >
          <PhoneOff className="w-4 h-4" />
          {!compact && <span>Leave</span>}
        </button>
      </div>
    );
  }

  function renderErrorAndNotice() {
    return (
      <>
        {status === "error" && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-3">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={handleRetry}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 px-2.5 py-1 text-xs font-medium text-amber-100 shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Retry
            </button>
          </div>
        )}
        {mediaNotice && status !== "error" && (
          <div className="rounded-xl border border-zinc-700 bg-zinc-900 p-2.5 text-xs text-zinc-300 flex items-center justify-between gap-2">
            <span>{mediaNotice}</span>
            <button
              type="button"
              onClick={() => setMediaNotice("")}
              className="text-[11px] text-zinc-400 hover:text-white shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}
      </>
    );
  }

  const isParticipantSpeaking = (identity: string, micEnabled: boolean) => {
    if (!micEnabled) return false;
    return (speakerLevels[identity] ?? 0) >= 0.16;
  };

  function renderParticipantCard(p: CallParticipant, large = false) {
    const camTile = participantVideoTile(p.identity);
    const bands = speakerSpectra[p.identity] || [];
    const speaking = isParticipantSpeaking(p.identity, p.micEnabled);
    return (
      <div
        key={p.identity}
        className={`relative rounded-2xl border border-zinc-800 overflow-hidden bg-zinc-900 flex flex-col justify-between transition-colors duration-150 ${
          large ? "h-full min-h-[220px]" : "h-36"
        }`}
      >
        {camTile ? (
          <TrackVideo
            track={camTile.track}
            muted={camTile.isLocal}
            kind="camera"
            className="w-full h-full object-cover bg-black"
          />
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 p-4 bg-gradient-to-b from-zinc-900 to-zinc-950">
            <div
              className={`${large ? "w-16 h-16 text-lg" : "w-11 h-11 text-xs"} rounded-full flex items-center justify-center font-semibold transition-colors duration-150 ${
                speaking
                  ? "bg-cyan-500/20 border-2 border-cyan-400 text-cyan-100"
                  : "bg-zinc-800/90 border border-zinc-700 text-zinc-200"
              }`}
            >
              {p.name.slice(0, 2).toUpperCase()}
            </div>
            {speaking && <VoiceSpectrum bands={bands} active bars={large ? 10 : 7} heightPx={large ? 22 : 16} />}
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 px-3 py-1.5 bg-gradient-to-t from-black/85 via-black/45 to-transparent flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-[11px] truncate">
            {speaking && <VoiceSpectrum bands={bands} active bars={6} heightPx={12} />}
            <span className={`truncate transition-colors ${speaking ? "font-semibold text-cyan-300" : "font-medium text-emerald-400"}`}>
              {p.name} {p.isLocal ? "(You)" : ""}
            </span>
          </span>
          <span className="inline-flex items-center gap-1 shrink-0 text-zinc-300">
            {p.screenEnabled && <Monitor className="w-3 h-3 text-emerald-400" />}
            {p.camEnabled ? (
              <Video className="w-3 h-3 text-indigo-400" />
            ) : (
              <VideoOff className="w-3 h-3 text-zinc-500" />
            )}
            {p.micEnabled ? (
              <Mic className={`w-3 h-3 ${speaking ? "text-cyan-300" : "text-zinc-400"}`} />
            ) : (
              <MicOff className="w-3 h-3 text-red-400" />
            )}
          </span>
        </div>
      </div>
    );
  }

  return (
    <>
      {audioTracks.map((a) => (
        <RemoteAudioSink
          key={a.key}
          track={a.track}
          muted={deafened}
          volume={audioPrefs.outputVolume / 100}
          outputDeviceId={audioPrefs.outputDeviceId}
        />
      ))}
      <video ref={pipFallbackVideoRef} muted playsInline className="hidden" />
      <audio ref={micTestAudioRef} playsInline className="hidden" />

      {/* Google Meet / Microsoft Teams Fullscreen Stage */}
      {viewMode === "fullscreen" && (
        <div
          ref={fullscreenContainerRef}
          className="fixed inset-0 z-50 bg-zinc-950 flex flex-col text-zinc-100"
        >
          {/* Meeting Header */}
          <header className="px-5 py-3 border-b border-zinc-800/80 bg-zinc-900/70 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  status === "connected"
                    ? "bg-emerald-500"
                    : status === "connecting"
                      ? "bg-amber-400 animate-pulse"
                      : "bg-red-500"
                }`}
              />
              <Volume2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate">{channel.name}</p>
                <p className="text-[11px] text-zinc-400">
                  {status === "connected"
                    ? `Live · ${formatDuration(elapsedSec)}`
                    : status === "connecting"
                      ? "Connecting..."
                      : "Connection offline"}
                </p>
              </div>
              <span className="ml-2 inline-flex items-center gap-1 rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-0.5 text-[11px] text-zinc-300">
                <Users className="w-3 h-3 text-indigo-400" />
                {participants.length || 1}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
                  setViewMode("mini");
                }}
                title="Switch to Resizable Side Mini-Player"
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1.5 text-xs text-zinc-200"
              >
                <PanelRight className="w-3.5 h-3.5 text-indigo-400" />
                <span className="hidden sm:inline">Mini Player</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
                  setViewMode("docked");
                }}
                title="Minimize to Bottom Bar"
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1.5 text-xs text-zinc-200"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Exit Stage</span>
              </button>
            </div>
          </header>

          {/* Main Meet/Teams Grid + Screen Share Stage + Optional Discord Call Side Chat */}
          <div className="flex-1 min-h-0 flex overflow-hidden">
          <div className="flex-1 min-w-0 p-4 flex flex-col gap-3 overflow-hidden">
            {renderErrorAndNotice()}

            {screenTile ? (
              <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-4">
                <div className="flex-1 min-h-0 rounded-2xl border border-indigo-500/40 bg-black p-2 flex flex-col gap-2">
                  <div className="flex items-center justify-between px-2 text-xs text-indigo-300">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <Monitor className="w-3.5 h-3.5" /> {screenTile.name} is sharing screen
                    </span>
                  </div>
                  <div className="flex-1 min-h-0">
                    <TrackVideo
                      track={screenTile.track}
                      muted={screenTile.isLocal}
                      kind="screen"
                      className="w-full h-full object-contain bg-black rounded-xl"
                    />
                  </div>
                </div>
                <div className="lg:w-64 shrink-0 grid grid-cols-2 lg:grid-cols-1 gap-3 overflow-y-auto">
                  {participants.map((p) => renderParticipantCard(p, false))}
                </div>
              </div>
            ) : (
              <div
                className={`flex-1 min-h-0 grid gap-4 overflow-y-auto items-stretch ${
                  participants.length <= 1
                    ? "grid-cols-1 max-w-3xl w-full mx-auto"
                    : participants.length === 2
                      ? "grid-cols-1 md:grid-cols-2"
                      : participants.length <= 4
                        ? "grid-cols-1 sm:grid-cols-2"
                        : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
                }`}
              >
                {participants.length > 0 ? (
                  participants.map((p) => renderParticipantCard(p, true))
                ) : (
                  <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 flex items-center justify-center text-sm text-zinc-400">
                    {status === "connecting" ? "Connecting to room..." : "No active stream"}
                  </div>
                )}
              </div>
            )}
          </div>
          {showCallSideChat && currentUser && wsEvents && (
            <WorkspaceSideChat
              channels={sideChatChannels}
              currentUser={currentUser}
              canSendMessages={canSendMessages}
              onClose={() => setShowCallSideChat(false)}
              wsEvents={wsEvents}
              title="Voice Side Chat"
            />
          )}
          </div>

          {/* Centered Meet Controls Bar */}
          <footer className="px-5 py-3.5 border-t border-zinc-800/80 bg-zinc-900/80 flex items-center justify-center">
            {renderControlsBar(false, "up")}
          </footer>
        </div>
      )}

      {/* YouTube-Style Resizable Floating Side Mini-Player */}
      {viewMode === "mini" && (
        <div
          style={{ width: `${miniSize.width}px`, height: `${miniSize.height}px` }}
          className="fixed right-4 bottom-4 z-40 rounded-2xl border border-zinc-700/90 bg-zinc-950/95 shadow-2xl flex flex-col overflow-visible backdrop-blur"
        >
          {/* Corner Resize Handle (Top-Left) */}
          <div
            onPointerDown={startMiniResize}
            title="Drag to resize call window"
            className="absolute left-0 top-0 z-20 w-5 h-5 cursor-nwse-resize flex items-start justify-start p-1 text-zinc-400 hover:text-white"
          >
            <span className="w-2.5 h-2.5 border-t-2 border-l-2 border-current rounded-tl-sm" />
          </div>

          {/* Mini-Player Top Bar */}
          <div className="pl-6 pr-2.5 py-2 border-b border-zinc-800 bg-zinc-900/90 rounded-t-2xl flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  status === "connected"
                    ? "bg-emerald-500"
                    : status === "connecting"
                      ? "bg-amber-400 animate-pulse"
                      : "bg-red-500"
                }`}
              />
              <span className="text-xs font-semibold text-zinc-100 truncate">{channel.name}</span>
              {status === "connected" && (
                <span className="text-[10px] text-zinc-400 shrink-0">{formatDuration(elapsedSec)}</span>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setMiniSize({ width: 320, height: 220 })}
                title="Small size"
                className="px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-[10px] text-zinc-300"
              >
                S
              </button>
              <button
                type="button"
                onClick={() => setMiniSize({ width: 440, height: 310 })}
                title="Medium size"
                className="px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-[10px] text-zinc-300"
              >
                M
              </button>
              <button
                type="button"
                onClick={() => setMiniSize({ width: 600, height: 420 })}
                title="Large size"
                className="px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-[10px] text-zinc-300"
              >
                L
              </button>
              <button
                type="button"
                onClick={() => setViewMode("fullscreen")}
                title="Expand to Meet Fullscreen"
                className="p-1 rounded hover:bg-zinc-800 text-zinc-300"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Mini-Player Stage */}
          <div className="flex-1 min-h-0 p-2 bg-black/60 flex flex-col gap-2 overflow-hidden">
            {renderErrorAndNotice()}
            {screenTile ? (
              <div className="flex-1 min-h-0 rounded-xl overflow-hidden bg-black">
                <TrackVideo
                  track={screenTile.track}
                  muted={screenTile.isLocal}
                  kind="screen"
                  className="w-full h-full object-contain"
                />
              </div>
            ) : cameraTiles.length > 0 ? (
              <div
                className={`flex-1 min-h-0 grid gap-1.5 ${
                  cameraTiles.length === 1 ? "grid-cols-1" : "grid-cols-2"
                }`}
              >
                {cameraTiles.map((tile) => {
                  const pInfo = participants.find((x) => x.identity === tile.identity);
                  const speaking = isParticipantSpeaking(tile.identity, pInfo?.micEnabled ?? !micMuted);
                  const bands = speakerSpectra[tile.identity] || [];
                  return (
                    <div
                      key={tile.key}
                      className="relative rounded-xl overflow-hidden bg-black h-full border border-zinc-800"
                    >
                      <TrackVideo
                        track={tile.track}
                        muted={tile.isLocal}
                        kind="camera"
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute left-2 bottom-1.5 inline-flex items-center gap-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[10px] max-w-[90%]">
                        {speaking && <VoiceSpectrum bands={bands} active bars={5} heightPx={11} />}
                        <span className={`truncate transition-colors ${speaking ? "font-semibold text-cyan-300" : "font-medium text-emerald-400"}`}>
                          {tile.name}
                        </span>
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex-1 min-h-0 flex items-center justify-center gap-2 flex-wrap p-2 overflow-y-auto">
                {participants.map((p) => {
                  const speaking = isParticipantSpeaking(p.identity, p.micEnabled);
                  const bands = speakerSpectra[p.identity] || [];
                  return (
                    <div
                      key={p.identity}
                      className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-200 transition-colors"
                    >
                      <span
                        className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-semibold transition-colors ${
                          speaking
                            ? "bg-cyan-500/20 ring-1 ring-cyan-400 text-cyan-200"
                            : "bg-zinc-800 text-zinc-200"
                        }`}
                      >
                        {p.name.slice(0, 2).toUpperCase()}
                      </span>
                      <span
                        className={`truncate max-w-[110px] transition-colors ${
                          speaking ? "font-semibold text-cyan-300" : "font-medium text-emerald-400"
                        }`}
                      >
                        {p.name}
                      </span>
                      {speaking ? (
                        <VoiceSpectrum bands={bands} active bars={5} heightPx={12} />
                      ) : p.micEnabled ? (
                        <Mic className="w-3 h-3 text-zinc-400" />
                      ) : (
                        <MicOff className="w-3 h-3 text-red-400" />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Mini-Player Compact Footer Controls */}
          <div className="px-2.5 py-2 border-t border-zinc-800 bg-zinc-900/90 rounded-b-2xl flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
              <Users className="w-3.5 h-3.5" /> {participants.length || 1}
            </span>
            {renderControlsBar(true, "up")}
          </div>
        </div>
      )}

      {/* Default Docked Discord-Style Bottom Bar & Expandable Stage */}
      {viewMode === "docked" && (
        <div className="border-t border-zinc-800 bg-zinc-900/95">
          {expanded && (videoTiles.length > 0 || status === "error" || Boolean(mediaNotice)) && (
            <div className="p-4 border-b border-zinc-800 space-y-3 bg-zinc-950/90 max-h-[55vh] overflow-y-auto">
              {renderErrorAndNotice()}

              {screenTile && (
                <div className="rounded-xl border border-indigo-500/50 bg-black p-2 space-y-1.5">
                  <div className="flex items-center justify-between px-2 text-xs text-indigo-300">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <Monitor className="w-3.5 h-3.5" /> {screenTile.name} is sharing screen
                    </span>
                    <button
                      type="button"
                      onClick={() => setViewMode("fullscreen")}
                      className="inline-flex items-center gap-1 text-[11px] text-indigo-300 hover:text-white"
                    >
                      <Maximize2 className="w-3 h-3" /> Fullscreen
                    </button>
                  </div>
                  <div className="h-72">
                    <TrackVideo track={screenTile.track} muted={screenTile.isLocal} kind="screen" />
                  </div>
                </div>
              )}

              {cameraTiles.length > 0 && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {cameraTiles.map((tile) => {
                    const pInfo = participants.find((x) => x.identity === tile.identity);
                    const speaking = isParticipantSpeaking(tile.identity, pInfo?.micEnabled ?? !micMuted);
                    const bands = speakerSpectra[tile.identity] || [];
                    return (
                      <div
                        key={tile.key}
                        className="rounded-xl border border-zinc-800 p-1.5 bg-zinc-900 space-y-1"
                      >
                        <div className="h-36">
                          <TrackVideo track={tile.track} muted={tile.isLocal} kind="camera" />
                        </div>
                        <div className="flex items-center justify-between gap-2 px-1">
                          <p
                            className={`text-[11px] truncate transition-colors ${
                              speaking ? "font-semibold text-cyan-300" : "font-medium text-emerald-400"
                            }`}
                          >
                            {tile.name} {tile.isLocal ? "(You)" : ""}
                          </p>
                          {speaking && <VoiceSpectrum bands={bands} active bars={5} heightPx={11} />}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Persistent Discord-Style Bottom Control Bar */}
          <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
            {(() => {
              const activeSpeakerList = participants.filter((p) => isParticipantSpeaking(p.identity, p.micEnabled));
              const anySpeaking = activeSpeakerList.length > 0;
              const topSpeaker = activeSpeakerList.reduce<CallParticipant | null>(
                (best, cur) =>
                  !best || (speakerLevels[cur.identity] ?? 0) > (speakerLevels[best.identity] ?? 0) ? cur : best,
                null
              );
              const headerBands = topSpeaker ? speakerSpectra[topSpeaker.identity] || [] : [];
              return (
                <div className="flex flex-wrap items-center gap-3 min-w-0">
                  <div className="flex items-center gap-2.5">
                    <span className="relative flex items-center justify-center w-3 h-3">
                      {status === "connected" && anySpeaking && (
                        <span className="absolute inset-0 rounded-full bg-cyan-400 nexus-voice-ring" />
                      )}
                      <span
                        className={`w-2.5 h-2.5 rounded-full transition-colors ${
                          status === "connected"
                            ? anySpeaking
                              ? "bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.85)]"
                              : "bg-emerald-500"
                            : status === "connecting"
                              ? "bg-amber-400 animate-pulse"
                              : "bg-red-500"
                        }`}
                      />
                    </span>
                    <div className="flex items-center gap-2">
                      <Volume2 className={`w-4 h-4 transition-colors ${anySpeaking ? "text-cyan-300" : "text-emerald-400"}`} />
                      {status === "connected" && anySpeaking && (
                        <VoiceSpectrum bands={headerBands} active bars={8} heightPx={16} />
                      )}
                    </div>
                    <div>
                      <p className="text-[13.5px] font-semibold text-white">
                        {status === "connected"
                          ? `Connected: ${channel.name} (${formatDuration(elapsedSec)})`
                          : status === "connecting"
                            ? `Joining ${channel.name}...`
                            : `Voice Offline (${channel.name})`}
                      </p>
                      <p className="text-xs text-zinc-400">
                        {status === "error"
                          ? "Not connected to media server"
                          : deafened
                            ? "Deafened · All incoming call audio muted"
                            : canVideoScreen
                              ? `${participants.length || 1} in call · Audio, Video & Screen Share`
                              : `${participants.length || 1} in call · Audio-only role permission`}
                      </p>
                    </div>
                  </div>

                  {/* Live Speaker Names (green when in call -> cyan/sky + live spectrum when talking, no boxes) */}
                  {status === "connected" && participants.length > 0 && (
                    <div className="hidden md:flex items-center gap-2.5 flex-wrap pl-3 border-l border-zinc-800">
                      {participants.slice(0, 6).map((p) => {
                        const pSpeaking = isParticipantSpeaking(p.identity, p.micEnabled);
                        const pBands = speakerSpectra[p.identity] || [];
                        return (
                          <div
                            key={p.identity}
                            className="inline-flex items-center gap-1.5 text-[11px]"
                          >
                            <span
                              className={`w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-semibold transition-colors ${
                                pSpeaking
                                  ? "bg-cyan-500/20 ring-1 ring-cyan-400 text-cyan-200"
                                  : "bg-zinc-800 border border-zinc-700 text-zinc-300"
                              }`}
                            >
                              {p.name.slice(0, 2).toUpperCase()}
                            </span>
                            <span
                              className={`truncate max-w-[90px] transition-colors ${
                                pSpeaking ? "font-semibold text-cyan-300" : "font-medium text-emerald-400"
                              }`}
                            >
                              {p.isLocal ? "You" : p.name}
                            </span>
                            {pSpeaking ? (
                              <VoiceSpectrum bands={pBands} active bars={5} heightPx={12} />
                            ) : !p.micEnabled ? (
                              <MicOff className="w-3 h-3 text-red-400" />
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}

            {renderControlsBar(false, "up")}
          </div>
        </div>
      )}
    </>
  );
}
