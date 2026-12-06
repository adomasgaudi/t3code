import { KokoroTTS, TextSplitterStream } from "kokoro-js";
import type { KokoroWorkerReply, KokoroWorkerRequest } from "./kokoroProtocol";

const MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";
const VOICE = "af_heart";
const SPEED = 1.1;

let ttsPromise: Promise<KokoroTTS> | null = null;
let activeId = 0;

type GpuNavigator = WorkerNavigator & { gpu?: { requestAdapter(): Promise<unknown> } };

async function hasWebGpu() {
  try {
    return Boolean(await (navigator as GpuNavigator).gpu?.requestAdapter());
  } catch {
    return false;
  }
}

function loadTts() {
  ttsPromise ??= hasWebGpu().then((webgpu) =>
    // q8 weights are WASM-only; WebGPU needs the larger fp32 model but is far faster.
    KokoroTTS.from_pretrained(MODEL_ID, {
      dtype: webgpu ? "fp32" : "q8",
      device: webgpu ? "webgpu" : "wasm",
    }),
  );
  ttsPromise.catch(() => {
    ttsPromise = null;
  });
  return ttsPromise;
}

function reply(message: KokoroWorkerReply, transfer: Transferable[] = []) {
  self.postMessage(message, { transfer });
}

self.onmessage = async ({ data }: MessageEvent<KokoroWorkerRequest>) => {
  if (data.type === "cancel") {
    if (activeId === data.id) activeId = 0;
    return;
  }
  const { id, text } = data;
  activeId = id;
  try {
    const tts = await loadTts();
    // kokoro-js never closes the splitter it makes from a string, so the last sentence would hang.
    const splitter = new TextSplitterStream();
    splitter.push(text);
    splitter.close();
    for await (const { audio } of tts.stream(splitter, { voice: VOICE, speed: SPEED })) {
      if (activeId !== id) return;
      const samples = new Float32Array(audio.audio);
      reply({ type: "chunk", id, samples, sampleRate: audio.sampling_rate }, [samples.buffer]);
    }
    if (activeId === id) reply({ type: "done", id });
  } catch (error) {
    reply({ type: "error", id, message: error instanceof Error ? error.message : String(error) });
  }
};
