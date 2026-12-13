import {
  pipeline,
  env,
  WhisperTextStreamer,
} from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3';

const BANGLA_ASR_MODEL_ID = 'shamim1122/whisper-small-bangla-onnx';
const DEFAULT_MODEL_ID = BANGLA_ASR_MODEL_ID;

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
  if (modelId === BANGLA_ASR_MODEL_ID) {
    return 'q8';
  }
  if (device === 'webgpu') {
    return modelId.startsWith('onnx-community/') ? 'q4' : 'fp32';
  }
  return 'q8';
}

function formatDtypeLabel(dtype) {
  return typeof dtype === 'string' ? dtype : `${dtype.encoder_model}/${dtype.decoder_model_merged}`;
}

function collapseRepetitionLoops(text) {
  if (!text) return '';
  let cleaned = text.replace(/\s+/g, ' ').trim();
  // Collapse consecutive repeated multi-word phrases/sentences (3+ times in a row)
  cleaned = cleaned.replace(/(.{8,}?)(?:\s+\1){2,}/gi, '$1');
  // Collapse consecutive repeated short 1-4 word bursts (4+ times in a row)
  cleaned = cleaned.replace(/(\b[^\s,.!?।]+(?:\s+[^\s,.!?।]+){0,3})(?:\s+\1){3,}/gi, '$1');
  return cleaned.trim();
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
    const allowWebGPU = preference === 'webgpu' && modelId !== BANGLA_ASR_MODEL_ID;
    const tryWebGPU = allowWebGPU ? await detectWebGPU() : false;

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
      await ensureModelLoaded(msg.modelId || DEFAULT_MODEL_ID, msg.preference || 'webgpu');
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
      task = 'transcribe',
      modelId = DEFAULT_MODEL_ID,
      preference = 'webgpu',
    } = msg;
    try {
      await ensureModelLoaded(modelId, preference);

      const isBanglaFineTuned = modelId === BANGLA_ASR_MODEL_ID;
      const effectiveTask = isBanglaFineTuned ? 'transcribe' : task;

      self.postMessage({
        type: 'status',
        phase: 'inferring',
        device: activeDevice,
        message:
          effectiveTask === 'translate'
            ? 'ইংরেজিতে অনুবাদ হচ্ছে (Translating live)...'
            : 'বাংলা লেখা তৈরি হচ্ছে (Transcribing live)...',
      });

      if (isBanglaFineTuned) {
        const sampleRate = 16000;
        const segmentLen = 20 * sampleRate;
        const texts = [];
        for (let offset = 0; offset < audio.length; offset += segmentLen) {
          const slice = audio.slice(offset, Math.min(offset + segmentLen, audio.length));
          if (slice.length < sampleRate * 0.25) continue;
          const segResult = await transcriber(slice, {
            language: 'bengali',
            task: 'transcribe',
          });
          const segText = collapseRepetitionLoops(segResult?.text || '');
          if (segText) {
            texts.push(segText);
            self.postMessage({
              type: 'stream',
              requestId,
              text: texts.join(' '),
            });
          }
        }
        self.postMessage({
          type: 'result',
          requestId,
          task: 'transcribe',
          device: activeDevice,
          text: collapseRepetitionLoops(texts.join(' ')),
          chunks: [],
        });
        return;
      }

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
                text: collapseRepetitionLoops(streamedText),
              });
            },
          });
        } catch {
          streamer = undefined;
        }
      }

      const options = {
        language: 'bengali',
        task: effectiveTask,
        chunk_length_s: 20,
        stride_length_s: 3,
        condition_on_previous_text: false,
        compression_ratio_threshold: 2.4,
        no_speech_threshold: 0.6,
        return_timestamps: true,
      };
      if (streamer) {
        options.streamer = streamer;
      }

      const result = await transcriber(audio, options);
      const finalText = collapseRepetitionLoops(result?.text || streamedText || '');
      const cleanChunks = Array.isArray(result?.chunks)
        ? result.chunks
            .map((c) => ({
              ...c,
              text: collapseRepetitionLoops(c?.text || ''),
            }))
            .filter((c) => c.text.length > 0)
        : [];

      self.postMessage({
        type: 'result',
        requestId,
        task: effectiveTask,
        device: activeDevice,
        text: finalText,
        chunks: cleanChunks,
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
