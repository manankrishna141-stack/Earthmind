import { useCallback, useEffect, useRef, useState } from 'react';
import { getLanguageByCode } from '../data/languages';
import {
  composeTranscript,
  computeRestartDelayMs,
  isFatalSpeechError,
  mergeFinalTranscript,
  shouldAutoRestartRecognition,
} from '../utils/speechUtils';
import {
  applyConservativeAgriCorrection,
  chooseBestRecognitionAlternative,
  type RecognitionAlternativeLike,
} from '../utils/agriSpeechVocab';
import {
  createEarthMindTtsController,
  type TtsPlaybackController,
} from '../utils/ttsProviders';
import type { TtsProviderId } from '../utils/ttsUtils';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

interface SpeechRecognitionResultLike {
  isFinal?: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

interface SpeechRecognitionResultEventLike {
  resultIndex?: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechRecognitionResultEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  onstart?: (() => void) | null;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

export type VoiceErrorCode =
  | 'unsupported'
  | 'permission'
  | 'network'
  | 'mic-unavailable'
  | null;

export type RecordingState = 'idle' | 'listening' | 'reconnecting' | 'transcribing';

const MAX_CONSECUTIVE_RESTARTS = 12;
const SEGMENT_CHECKPOINT_MS = 45_000;
const MIN_AUDIO_BYTES = 600;

const PREFERRED_AUDIO_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/ogg',
];

function getSupportedRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  if (typeof MediaRecorder.isTypeSupported !== 'function') return undefined;
  return PREFERRED_AUDIO_MIME_TYPES.find((mime) => MediaRecorder.isTypeSupported(mime));
}

