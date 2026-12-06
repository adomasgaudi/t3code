import { useSyncExternalStore } from "react";
import type { KokoroWorkerReply, KokoroWorkerRequest } from "./kokoroProtocol";

export type SpeechPhase = "idle" | "loading" | "playing";

let current: { readonly messageId: string | null; readonly phase: SpeechPhase } = {
  messageId: null,
  phase: "idle",
};
const listeners = new Set<() => void>();

let worker: Worker | null = null;
let audioContext: AudioContext | null = null;
let requestId = 0;
let nextStartTime = 0;
let workerFinished = false;
const playing = new Set<AudioBufferSourceNode>();

function setState(messageId: string | null, phase: SpeechPhase) {
  current = { messageId, phase };
  for (const listener of listeners) listener();
}

function send(request: KokoroWorkerRequest) {
  getWorker().postMessage(request);
}

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL("./kokoro.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }: MessageEvent<KokoroWorkerReply>) => {
    if (data.id !== requestId || !audioContext) return;
    if (data.type === "error") {
      console.warn("Kokoro voiceover failed", data.message);
      stopSpeech();
      return;
    }
    if (data.type === "done") {
      workerFinished = true;
      finishIfDrained();
      return;
    }
    const buffer = audioContext.createBuffer(1, data.samples.length, data.sampleRate);
    buffer.copyToChannel(data.samples, 0);
    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    source.connect(audioContext.destination);
    const startAt = Math.max(nextStartTime, audioContext.currentTime);
    source.start(startAt);
    nextStartTime = startAt + buffer.duration;
    playing.add(source);
    source.onended = () => {
      playing.delete(source);
      finishIfDrained();
    };
    if (current.phase !== "playing") setState(current.messageId, "playing");
  };
  return worker;
}

function finishIfDrained() {
  if (workerFinished && playing.size === 0) setState(null, "idle");
}

function stopSpeech() {
  worker?.postMessage({ type: "cancel", id: requestId } satisfies KokoroWorkerRequest);
  requestId += 1;
  for (const source of playing) {
    source.onended = null;
    source.stop();
  }
  playing.clear();
  setState(null, "idle");
}

export function toggleSpeech(messageId: string, markdown: string) {
  const sameMessage = current.messageId === messageId;
  stopSpeech();
  if (sameMessage) return;
  const text = markdownToSpeech(markdown);
  if (!text) return;
  audioContext ??= new AudioContext();
  void audioContext.resume();
  nextStartTime = audioContext.currentTime;
  workerFinished = false;
  setState(messageId, "loading");
  send({ type: "speak", id: requestId, text });
}

export function useSpeechPhase(messageId: string): SpeechPhase {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => (current.messageId === messageId ? current.phase : "idle"),
  );
}

function markdownToSpeech(markdown: string) {
  return (
    markdown
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, "")
      .replace(/^\s*#+\s*/gm, "")
      .replace(/^\s*>\s?/gm, "")
      .replace(/\|/g, " ")
      .replace(/[*_~]+/g, "")
      // Headings and list items have no closing punctuation; give the sentence splitter a break.
      .replace(/([^.!?:;,\s])[ \t]*\n+/g, "$1. ")
      .replace(/\s+/g, " ")
      .trim()
  );
}
