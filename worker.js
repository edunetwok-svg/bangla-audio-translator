import {
  pipeline,
  env,
  WhisperTextStreamer,
} from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3';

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

function resolveDtype(modelId, device) {
  if (device === 'webgpu') {
    return modelId.startsWith('onnx-community/')
      ? { encoder_model: 'fp32', decoder_model_merged: 'q4' }
      : 'fp32';
  }
  return 'q8';
}

function formatDtypeLabel(dtype) {
  return typeof dtype === 'string' ? dtype : `${dtype.encoder_model}/${dtype.decoder_model_merged}`;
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
      const webgpuDtype = resolveDtype(modelId, 'webgpu');
      const webgpuLabel = formatDtypeLabel(webgpuDtype);
      try {
        self.postMessage({
          type: 'status',
          phase: 'loading',
          device: 'webgpu',
          message: `Initializing ${modelId} on WebGPU (${webgpuLabel})...`,
        });
        transcriber = await createWhisperPipeline(modelId, 'webgpu', webgpuDtype);
        activeDevice = 'webgpu';
        self.postMessage({ type: 'loaded', modelId, device: 'webgpu', dtype: webgpuLabel });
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

    const wasmDtype = resolveDtype(modelId, 'wasm');
    self.postMessage({
      type: 'status',
      phase: 'loading',
      device: 'wasm',
      message: `Initializing ${modelId} on WASM (${wasmDtype})...`,
    });
    transcriber = await createWhisperPipeline(modelId, 'wasm', wasmDtype);
    activeDevice = 'wasm';
    self.postMessage({ type: 'loaded', modelId, device: 'wasm', dtype: wasmDtype });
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
            ? 'Translating Bangla speech to English (streaming live)...'
            : 'Transcribing Bangla speech to Bangla script (streaming live)...',
      });

      let streamedText = '';
      let streamer;
      if (typeof WhisperTextStreamer === 'function' && transcriber?.tokenizer) {
        try {
          streamer = new WhisperTextStreamer(transcriber.tokenizer, {
            skip_prompt: true,
            callback_function: (textPiece) => {
              if (!textPiece) return;
              streamedText += textPiece;
              self.postMessage({
                type: 'stream',
                requestId,
                text: streamedText.trimStart(),
              });
            },
          });
        } catch {
          streamer = undefined;
        }
      }

      const options = {
        language: 'bengali',
        task,
        chunk_length_s: 30,
        stride_length_s: 5,
        return_timestamps: true,
      };
      if (streamer) {
        options.streamer = streamer;
      }

      const result = await transcriber(audio, options);

      self.postMessage({
        type: 'result',
        requestId,
        task,
        device: activeDevice,
        text: (result?.text || streamedText || '').trim(),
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
