import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3';

const DEFAULT_MODEL_ID = 'Xenova/whisper-small';

// Fetch from Hugging Face Hub and cache locally in browser storage (Cache API / IndexedDB)
env.allowLocalModels = false;
env.useBrowserCache = true;

let transcriber = null;
let activeDevice = null;
let activeModelId = null;
let activePreference = null;
let loadPromise = null;

async function detectWebGPU() {
  if (typeof navigator === 'undefined' || !('gpu' in navigator)) {
    return false;
  }
  try {
    const adapter = await navigator.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

async function createWhisperPipeline(modelId, device, dtype) {
  return pipeline('automatic-speech-recognition', modelId, {
    device,
    dtype,
    progress_callback: (info) => {
      self.postMessage({ type: 'progress', data: info });
    },
  });
}

async function ensureModelLoaded(modelId = DEFAULT_MODEL_ID, preference = 'wasm') {
  const matchesCurrent =
    transcriber && activeModelId === modelId && activePreference === preference;
  if (matchesCurrent) {
    return { device: activeDevice };
  }

  if (loadPromise && activeModelId === modelId && activePreference === preference) {
    return loadPromise;
  }

  if (transcriber) {
    if (typeof transcriber.dispose === 'function') {
      await transcriber.dispose().catch(() => {});
    }
    transcriber = null;
    activeDevice = null;
  }

  activeModelId = modelId;
  activePreference = preference;

  loadPromise = (async () => {
    const tryWebGPU = preference === 'webgpu' ? await detectWebGPU() : false;

    if (tryWebGPU) {
      try {
        self.postMessage({
          type: 'status',
          phase: 'loading',
          device: 'webgpu',
          message: `Initializing ${modelId} on WebGPU (fp32)...`,
        });
        transcriber = await createWhisperPipeline(modelId, 'webgpu', 'fp32');
        activeDevice = 'webgpu';
        self.postMessage({ type: 'loaded', modelId, device: 'webgpu', dtype: 'fp32' });
        return { device: 'webgpu' };
      } catch (webgpuErr) {
        self.postMessage({
          type: 'status',
          phase: 'fallback',
          device: 'wasm',
          message: `WebGPU unavailable (${webgpuErr?.message || 'init failed'}). Falling back to WASM (q8)...`,
        });
      }
    }

    self.postMessage({
      type: 'status',
      phase: 'loading',
      device: 'wasm',
      message: `Initializing ${modelId} on WASM (q8)...`,
    });
    transcriber = await createWhisperPipeline(modelId, 'wasm', 'q8');
    activeDevice = 'wasm';
    self.postMessage({ type: 'loaded', modelId, device: 'wasm', dtype: 'q8' });
    return { device: 'wasm' };
  })();

  try {
    return await loadPromise;
  } catch (err) {
    transcriber = null;
    activeDevice = null;
    activeModelId = null;
    activePreference = null;
    throw err;
  } finally {
    loadPromise = null;
  }
}

self.addEventListener('message', async (event) => {
  const msg = event.data;
  if (!msg || !msg.type) return;

  if (msg.type === 'load') {
    try {
      await ensureModelLoaded(msg.modelId || DEFAULT_MODEL_ID, msg.preference || 'wasm');
    } catch (err) {
      self.postMessage({
        type: 'error',
        requestId: msg.requestId ?? null,
        message: err?.message || 'Failed to load Whisper model.',
      });
    }
    return;
  }

  if (msg.type === 'transcribe') {
    const {
      requestId,
      audio,
      task = 'translate',
      modelId = DEFAULT_MODEL_ID,
      preference = 'wasm',
    } = msg;
    try {
      await ensureModelLoaded(modelId, preference);

      self.postMessage({
        type: 'status',
        phase: 'inferring',
        device: activeDevice,
        message:
          task === 'translate'
            ? 'Transcribing Bangla speech & translating to English...'
            : 'Transcribing Bangla speech to Bangla script...',
      });

      const result = await transcriber(audio, {
        language: 'bengali',
        task,
        chunk_length_s: 30,
        stride_length_s: 5,
        return_timestamps: true,
      });

      self.postMessage({
        type: 'result',
        requestId,
        task,
        device: activeDevice,
        text: (result?.text || '').trim(),
        chunks: Array.isArray(result?.chunks) ? result.chunks : [],
      });
    } catch (err) {
      self.postMessage({
        type: 'error',
        requestId,
        message: err?.message || 'Failed to process audio.',
      });
    }
  }
});
