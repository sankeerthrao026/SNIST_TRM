'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useApp } from '@/context/AppContext';
import {
  isSpeechRecognitionSupported,
  isMediaRecordingSupported,
  startSpeechListening,
  startAudioRecordingFallback,
  stopActiveSpeechRecognition,
  getSpeechErrorMessage,
  SpeechController,
  VoiceLanguage,
} from '@/lib/voice/speech';

export type VoiceStatus = 'idle' | 'listening' | 'processing' | 'success' | 'error';

export interface UseVoiceInputOptions {
  onResult?: (transcript: string, isFinal: boolean) => void;
  onError?: (error: string) => void;
  onEnd?: () => void;
  targetLanguage?: VoiceLanguage;
}

export function useVoiceInput(options?: UseVoiceInputOptions) {
  const { language: appLanguage } = useApp();
  const currentLanguage = (options?.targetLanguage || appLanguage || 'en') as VoiceLanguage;

  const [isSupported, setIsSupported] = useState(false);
  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [transcript, setTranscript] = useState('');
  const [isFinal, setIsFinal] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const controllerRef = useRef<SpeechController | null>(null);
  const optionsRef = useRef(options);
  const statusResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isCancelledRef = useRef(false);
  optionsRef.current = options;

  const clearStatusResetTimer = useCallback(() => {
    if (statusResetTimerRef.current) {
      clearTimeout(statusResetTimerRef.current);
      statusResetTimerRef.current = null;
    }
  }, []);

  // Safe client-side check for SSR compatibility
  useEffect(() => {
    setIsSupported(isMediaRecordingSupported() || isSpeechRecognitionSupported());
  }, []);

  // Safe cleanup on unmount
  useEffect(() => {
    return () => {
      isCancelledRef.current = true;
      clearStatusResetTimer();
      if (controllerRef.current) {
        controllerRef.current.abort();
        controllerRef.current = null;
      }
      stopActiveSpeechRecognition();
    };
  }, [clearStatusResetTimer]);

  const stopListening = useCallback(() => {
    if (controllerRef.current) {
      controllerRef.current.stop();
      controllerRef.current = null;
    } else {
      stopActiveSpeechRecognition();
    }
    setStatus((prev) => (prev === 'listening' ? 'processing' : prev));

    // Safety net: never allow a stuck "processing" state if recognition/upload
    // never fires after a manual stop (server STT timeout is 15s).
    clearStatusResetTimer();
    statusResetTimerRef.current = setTimeout(() => {
      setStatus((prev) => (prev === 'processing' ? 'idle' : prev));
      statusResetTimerRef.current = null;
    }, 18000);
  }, [clearStatusResetTimer]);

  const reset = useCallback(() => {
    isCancelledRef.current = true;
    clearStatusResetTimer();
    if (controllerRef.current) {
      controllerRef.current.abort();
      controllerRef.current = null;
    }
    stopActiveSpeechRecognition();
    setStatus('idle');
    setTranscript('');
    setIsFinal(false);
    setError(null);
  }, [clearStatusResetTimer]);

  const startBrowserSpeechFallback = useCallback(() => {
    if (!isSpeechRecognitionSupported()) {
      const unsupportedMsg = getSpeechErrorMessage('unsupported', currentLanguage);
      setError(unsupportedMsg);
      setStatus('error');
      optionsRef.current?.onError?.(unsupportedMsg);
      return;
    }

    setStatus('listening');

    const controller = startSpeechListening({
      language: currentLanguage,
      onStart: () => {
        setStatus('listening');
        setError(null);
      },
      onResult: (text, final) => {
        if (text) {
          setTranscript(text);
          setIsFinal(final);
        }
        if (final) {
          setStatus('success');
          clearStatusResetTimer();
          statusResetTimerRef.current = setTimeout(() => {
            setStatus('idle');
            statusResetTimerRef.current = null;
          }, 1500);
        }
        optionsRef.current?.onResult?.(text, final);
      },
      onError: (_code, errMsg) => {
        setError(errMsg);
        setStatus('error');
        controllerRef.current = null;
        optionsRef.current?.onError?.(errMsg);
      },
      onEnd: () => {
        controllerRef.current = null;
        setStatus((prev) => (prev === 'listening' || prev === 'processing' ? 'idle' : prev));
        optionsRef.current?.onEnd?.();
      },
    });

    controllerRef.current = controller;
  }, [currentLanguage, clearStatusResetTimer]);

  const startListening = useCallback(() => {
    isCancelledRef.current = false;
    clearStatusResetTimer();
    setError(null);
    setIsFinal(false);

    const hasMedia = isMediaRecordingSupported();
    const hasWebSpeech = isSpeechRecognitionSupported();

    if (!hasMedia && !hasWebSpeech) {
      const unsupportedMsg = getSpeechErrorMessage('unsupported', currentLanguage);
      setError(unsupportedMsg);
      setStatus('error');
      optionsRef.current?.onError?.(unsupportedMsg);
      return;
    }

    // 1. Primary: MediaRecorder -> /api/voice/transcribe (ElevenLabs -> Sarvam AI)
    if (hasMedia) {
      setStatus('listening');
      startAudioRecordingFallback({
        language: currentLanguage,
        isCancelled: () => isCancelledRef.current,
        onProcessing: () => {
          if (isCancelledRef.current) return;
          setStatus('processing');
        },
        onResult: (text) => {
          if (isCancelledRef.current) return;
          controllerRef.current = null;
          const cleaned = text.trim();
          if (!cleaned) {
            const msg = getSpeechErrorMessage('no-speech', currentLanguage);
            setError(msg);
            setStatus('error');
            optionsRef.current?.onError?.(msg);
            return;
          }
          setTranscript(cleaned);
          setIsFinal(true);
          setStatus('success');
          clearStatusResetTimer();
          statusResetTimerRef.current = setTimeout(() => {
            setStatus('idle');
            statusResetTimerRef.current = null;
          }, 1500);
          optionsRef.current?.onResult?.(cleaned, true);
          optionsRef.current?.onEnd?.();
        },
        onError: (err) => {
          if (isCancelledRef.current) return;
          controllerRef.current = null;
          clearStatusResetTimer();
          const code = err?.code || '';
          const msg = String(err?.message || '');
          // Never fall back on permission denial or tiny/silent recording.
          if (code === 'no-speech' || /denied|not-allowed|permission/i.test(msg)) {
            const displayMsg = code === 'no-speech' ? getSpeechErrorMessage('no-speech', currentLanguage) : msg;
            setError(displayMsg);
            setStatus('error');
            optionsRef.current?.onError?.(displayMsg);
            return;
          }
          // 2. Fallback: Browser Web Speech API
          if (isSpeechRecognitionSupported()) {
            startBrowserSpeechFallback();
            return;
          }
          const displayMsg = msg || getSpeechErrorMessage('unknown', currentLanguage);
          setError(displayMsg);
          setStatus('error');
          optionsRef.current?.onError?.(displayMsg);
        },
      })
        .then((controller) => {
          if (isCancelledRef.current) {
            controller.abort();
            return;
          }
          controllerRef.current = controller;
        })
        .catch((err) => {
          if (isCancelledRef.current) return;
          controllerRef.current = null;
          const msg = String(err?.message || '');
          if (/denied|not-allowed|permission/i.test(msg)) {
            setError(msg);
            setStatus('error');
            optionsRef.current?.onError?.(msg);
            return;
          }
          if (isSpeechRecognitionSupported()) {
            startBrowserSpeechFallback();
            return;
          }
          setError(msg || getSpeechErrorMessage('unknown', currentLanguage));
          setStatus('error');
          optionsRef.current?.onError?.(msg || getSpeechErrorMessage('unknown', currentLanguage));
        });
      return;
    }

    // 2. Fallback: Browser Web Speech API
    startBrowserSpeechFallback();
  }, [currentLanguage, clearStatusResetTimer, startBrowserSpeechFallback]);

  return {
    isListening: status === 'listening',
    isSupported,
    status,
    transcript,
    isFinal,
    error,
    startListening,
    stopListening,
    reset,
  };
}