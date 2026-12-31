"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

type Rec = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; abort(): void; onresult: ((e: any) => void) | null; onerror: ((e: any) => void) | null; onend: (() => void) | null };
const ctor = () => (typeof window === "undefined" ? undefined : (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition) as (new () => Rec) | undefined;
const none = () => () => {};
const ERRORS: Record<string, string> = { "not-allowed": "Microphone access is blocked. Allow it in your browser settings, or type instead.", "service-not-allowed": "Speech recognition is turned off in this browser. Type instead.", "audio-capture": "No microphone was found.", "no-speech": "I did not hear anything.", network: "The browser's speech service could not be reached. Type instead.", "language-not-supported": "Your browser cannot recognise this language." };

/** Browser speech recognition. `supported` is false where the browser has none (Firefox, for example), and the caller keeps text input. */
export function useDictation(onFinal: (text: string) => void) {
  const supported = useSyncExternalStore(none, () => Boolean(ctor()), () => false);
  const [listening, setListening] = useState(false), [interim, setInterim] = useState(""), [error, setError] = useState("");
  const rec = useRef<Rec | null>(null), cb = useRef(onFinal);
  useEffect(() => { cb.current = onFinal; });
  useEffect(() => () => rec.current?.abort(), []);
  const start = useCallback(() => {
    const C = ctor(); if (!C) return;
    window.speechSynthesis?.cancel();
    const r = new C(); rec.current = r; let text = "";
    r.lang = navigator.language || "en-US"; r.interimResults = true; r.continuous = false;
    r.onresult = (e) => { let live = ""; text = ""; for (const x of e.results) { if (x.isFinal) text += x[0].transcript; else live += x[0].transcript; } setInterim(text + live); };
    r.onerror = (e) => { if (e.error !== "aborted") setError(ERRORS[e.error] ?? "Speech recognition stopped unexpectedly. Type instead."); };
    r.onend = () => { setListening(false); setInterim(""); if (text.trim()) cb.current(text.trim()); };
    setError(""); setListening(true);
    try { r.start(); } catch { setListening(false); }
  }, []);
  return { supported, listening, interim, error, start, stop: () => rec.current?.stop() };
}
export const canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window;
export const useCanSpeak = () => useSyncExternalStore(none, canSpeak, () => false);
export function speak(text: string) {
  if (!canSpeak()) return;
  const plain = text.replace(/```[\s\S]*?```/g, " ").replace(/[*_#`>|]/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/https?:\/\/\S+/g, "link").trim();
  speechSynthesis.cancel();
  // Some browsers cut off long utterances, so sentences are queued separately.
  for (const s of plain.match(/[^.!?\n]+[.!?]*/g) ?? []) if (s.trim()) { const u = new SpeechSynthesisUtterance(s.trim()); u.lang = navigator.language || "en-US"; speechSynthesis.speak(u); }
}
