import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3';

const MODEL_ID = 'Xenova/whisper-small';

// Fetch from Hugging Face Hub and cache locally in browser storage (Cache API / IndexedDB)
env.allowLocalModels = false;
env.useBrowserCache = true;

let transcriber = null;
let activeDevice = null;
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

async function createWhisperPipeline(device, dtype) {
  return pipeline('automatic-speech-recognition', MODEL_ID, {
    device,
    dtype,
    progress_callback: (info) => {
      self.postMessage({ type: 'progress', data: info });
    },
  });
}

async function ensureModelLoaded(preference = 'auto') {
  if (transcriber && activePreference === preference) {
    return { device: activeDevice };
  }

  if (loadPromise && activePreference === preference) {
    return loadPromise;
  }

  if (transcriber && activePreference !== preference) {
    if (typeof transcriber.dispose === 'function') {
      await transcriber.dispose().catch(() => {});
    }
    transcriber = null;
    activeDevice = null;
  }

  activePreference = preference;

  loadPromise = (async () => {
    const hasWebGPU = preference === 'auto' ? await detectWebGPU() : false;

    if (hasWebGPU) {
      try {
        self.postMessage({
          type: 'status',
          phase: 'loading',
          device: 'webgpu',
          message: 'Initializing Xenova/whisper-small on WebGPU (fp32)...',
        });
        transcriber = await createWhisperPipeline('webgpu', 'fp32');
        activeDevice = 'webgpu';
        self.postMessage({ type: 'loaded', device: 'webgpu', dtype: 'fp32' });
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
      message: 'Initializing Xenova/whisper-small on WASM (q8)...',
    });
    transcriber = await createWhisperPipeline('wasm', 'q8');
    activeDevice = 'wasm';
    self.postMessage({ type: 'loaded', device: 'wasm', dtype: 'q8' });
    return { device: 'wasm' };
  })();

  try {
    return await loadPromise;
  } catch (err) {
    transcriber = null;
    activeDevice = null;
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
      await ensureModelLoaded(msg.preference || 'auto');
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
    const { requestId, audio, task = 'translate', preference = 'auto' } = msg;
    try {
      await ensureModelLoaded(preference);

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
