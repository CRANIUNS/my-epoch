import { useCallback, useEffect, useRef, useState } from 'react';
import { synthesizeSpeech } from '../services/apiClient';
import { stripMarkdownForSpeech } from '../utils/markdown';

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export type TtsEngine = 'gemini' | 'browser';
export type AudioPlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

export const GEMINI_VOICE_OPTIONS = [
  { id: 'Kore', label: 'Kore (Neutra)' },
  { id: 'Puck', label: 'Puck (Expressiva)' },
  { id: 'Charon', label: 'Charon (Grave)' },
  { id: 'Fenrir', label: 'Fenrir (Firme)' },
  { id: 'Zephyr', label: 'Zephyr (Suave)' },
] as const;

export interface CachedMessageAudio {
  url: string;
  mimeType: string;
  voice: string;
  engine: 'gemini';
}

function base64ToBlobUrl(base64: string, mimeType: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType || 'audio/wav' });
  return URL.createObjectURL(blob);
}

export function useVoiceInteraction(onTranscript: (text: string) => void) {
  const [isListening, setIsListening] = useState(false);
  const [ttsEngine, setTtsEngine] = useState<TtsEngine>('gemini');
  const [geminiVoice, setGeminiVoice] = useState<string>('Kore');
  const [voiceRate, setVoiceRate] = useState(1.0);
  const [selectedVoiceURI, setSelectedVoiceURI] = useState('');
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceAuthorized, setVoiceAuthorized] = useState(false);

  // Active playback state visible across chat UI
  const [activeMessageId, setActiveMessageId] = useState<string | null>(null);
  const [activeEngineUsed, setActiveEngineUsed] = useState<TtsEngine>('gemini');
  const [audioStatus, setAudioStatus] = useState<AudioPlaybackStatus>('idle');
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [cachedAudioMap, setCachedAudioMap] = useState<Record<string, CachedMessageAudio>>({});

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const cachedUrlsRef = useRef<string[]>([]);
  const requestSeqRef = useRef(0);

  const speechRecognitionCtor =
    typeof window !== 'undefined'
      ? ((window as unknown as Record<string, unknown>).SpeechRecognition ||
          (window as unknown as Record<string, unknown>).webkitSpeechRecognition)
      : null;

  const isSttSupported = Boolean(speechRecognitionCtor);
  const isBrowserTtsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  // Always supported via Gemini Neural TTS (with browser Web Speech fallback)
  const isTtsSupported = true;
  const isSpeaking = audioStatus === 'playing';

  // Ensure a single reusable HTMLAudioElement exists and stays synced with React state
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const audio = new Audio();
    audio.preload = 'auto';

    const onLoadedMetadata = () => {
      setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
    };
    const onTimeUpdate = () => {
      setCurrentTime(audio.currentTime || 0);
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
    };
    const onPlay = () => {
      setAudioStatus('playing');
      setVoiceError(null);
    };
    const onPause = () => {
      if (!audio.ended && audio.src) {
        setAudioStatus((prev) => (prev === 'playing' ? 'paused' : prev));
      }
    };
    const onEnded = () => {
      setAudioStatus('idle');
      setCurrentTime(0);
    };
    const onError = () => {
      setAudioStatus('error');
      setVoiceError('Não foi possível reproduzir o áudio gerado no navegador.');
    };

    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);
    audioElRef.current = audio;

    return () => {
      audio.pause();
      audio.src = '';
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
      for (const u of cachedUrlsRef.current) {
        URL.revokeObjectURL(u);
      }
      cachedUrlsRef.current = [];
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      recognitionRef.current?.stop();
    };
  }, []);

  // Keep playbackRate synced live
  useEffect(() => {
    if (audioElRef.current) {
      audioElRef.current.playbackRate = voiceRate;
    }
  }, [voiceRate]);

  // Load browser voices for optional local fallback
  useEffect(() => {
    if (!isBrowserTtsSupported) return;
    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices();
      setVoices(list);
      setSelectedVoiceURI((prev) => {
        if (prev || list.length === 0) return prev;
        const pt = list.find((v) => v.lang.toLowerCase().startsWith('pt')) || list[0];
        return pt.voiceURI;
      });
    };
    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
    };
  }, [isBrowserTtsSupported]);

  const stopListening = useCallback(() => {
    recognitionRef.current?.stop();
    setIsListening(false);
  }, []);

  const startListening = useCallback(() => {
    setVoiceError(null);
    if (!speechRecognitionCtor) {
      setVoiceError('Reconhecimento de fala não suportado neste navegador.');
      return;
    }
    if (!voiceAuthorized) {
      setVoiceError(
        'Autorize o uso do microfone na barra de voz antes de iniciar (o navegador pode enviar áudio ao serviço de reconhecimento do sistema; nenhum áudio é armazenado permanentemente pelo EPOCH).'
      );
      return;
    }
    try {
      const Ctor = speechRecognitionCtor as new () => SpeechRecognitionLike;
      const rec = new Ctor();
      rec.lang = 'pt-BR';
      rec.continuous = false;
      rec.interimResults = false;
      rec.onresult = (ev) => {
        const parts: string[] = [];
        for (let i = 0; i < ev.results.length; i++) {
          parts.push(ev.results[i][0]?.transcript || '');
        }
        const text = parts.join(' ').trim();
        if (text) onTranscript(text);
      };
      rec.onerror = (ev) => {
        setVoiceError(`Erro no reconhecimento de voz: ${ev.error}`);
        setIsListening(false);
      };
      rec.onend = () => setIsListening(false);
      recognitionRef.current = rec;
      rec.start();
      setIsListening(true);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Não foi possível iniciar o microfone.');
      setIsListening(false);
    }
  }, [speechRecognitionCtor, voiceAuthorized, onTranscript]);

  const stopSpeaking = useCallback(() => {
    requestSeqRef.current += 1;
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
    }
    if (isBrowserTtsSupported) {
      window.speechSynthesis.cancel();
    }
    setAudioStatus('idle');
    setCurrentTime(0);
    setVoiceError(null);
  }, [isBrowserTtsSupported]);

  const speakWithBrowser = useCallback(
    (cleanText: string, messageId: string, preserveError = false) => {
      if (!isBrowserTtsSupported) {
        setAudioStatus('error');
        setVoiceError('Síntese de voz local não suportada neste navegador.');
        return;
      }
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(cleanText);
      utterance.lang = 'pt-BR';
      utterance.rate = voiceRate;
      const match =
        voices.find((v) => v.voiceURI === selectedVoiceURI) ||
        voices.find((v) => v.lang.toLowerCase().startsWith('pt'));
      if (match) utterance.voice = match;

      setActiveMessageId(messageId);
      setActiveEngineUsed('browser');
      setCurrentTime(0);
      setDuration(0);
      if (!preserveError) setVoiceError(null);

      utterance.onstart = () => setAudioStatus('playing');
      utterance.onpause = () => setAudioStatus('paused');
      utterance.onresume = () => setAudioStatus('playing');
      utterance.onend = () => setAudioStatus('idle');
      utterance.onerror = () => {
        setAudioStatus('error');
        setVoiceError('Não foi possível reproduzir áudio pela voz local do navegador.');
      };

      setAudioStatus('playing');
      window.speechSynthesis.speak(utterance);
    },
    [isBrowserTtsSupported, voiceRate, voices, selectedVoiceURI]
  );

  const playBlobUrl = useCallback(
    async (url: string, messageId: string) => {
      const audio = audioElRef.current;
      if (!audio) return;
      setActiveMessageId(messageId);
      setActiveEngineUsed('gemini');
      if (audio.src !== url) {
        audio.src = url;
        audio.load();
      }
      audio.playbackRate = voiceRate;
      try {
        await audio.play();
        setAudioStatus('playing');
        setVoiceError(null);
      } catch {
        // Autoplay restriction after async fetch: keep player visible ready for immediate tap
        setAudioStatus('paused');
        setVoiceError('Áudio pronto. Clique no botão Play no player da mensagem para iniciar a reprodução.');
      }
    },
    [voiceRate]
  );

  const speak = useCallback(
    async (text: string, messageId = 'active') => {
      const clean = stripMarkdownForSpeech(text, 3500);
      if (!clean) return;

      // Toggle pause/resume if clicking the same message while already playing or paused
      if (activeMessageId === messageId && audioStatus === 'playing') {
        if (activeEngineUsed === 'gemini' && audioElRef.current) {
          audioElRef.current.pause();
          setAudioStatus('paused');
          return;
        }
        if (activeEngineUsed === 'browser' && isBrowserTtsSupported) {
          window.speechSynthesis.cancel();
          setAudioStatus('idle');
          return;
        }
      }

      if (activeMessageId === messageId && audioStatus === 'paused' && activeEngineUsed === 'gemini') {
        const audio = audioElRef.current;
        if (audio && audio.src) {
          try {
            await audio.play();
            setAudioStatus('playing');
            setVoiceError(null);
          } catch {
            setVoiceError('Clique novamente no botão Play para iniciar o áudio.');
          }
          return;
        }
      }

      // Stop any ongoing playback before starting new message
      const seq = ++requestSeqRef.current;
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current.currentTime = 0;
      }
      if (isBrowserTtsSupported) {
        window.speechSynthesis.cancel();
      }
      setVoiceError(null);
      setActiveMessageId(messageId);
      setCurrentTime(0);

      if (ttsEngine === 'browser') {
        speakWithBrowser(clean, messageId);
        return;
      }

      // Check in-memory WAV cache for this message + voice
      const existing = cachedAudioMap[messageId];
      if (existing && existing.voice === geminiVoice) {
        await playBlobUrl(existing.url, messageId);
        return;
      }

      // Synthesize fresh WAV audio via native Gemini TTS backend
      setActiveEngineUsed('gemini');
      setAudioStatus('loading');
      setDuration(0);

      try {
        const result = await synthesizeSpeech(clean, geminiVoice, 'pt-BR');
        if (requestSeqRef.current !== seq) return; // Superseded or stopped

        const url = base64ToBlobUrl(result.audioBase64, result.mimeType);
        cachedUrlsRef.current.push(url);
        setCachedAudioMap((prev) => {
          const oldUrl = prev[messageId]?.url;
          if (oldUrl && oldUrl !== url) {
            URL.revokeObjectURL(oldUrl);
            cachedUrlsRef.current = cachedUrlsRef.current.filter((u) => u !== oldUrl);
          }
          return {
            ...prev,
            [messageId]: {
              url,
              mimeType: result.mimeType,
              voice: result.voice,
              engine: 'gemini',
            },
          };
        });

        await playBlobUrl(url, messageId);
      } catch (err) {
        if (requestSeqRef.current !== seq) return;
        const msg = err instanceof Error ? err.message : 'Falha ao gerar áudio via Gemini.';
        // Graceful fallback to browser speechSynthesis if available
        if (isBrowserTtsSupported && voices.length > 0) {
          setVoiceError(`${msg} Alternando para a voz local do navegador.`);
          speakWithBrowser(clean, messageId, true);
        } else {
          setAudioStatus('error');
          setVoiceError(msg);
        }
      }
    },
    [
      activeMessageId,
      audioStatus,
      activeEngineUsed,
      isBrowserTtsSupported,
      ttsEngine,
      cachedAudioMap,
      geminiVoice,
      playBlobUrl,
      speakWithBrowser,
      voices.length,
    ]
  );

  const togglePlayPause = useCallback(async () => {
    if (!activeMessageId) return;
    if (activeEngineUsed === 'gemini' && audioElRef.current) {
      if (audioStatus === 'playing') {
        audioElRef.current.pause();
        setAudioStatus('paused');
      } else if (audioElRef.current.src) {
        try {
          await audioElRef.current.play();
          setAudioStatus('playing');
          setVoiceError(null);
        } catch {
          setVoiceError('Não foi possível retomar a reprodução do áudio.');
        }
      }
      return;
    }
    if (activeEngineUsed === 'browser' && isBrowserTtsSupported) {
      if (audioStatus === 'playing') {
        window.speechSynthesis.pause();
        setAudioStatus('paused');
      } else if (audioStatus === 'paused') {
        window.speechSynthesis.resume();
        setAudioStatus('playing');
      }
    }
  }, [activeMessageId, activeEngineUsed, audioStatus, isBrowserTtsSupported]);

  const seek = useCallback((nextTimeSec: number) => {
    if (!audioElRef.current || !Number.isFinite(nextTimeSec)) return;
    audioElRef.current.currentTime = Math.max(0, nextTimeSec);
    setCurrentTime(audioElRef.current.currentTime);
  }, []);

  return {
    isSttSupported,
    isTtsSupported,
    isBrowserTtsSupported,
    isListening,
    isSpeaking,
    ttsEngine,
    setTtsEngine,
    geminiVoice,
    setGeminiVoice,
    voiceRate,
    setVoiceRate,
    selectedVoiceURI,
    setSelectedVoiceURI,
    voices,
    voiceError,
    voiceAuthorized,
    setVoiceAuthorized,
    activeMessageId,
    activeEngineUsed,
    audioStatus,
    currentTime,
    duration,
    cachedAudioMap,
    startListening,
    stopListening,
    speak,
    togglePlayPause,
    seek,
    stopSpeaking,
  };
}