function canUseMediaRecorderStt(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function')
  );
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] ?? '' : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('BLOB_READ_FAILED'));
    reader.readAsDataURL(blob);
  });
}

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function useSpeech(languageCode: string) {
  const langInfo = getLanguageByCode(languageCode);

  // --- Speech-to-Text state & refs ---
  const [recordingState, setRecordingState] = useState<RecordingState>('idle');
  const [interimText, setInterimText] = useState('');
  const [voiceError, setVoiceError] = useState<VoiceErrorCode>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const activeSessionIdRef = useRef(0);
  const userWantsRecordingRef = useRef(false);
  const fatalErrorOccurredRef = useRef(false);
  const restartTimerRef = useRef<number | null>(null);
  const consecutiveRestartsRef = useRef(0);
  const networkErrorCountRef = useRef(0);

  // Persistent transcript buffers: base text (pre-existing) + finalized segments + live interim
  const baseTextRef = useRef('');
  const finalTranscriptRef = useRef('');
  const interimTranscriptRef = useRef('');
  const onTranscriptCallbackRef = useRef<((text: string) => void) | null>(null);
  const activeRecordingLangRef = useRef(languageCode);

  // Primary continuous MediaRecorder refs
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaChunksRef = useRef<Blob[]>([]);
  const mediaMimeTypeRef = useRef<string>('audio/webm');
  const checkpointTimerRef = useRef<number | null>(null);
  const sttAbortRef = useRef<AbortController | null>(null);
  const pendingTranscriptionsRef = useRef<Promise<void>>(Promise.resolve());
  const isMediaRecorderModeRef = useRef(false);

  // --- Text-to-Speech state & refs ---
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [loadingAudioMessageId, setLoadingAudioMessageId] = useState<string | null>(null);
  const [ttsError, setTtsError] = useState<string | null>(null);

  const ttsControllerRef = useRef<TtsPlaybackController | null>(null);
  if (!ttsControllerRef.current && typeof window !== 'undefined') {
    ttsControllerRef.current = createEarthMindTtsController();
  }
  const activeSpeechTokenRef = useRef(0);
  const speakingIdRef = useRef<string | null>(null);
  const loadingIdRef = useRef<string | null>(null);

  const hasBrowserStt = Boolean(getSpeechRecognitionConstructor());
  const hasMediaRecorderStt = canUseMediaRecorderStt();
  const isSttSupportedForLanguage = Boolean(
    hasMediaRecorderStt ||
      (hasBrowserStt && langInfo.voiceLikelySupported && langInfo.speechCode)
  );
  const isTtsSupported =
    ttsControllerRef.current?.isSupported() ??
    (typeof window !== 'undefined' &&
      ('speechSynthesis' in window ||
        'AudioContext' in window ||
        'webkitAudioContext' in window ||
        typeof Audio !== 'undefined'));

  const isListening = recordingState === 'listening' || recordingState === 'reconnecting';
  const isTranscribing = recordingState === 'transcribing';

  const clearRestartTimer = useCallback(() => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const clearCheckpointTimer = useCallback(() => {
    if (checkpointTimerRef.current !== null) {
      window.clearTimeout(checkpointTimerRef.current);
      checkpointTimerRef.current = null;
    }
  }, []);

  const releaseMediaStream = useCallback(() => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      mediaStreamRef.current = null;
    }
  }, []);

  const disposeRecognitionInstance = useCallback((instance: SpeechRecognitionLike | null) => {
    if (!instance) return;
    instance.onstart = null;
    instance.onresult = null;
    instance.onerror = null;
    instance.onend = null;
    try {
      instance.abort();
    } catch {
      // Ignore teardown errors on browsers that already ended the session
    }
  }, []);

  const emitCommittedTranscript = useCallback((includeInterim = false) => {
    const cb = onTranscriptCallbackRef.current;
    if (!cb) return;
    const text = composeTranscript(
      baseTextRef.current,
      finalTranscriptRef.current,
      includeInterim ? interimTranscriptRef.current : ''
    );
    cb(text);
  }, []);

  const stopSpeaking = useCallback(() => {
    activeSpeechTokenRef.current += 1;
    ttsControllerRef.current?.stop();
    loadingIdRef.current = null;
    speakingIdRef.current = null;
    setLoadingAudioMessageId(null);
    setSpeakingMessageId(null);
  }, []);

  const transcribeAudioBlob = useCallback(
    async (blob: Blob, langForSegment: string, sessionId: number, isFinalStop: boolean) => {
      if (blob.size < MIN_AUDIO_BYTES) {
        if (isFinalStop && activeSessionIdRef.current === sessionId) {
          setRecordingState('idle');
        }
        return;
      }

      if (isFinalStop && activeSessionIdRef.current === sessionId) {
        setRecordingState('transcribing');
      }

      const controller = new AbortController();
      sttAbortRef.current = controller;

      try {
        const audioBase64 = await blobToBase64(blob);
        const mimeType = blob.type || mediaMimeTypeRef.current || 'audio/webm';

        const response = await fetch('/api/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioBase64,
            mimeType,
            language: langForSegment,
          }),
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(`STT_HTTP_${response.status}`);
        }

        const data = (await response.json()) as { transcript?: string };
        const corrected = applyConservativeAgriCorrection(
          data.transcript ?? '',
          langForSegment
        );

        if (corrected) {
          finalTranscriptRef.current = mergeFinalTranscript(
            finalTranscriptRef.current,
            corrected
          );
          emitCommittedTranscript(false);
        }
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        if (isFinalStop) {
          setVoiceError('network');
        }
      } finally {
        if (sttAbortRef.current === controller) {
          sttAbortRef.current = null;
        }
        if (isFinalStop && activeSessionIdRef.current === sessionId) {
          setRecordingState('idle');
        }
      }
    },
    [emitCommittedTranscript]
  );

  const stopListening = useCallback(() => {
    userWantsRecordingRef.current = false;
    clearRestartTimer();
    clearCheckpointTimer();

    // MediaRecorder primary path: stop cleanly and transcribe remaining unbroken audio.
    if (isMediaRecorderModeRef.current) {
      const recorder = mediaRecorderRef.current;
      const sessionId = activeSessionIdRef.current;
      const langForSegment = activeRecordingLangRef.current;
      isMediaRecorderModeRef.current = false;
      mediaRecorderRef.current = null;

      if (recorder && recorder.state !== 'inactive') {
        setRecordingState('transcribing');
        recorder.onstop = () => {
          const chunks = mediaChunksRef.current;
          mediaChunksRef.current = [];
          const mimeType = recorder.mimeType || mediaMimeTypeRef.current || 'audio/webm';
          const blob = new Blob(chunks, { type: mimeType });
          releaseMediaStream();
          pendingTranscriptionsRef.current = pendingTranscriptionsRef.current.then(() =>
            transcribeAudioBlob(blob, langForSegment, sessionId, true)
          );
        };
        try {
          recorder.stop();
        } catch {
          releaseMediaStream();
          setRecordingState('idle');
        }
      } else {
        const chunks = mediaChunksRef.current;
        mediaChunksRef.current = [];
        releaseMediaStream();
        if (chunks.length > 0) {
          const blob = new Blob(chunks, { type: mediaMimeTypeRef.current || 'audio/webm' });
          pendingTranscriptionsRef.current = pendingTranscriptionsRef.current.then(() =>
            transcribeAudioBlob(blob, langForSegment, sessionId, true)
          );
        } else {
          setRecordingState('idle');
        }
      }
      return;
    }

    // Web Speech API fallback path.
    activeSessionIdRef.current += 1;

    // Commit any trailing interim words so the farmer never loses the last phrase when tapping Stop.
    if (interimTranscriptRef.current.trim()) {
      const correctedInterim = applyConservativeAgriCorrection(
        interimTranscriptRef.current,
        activeRecordingLangRef.current
      );
      finalTranscriptRef.current = mergeFinalTranscript(
        finalTranscriptRef.current,
        correctedInterim
      );
      interimTranscriptRef.current = '';
    }
    setInterimText('');
    emitCommittedTranscript(false);

    const active = recognitionRef.current;
    recognitionRef.current = null;
    if (active) {
      active.onstart = null;
      active.onresult = null;
      active.onerror = null;
      active.onend = null;
      try {
        active.stop();
      } catch {
        try {
          active.abort();
        } catch {
          // Ignore teardown errors
        }
      }
    }

    setRecordingState('idle');
  }, [clearCheckpointTimer, clearRestartTimer, emitCommittedTranscript, releaseMediaStream, transcribeAudioBlob]);

  // Keep TTS controller cleanly disposed across lifecycle; browser voices warm up inside provider.

  // Reset active recording/playback cleanly when app language changes.
  // Any recorded audio/text from the previous language finishes cleanly without mixing locales.
  useEffect(() => {
    setVoiceError(null);
    setTtsError(null);
    if (userWantsRecordingRef.current || recognitionRef.current || mediaRecorderRef.current) {
      stopListening();
    }
    stopSpeaking();
  }, [languageCode, stopListening, stopSpeaking]);

  // Gracefully stop recording if mobile browser goes to background or screen locks,
  // while keeping the entire finalized transcript preserved in the input field.
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && userWantsRecordingRef.current) {
        stopListening();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [stopListening]);

  // Full cleanup on unmount (including object URL revocation for cached neural audio).
  useEffect(() => {
    return () => {
      userWantsRecordingRef.current = false;
      activeSessionIdRef.current += 1;
      clearRestartTimer();
      clearCheckpointTimer();
      if (sttAbortRef.current) {
        sttAbortRef.current.abort();
        sttAbortRef.current = null;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore teardown errors
        }
      }
      mediaRecorderRef.current = null;
      releaseMediaStream();
      disposeRecognitionInstance(recognitionRef.current);
      recognitionRef.current = null;
      stopSpeaking();
      ttsControllerRef.current?.dispose();
      ttsControllerRef.current = null;
    };
  }, [clearCheckpointTimer, clearRestartTimer, disposeRecognitionInstance, releaseMediaStream, stopSpeaking]);

  const launchRecognitionSession = useCallback(
    (sessionId: number, speechLangTag: string) => {
      const SpeechCtor = getSpeechRecognitionConstructor();
      if (!SpeechCtor || !userWantsRecordingRef.current || activeSessionIdRef.current !== sessionId) {
        return;
      }

      // Guarantee only one active SpeechRecognition instance at a time.
      if (recognitionRef.current) {
        disposeRecognitionInstance(recognitionRef.current);
        recognitionRef.current = null;
      }

      try {
        const recognition = new SpeechCtor();
        recognition.lang = speechLangTag;
        recognition.interimResults = true;
        recognition.continuous = true;
        recognition.maxAlternatives = 3;

        recognition.onstart = () => {
          if (activeSessionIdRef.current !== sessionId) return;
          setRecordingState('listening');
        };

        recognition.onresult = (event) => {
          if (activeSessionIdRef.current !== sessionId) return;

          // Speech arrived cleanly, so reset consecutive silent/error restart counters.
          consecutiveRestartsRef.current = 0;
          networkErrorCountRef.current = 0;

          const startIdx = typeof event.resultIndex === 'number' ? Math.max(0, event.resultIndex) : 0;
          let interimParts = '';
          let addedFinal = false;

          for (let i = startIdx; i < event.results.length; i++) {
            const result = event.results[i];
            if (!result) continue;

            const alternatives: RecognitionAlternativeLike[] = [];
            for (let a = 0; a < (result.length || 0); a++) {
              const alt = result[a];
              if (alt?.transcript) {
                alternatives.push({
                  transcript: alt.transcript,
                  confidence: alt.confidence,
                });
              }
            }

            const chosenRaw = chooseBestRecognitionAlternative(
              alternatives,
              activeRecordingLangRef.current
            );
            const transcript = applyConservativeAgriCorrection(
              chosenRaw,
              activeRecordingLangRef.current
            );
            if (!transcript) continue;

            if (result.isFinal) {
              finalTranscriptRef.current = mergeFinalTranscript(
                finalTranscriptRef.current,
                transcript
              );
              addedFinal = true;
            } else {
              interimParts = interimParts ? `${interimParts} ${transcript}` : transcript;
            }
          }

          interimTranscriptRef.current = interimParts;
          setInterimText(interimParts);

          if (addedFinal) {
            emitCommittedTranscript(false);
          }
        };

        recognition.onerror = (event) => {
          if (activeSessionIdRef.current !== sessionId) return;
          const code = event.error || '';

          // `no-speech` and `aborted` are normal during pauses or controlled restarts.
          if (code === 'no-speech' || code === 'aborted') {
            return;
          }

          if (isFatalSpeechError(code)) {
            fatalErrorOccurredRef.current = true;
            userWantsRecordingRef.current = false;
            clearRestartTimer();
            setInterimText('');
            if (code === 'not-allowed' || code === 'service-not-allowed') {
              setVoiceError('permission');
            } else if (code === 'audio-capture') {
              setVoiceError('mic-unavailable');
            } else {
              setVoiceError('unsupported');
            }
            setRecordingState('idle');
            return;
          }

          if (code === 'network') {
            networkErrorCountRef.current += 1;
            if (networkErrorCountRef.current >= 3) {
              fatalErrorOccurredRef.current = true;
              userWantsRecordingRef.current = false;
              clearRestartTimer();
              setVoiceError('network');
              setRecordingState('idle');
            } else {
              setRecordingState('reconnecting');
            }
          }
        };

        recognition.onend = () => {
          if (activeSessionIdRef.current !== sessionId) return;

          // Flush any lingering interim speech into the final buffer before restarting
          // so words spoken right before an unexpected session drop are never lost.
          if (interimTranscriptRef.current.trim()) {
            finalTranscriptRef.current = mergeFinalTranscript(
              finalTranscriptRef.current,
              interimTranscriptRef.current
            );
            interimTranscriptRef.current = '';
            setInterimText('');
            emitCommittedTranscript(false);
          }

          recognitionRef.current = null;

          const canRestart = shouldAutoRestartRecognition({
            userWantsRecording: userWantsRecordingRef.current,
            fatalErrorOccurred: fatalErrorOccurredRef.current,
            consecutiveRestarts: consecutiveRestartsRef.current,
            maxConsecutiveRestarts: MAX_CONSECUTIVE_RESTARTS,
          });

          if (!canRestart) {
            userWantsRecordingRef.current = false;
            setRecordingState('idle');
            return;
          }

          const delayMs = computeRestartDelayMs(consecutiveRestartsRef.current);
          consecutiveRestartsRef.current += 1;
          setRecordingState('reconnecting');

          clearRestartTimer();
          restartTimerRef.current = window.setTimeout(() => {
            restartTimerRef.current = null;
            if (userWantsRecordingRef.current && activeSessionIdRef.current === sessionId) {
              launchRecognitionSession(sessionId, speechLangTag);
            }
          }, delayMs);
        };

        recognitionRef.current = recognition;
        recognition.start();
      } catch {
        fatalErrorOccurredRef.current = true;
        userWantsRecordingRef.current = false;
        setVoiceError('unsupported');
        setRecordingState('idle');
      }
    },
    [clearRestartTimer, disposeRecognitionInstance, emitCommittedTranscript]
  );

  const startMediaRecorderSegment = useCallback(
    (stream: MediaStream, sessionId: number, langForSegment: string) => {
      if (!userWantsRecordingRef.current || activeSessionIdRef.current !== sessionId) {
        return;
      }

      const preferredMime = getSupportedRecorderMimeType();
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      mediaMimeTypeRef.current = recorder.mimeType || preferredMime || 'audio/webm';
      mediaChunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          mediaChunksRef.current.push(event.data);
        }
      };

      // Safety checkpoint for very long continuous recordings: roll over onto the same open mic stream.
      clearCheckpointTimer();
      checkpointTimerRef.current = window.setTimeout(() => {
        checkpointTimerRef.current = null;
        if (!userWantsRecordingRef.current || activeSessionIdRef.current !== sessionId) return;
        if (recorder.state === 'inactive') return;

        recorder.onstop = () => {
          const chunks = mediaChunksRef.current;
          mediaChunksRef.current = [];
          const blob = new Blob(chunks, { type: mediaMimeTypeRef.current });
          pendingTranscriptionsRef.current = pendingTranscriptionsRef.current.then(() =>
            transcribeAudioBlob(blob, langForSegment, sessionId, false)
          );
          if (
            userWantsRecordingRef.current &&
            activeSessionIdRef.current === sessionId &&
            mediaStreamRef.current
          ) {
            startMediaRecorderSegment(mediaStreamRef.current, sessionId, langForSegment);
          }
        };

        try {
          recorder.stop();
        } catch {
          // Ignore checkpoint stop error
        }
      }, SEGMENT_CHECKPOINT_MS);

      recorder.start();
    },
    [clearCheckpointTimer, transcribeAudioBlob]
  );

  const startListening = useCallback(
    (existingInputText: string, onTranscript: (fullText: string) => void) => {
      setVoiceError(null);

      // Ignore duplicate clicks while transcribing the just-finished recording.
      if (recordingState === 'transcribing') {
        return;
      }

      // Second click stops recording intentionally while preserving transcript.
      if (userWantsRecordingRef.current || recordingState !== 'idle') {
        stopListening();
        return;
      }

      const SpeechCtor = getSpeechRecognitionConstructor();
      const canFallbackToBrowser = Boolean(
        SpeechCtor && langInfo.voiceLikelySupported && langInfo.speechCode
      );
      const canUsePrimaryRecorder = canUseMediaRecorderStt();

      if (!canUsePrimaryRecorder && !canFallbackToBrowser) {
        setVoiceError('unsupported');
        return;
      }

      // Avoid talking over active audio playback when the farmer taps the microphone.
      stopSpeaking();

      activeSessionIdRef.current += 1;
      const sessionId = activeSessionIdRef.current;

      userWantsRecordingRef.current = true;
      fatalErrorOccurredRef.current = false;
      consecutiveRestartsRef.current = 0;
      networkErrorCountRef.current = 0;
      activeRecordingLangRef.current = languageCode;

      baseTextRef.current = existingInputText.trim();
      finalTranscriptRef.current = '';
      interimTranscriptRef.current = '';
      pendingTranscriptionsRef.current = Promise.resolve();
      onTranscriptCallbackRef.current = onTranscript;
      setInterimText('');
      setRecordingState('listening');

      const launchFallbackBrowserStt = () => {
        isMediaRecorderModeRef.current = false;
        if (!canFallbackToBrowser || !langInfo.speechCode) {
          userWantsRecordingRef.current = false;
          setVoiceError('unsupported');
          setRecordingState('idle');
          return;
        }
        launchRecognitionSession(sessionId, langInfo.speechCode);
      };

      if (!canUsePrimaryRecorder) {
        launchFallbackBrowserStt();
        return;
      }

      isMediaRecorderModeRef.current = true;
      void navigator.mediaDevices
        .getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        })
        .then((stream) => {
          if (!userWantsRecordingRef.current || activeSessionIdRef.current !== sessionId) {
            stream.getTracks().forEach((track) => track.stop());
            return;
          }
          mediaStreamRef.current = stream;
          try {
            startMediaRecorderSegment(stream, sessionId, languageCode);
          } catch {
            releaseMediaStream();
            launchFallbackBrowserStt();
          }
        })
        .catch((err: unknown) => {
          if (activeSessionIdRef.current !== sessionId) return;
          isMediaRecorderModeRef.current = false;
          const errName = err instanceof DOMException ? err.name : '';
          if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
            userWantsRecordingRef.current = false;
            setVoiceError('permission');
            setRecordingState('idle');
            return;
          }
          if (
            errName === 'NotFoundError' ||
            errName === 'DevicesNotFoundError' ||
            errName === 'NotReadableError'
          ) {
            userWantsRecordingRef.current = false;
            setVoiceError('mic-unavailable');
            setRecordingState('idle');
            return;
          }
          launchFallbackBrowserStt();
        });
    },
    [
      langInfo.speechCode,
      langInfo.voiceLikelySupported,
      languageCode,
      launchRecognitionSession,
      recordingState,
      releaseMediaStream,
      startMediaRecorderSegment,
      stopListening,
      stopSpeaking,
    ]
  );

  const speakMessage = useCallback(
    (
      messageId: string,
      text: string,
      messageLangCode?: string,
      preferredProvider: TtsProviderId = 'gemini'
    ) => {
      setTtsError(null);

      // Toggle off if already speaking or loading this exact message.
      if (speakingIdRef.current === messageId || loadingIdRef.current === messageId) {
        stopSpeaking();
        return;
      }

      const controller = ttsControllerRef.current;
      if (!controller) {
        setTtsError('unsupported');
        return;
      }

      // Synchronously unlock Web Audio on user tap for reliable Android Chrome playback.
      controller.unlockAudioForGesture();

      stopSpeaking();
      const speechToken = activeSpeechTokenRef.current;
      const targetCode = messageLangCode || languageCode;
      const targetLang = getLanguageByCode(targetCode);
      const targetLangTag = targetLang.ttsCode || targetLang.speechCode || 'en-IN';

      controller.play(
        {
          messageId,
          text,
          languageCode: targetCode,
          targetLangTag,
          provider: preferredProvider,
        },
        {
          isActive: () => activeSpeechTokenRef.current === speechToken,
          onLoading: () => {
            if (activeSpeechTokenRef.current !== speechToken) return;
            loadingIdRef.current = messageId;
            speakingIdRef.current = null;
            setLoadingAudioMessageId(messageId);
            setSpeakingMessageId(null);
          },
          onStart: () => {
            if (activeSpeechTokenRef.current !== speechToken) return;
            loadingIdRef.current = null;
            speakingIdRef.current = messageId;
            setLoadingAudioMessageId(null);
            setSpeakingMessageId(messageId);
          },
          onComplete: () => {
            if (activeSpeechTokenRef.current !== speechToken) return;
            loadingIdRef.current = null;
            speakingIdRef.current = null;
            setLoadingAudioMessageId(null);
            setSpeakingMessageId(null);
          },
          onError: () => {
            if (activeSpeechTokenRef.current !== speechToken) return;
            loadingIdRef.current = null;
            speakingIdRef.current = null;
            setLoadingAudioMessageId(null);
            setSpeakingMessageId(null);
            setTtsError('unsupported');
          },
        }
      );
    },
    [languageCode, stopSpeaking]
  );

  return {
    isListening,
    isTranscribing,
    recordingState,
    interimText,
    isSttSupportedForLanguage,
    isTtsSupported,
    voiceError,
    setVoiceError,
    ttsError,
    speakingMessageId,
    loadingAudioMessageId,
    startListening,
    stopListening,
    speakMessage,
    stopSpeaking,
  };
}
