const TARGET_SAMPLE_RATE = 16000;
const ACCEPTED_EXTENSIONS = ['.mp3', '.wav', '.m4a', '.ogg', '.webm'];

const els = {
  modelBadge: document.getElementById('modelBadge'),
  modelBadgeDot: document.getElementById('modelBadgeDot'),
  modelBadgeText: document.getElementById('modelBadgeText'),
  runtimeCapabilityNote: document.getElementById('runtimeCapabilityNote'),
  activeModelLabel: document.getElementById('activeModelLabel'),
  modelSelect: document.getElementById('modelSelect'),
  runtimeSelect: document.getElementById('runtimeSelect'),
  loadModelBtn: document.getElementById('loadModelBtn'),
  stopLoadBtn: document.getElementById('stopLoadBtn'),
  progressLabel: document.getElementById('progressLabel'),
  progressPercent: document.getElementById('progressPercent'),
  progressBarWrapper: document.getElementById('progressBarWrapper'),
  progressBarFill: document.getElementById('progressBarFill'),

  dropZone: document.getElementById('dropZone'),
  audioFileInput: document.getElementById('audioFileInput'),
  recordBtn: document.getElementById('recordBtn'),
  recordBtnDot: document.getElementById('recordBtnDot'),
  recordBtnText: document.getElementById('recordBtnText'),
  recordStatus: document.getElementById('recordStatus'),
  micIconRing: document.getElementById('micIconRing'),
  micModeSelect: document.getElementById('micModeSelect'),

  audioPreviewBox: document.getElementById('audioPreviewBox'),
  audioFileName: document.getElementById('audioFileName'),
  audioMeta: document.getElementById('audioMeta'),
  audioPlayer: document.getElementById('audioPlayer'),
  processBtn: document.getElementById('processBtn'),
  errorBanner: document.getElementById('errorBanner'),

  taskHint: document.getElementById('taskHint'),
  taskRadios: document.querySelectorAll('input[name="taskMode"]'),
  processingBanner: document.getElementById('processingBanner'),
  processingMessage: document.getElementById('processingMessage'),
  processingTimer: document.getElementById('processingTimer'),
  stopProcessingBtn: document.getElementById('stopProcessingBtn'),
  outputText: document.getElementById('outputText'),
  copyBtn: document.getElementById('copyBtn'),
  copyBtnText: document.getElementById('copyBtnText'),
  downloadTxtBtn: document.getElementById('downloadTxtBtn'),
  downloadSrtBtn: document.getElementById('downloadSrtBtn'),
  inAppTranslateBtn: document.getElementById('inAppTranslateBtn'),
  googleTranslateBtn: document.getElementById('googleTranslateBtn'),
  englishBox: document.getElementById('englishBox'),
  englishText: document.getElementById('englishText'),
  copyEnglishBtn: document.getElementById('copyEnglishBtn'),
  downloadEnglishTxtBtn: document.getElementById('downloadEnglishTxtBtn'),
  wordCount: document.getElementById('wordCount'),
  segmentsDetails: document.getElementById('segmentsDetails'),
  segmentCount: document.getElementById('segmentCount'),
  segmentsList: document.getElementById('segmentsList'),
};

const state = {
  worker: null,
  modelLoaded: false,
  isModelLoading: false,
  isProcessing: false,
  isRecording: false,
  loadedModelId: null,
  loadedPreference: null,
  task: 'transcribe',
  currentAudio: null, // { name, baseName, blob, objectUrl, duration, samples }
  lastResult: null,   // { text, chunks, task }
  requestCounter: 0,
  activeRequestId: 0,
  fileProgress: new Map(),
  mediaRecorder: null,
  mediaStream: null,
  recordedChunks: [],
  recordTimerId: null,
  recordStartedAt: 0,
  speechRecognition: null,
  shouldKeepListening: false,
  processTimerId: null,
  processStartedAt: 0,
  copyResetTimerId: null,
};

// ---------- Formatting Helpers ----------

function formatDuration(seconds) {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function formatBytesMB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatSrtTime(seconds) {
  const totalMs = Math.max(0, Math.round((Number(seconds) || 0) * 1000));
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const secs = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const mins = totalMin % 60;
  const hrs = Math.floor(totalMin / 60);

  return (
    `${String(hrs).padStart(2, '0')}:` +
    `${String(mins).padStart(2, '0')}:` +
    `${String(secs).padStart(2, '0')},` +
    `${String(ms).padStart(3, '0')}`
  );
}

function buildSrtContent(chunks, fallbackText, fallbackDuration) {
  const validChunks = (Array.isArray(chunks) ? chunks : []).filter(
    (c) => c && typeof c.text === 'string' && c.text.trim().length > 0
  );

  if (validChunks.length === 0) {
    const cleanText = (fallbackText || '').trim();
    if (!cleanText) return '';
    const endSec = fallbackDuration > 0 ? fallbackDuration : 5;
    return `1\n00:00:00,000 --> ${formatSrtTime(endSec)}\n${cleanText}\n`;
  }

  return validChunks
    .map((chunk, idx) => {
      const [rawStart, rawEnd] = Array.isArray(chunk.timestamp) ? chunk.timestamp : [0, null];
      const start = Number.isFinite(rawStart) ? rawStart : 0;
      const end =
        Number.isFinite(rawEnd) && rawEnd > start
          ? rawEnd
          : fallbackDuration > start
            ? fallbackDuration
            : start + 2;

      return `${idx + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${chunk.text.trim()}\n`;
    })
    .join('\n');
}

function stripExtension(filename) {
  const idx = filename.lastIndexOf('.');
  return idx > 0 ? filename.slice(0, idx) : filename;
}

// ---------- UI State Helpers ----------

function showError(message) {
  els.errorBanner.textContent = message;
  els.errorBanner.classList.remove('hidden');
}

function clearError() {
  els.errorBanner.textContent = '';
  els.errorBanner.classList.add('hidden');
}

function setBadge(variant, text) {
  const dotColors = {
    idle: 'bg-slate-400',
    loading: 'bg-amber-500 animate-pulse',
    ready: 'bg-emerald-500',
    error: 'bg-rose-500',
  };
  els.modelBadgeDot.className = `h-2 w-2 rounded-full ${dotColors[variant] || dotColors.idle}`;
  els.modelBadgeText.textContent = text;
}

function setProgress(percent, label) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  els.progressBarFill.style.width = `${clamped}%`;
  els.progressBarWrapper.setAttribute('aria-valuenow', String(clamped));
  els.progressPercent.textContent = `${clamped}%`;
  if (label) {
    els.progressLabel.textContent = label;
  }
}

function updateTaskUI() {
  const isTranslate = state.task === 'translate';
  els.taskHint.innerHTML = `Active mode: <code class="rounded bg-slate-100 px-1 py-0.5 text-slate-700">language: "bengali", task: "${state.task}"</code>`;
  els.processBtn.textContent = isTranslate
    ? 'Translate to English / ইংরেজি করুন'
    : 'বাংলা লেখায় রূপান্তর করুন';
  if (!state.copyResetTimerId) {
    els.copyBtnText.textContent = isTranslate ? 'Copy English Text' : 'বাংলা লেখা কপি করুন';
  }
}

function updateControlsAvailability() {
  const busy = state.isProcessing || state.isModelLoading;
  const configChanged =
    state.modelLoaded &&
    (state.loadedModelId !== els.modelSelect.value ||
      state.loadedPreference !== els.runtimeSelect.value);

  els.loadModelBtn.disabled = busy || (state.modelLoaded && !configChanged);
  if (state.isModelLoading) {
    els.loadModelBtn.textContent = 'Loading…';
  } else if (state.modelLoaded && !configChanged) {
    els.loadModelBtn.textContent = 'Model Loaded';
  } else if (configChanged) {
    els.loadModelBtn.textContent = 'Reload Model';
  } else {
    els.loadModelBtn.textContent = 'Load Model';
  }

  if (busy) {
    els.stopLoadBtn.classList.remove('hidden');
    els.stopLoadBtn.classList.add('inline-flex');
  } else {
    els.stopLoadBtn.classList.add('hidden');
    els.stopLoadBtn.classList.remove('inline-flex');
  }

  els.modelSelect.disabled = busy;
  els.runtimeSelect.disabled = busy;
  els.processBtn.disabled = busy || !state.currentAudio || state.isRecording;
  els.recordBtn.disabled = state.isProcessing;

  for (const radio of els.taskRadios) {
    radio.disabled = state.isProcessing;
  }

  const hasOutput = Boolean(els.outputText.value.trim());
  els.copyBtn.disabled = !hasOutput;
  els.downloadTxtBtn.disabled = !hasOutput;
  els.downloadSrtBtn.disabled = !hasOutput;
  els.inAppTranslateBtn.disabled = !hasOutput || state.isProcessing;
  els.googleTranslateBtn.disabled = !hasOutput;
}

function startProcessingTimer(message) {
  stopProcessingTimer();
  state.processStartedAt = performance.now();
  els.processingMessage.textContent = message;
  els.processingTimer.textContent = '0.0s';
  els.processingBanner.classList.remove('hidden');
  els.processingBanner.classList.add('flex');

  state.processTimerId = window.setInterval(() => {
    const elapsed = (performance.now() - state.processStartedAt) / 1000;
    els.processingTimer.textContent = `${elapsed.toFixed(1)}s`;
  }, 100);
}

function stopProcessingTimer() {
  if (state.processTimerId !== null) {
    clearInterval(state.processTimerId);
    state.processTimerId = null;
  }
  els.processingBanner.classList.add('hidden');
  els.processingBanner.classList.remove('flex');
}

function renderOutput(result) {
  const text = (result?.text || '').trim();
  state.lastResult = result;
  els.outputText.value = text;

  const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
  els.wordCount.textContent = `${words} ${words === 1 ? 'word' : 'words'}`;

  const chunks = Array.isArray(result?.chunks)
    ? result.chunks.filter((c) => c && typeof c.text === 'string' && c.text.trim())
    : [];

  els.segmentsList.textContent = '';
  if (chunks.length > 0) {
    els.segmentCount.textContent = String(chunks.length);
    for (const chunk of chunks) {
      const [start, end] = Array.isArray(chunk.timestamp) ? chunk.timestamp : [0, null];
      const li = document.createElement('li');
      li.className = 'flex flex-col gap-1 py-2 sm:flex-row sm:gap-3';

      const timeSpan = document.createElement('span');
      timeSpan.className = 'font-mono text-[11px] text-emerald-700 shrink-0 tabular-nums';
      const startLabel = formatDuration(start ?? 0);
      const endLabel = Number.isFinite(end) ? formatDuration(end) : 'end';
      timeSpan.textContent = `[${startLabel} → ${endLabel}]`;

      const textSpan = document.createElement('span');
      textSpan.className = 'text-slate-800';
      textSpan.dir = 'auto';
      textSpan.textContent = chunk.text.trim();

      li.append(timeSpan, textSpan);
      els.segmentsList.appendChild(li);
    }
    els.segmentsDetails.classList.remove('hidden');
  } else {
    els.segmentsDetails.classList.add('hidden');
  }

  updateControlsAvailability();
}

// ---------- Worker Lifecycle & Progress ----------

function handleWorkerProgress(info) {
  if (!info) return;
  const { status, file, progress, loaded, total } = info;

  if (status === 'initiate' || status === 'download') {
    if (file && !state.fileProgress.has(file)) {
      state.fileProgress.set(file, {
        loaded: 0,
        total: Number(total) || 0,
        percent: 0,
        done: false,
      });
    }
    const shortName = file ? file.split('/').pop() : 'model files';
    setProgress(computeAggregateProgress().percent, `Preparing ${shortName}…`);
    return;
  }

  if (status === 'progress' && file) {
    const entry = state.fileProgress.get(file) || { loaded: 0, total: 0, percent: 0, done: false };
    if (Number.isFinite(loaded)) entry.loaded = loaded;
    if (Number.isFinite(total) && total > 0) entry.total = total;
    if (Number.isFinite(progress)) entry.percent = progress;
    state.fileProgress.set(file, entry);

    const agg = computeAggregateProgress();
    const shortName = file.split('/').pop();
    const sizeNote =
      agg.totalBytes > 0
        ? ` (${formatBytesMB(agg.loadedBytes)} / ${formatBytesMB(agg.totalBytes)})`
        : '';
    setProgress(agg.percent, `Downloading ${shortName}${sizeNote}…`);
    return;
  }

  if (status === 'done' && file) {
    const entry = state.fileProgress.get(file) || { loaded: 0, total: 0, percent: 100, done: true };
    entry.done = true;
    entry.percent = 100;
    if (entry.total > 0) entry.loaded = entry.total;
    state.fileProgress.set(file, entry);

    const agg = computeAggregateProgress();
    const shortName = file.split('/').pop();
    setProgress(agg.percent, `Loaded ${shortName}`);
  }
}

function computeAggregateProgress() {
  let loadedBytes = 0;
  let totalBytes = 0;
  let percentSum = 0;
  let count = 0;

  for (const item of state.fileProgress.values()) {
    count += 1;
    if (item.total > 0) {
      totalBytes += item.total;
      loadedBytes += item.done ? item.total : Math.min(item.loaded, item.total);
    }
    const itemPct = item.done
      ? 100
      : item.total > 0
        ? (item.loaded / item.total) * 100
        : item.percent || 0;
    percentSum += itemPct;
  }

  if (count === 0) {
    return { percent: 0, loadedBytes: 0, totalBytes: 0 };
  }

  const percent = totalBytes > 0 ? (loadedBytes / totalBytes) * 100 : percentSum / count;
  return { percent, loadedBytes, totalBytes };
}

function ensureWorker() {
  if (state.worker) return state.worker;

  const worker = new Worker('./worker.js', { type: 'module' });

  worker.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg) return;

    switch (msg.type) {
      case 'progress':
        handleWorkerProgress(msg.data);
        break;

      case 'status':
        if (msg.phase === 'loading' || msg.phase === 'fallback') {
          state.isModelLoading = true;
          setBadge('loading', `Loading (${msg.device?.toUpperCase() || 'AI'})…`);
          els.progressLabel.textContent = msg.message;
          if (state.isProcessing) {
            els.processingMessage.textContent = msg.message;
          }
          updateControlsAvailability();
        } else if (msg.phase === 'inferring') {
          els.processingMessage.textContent = msg.message;
        }
        break;

      case 'loaded':
        state.isModelLoading = false;
        state.modelLoaded = true;
        state.loadedModelId = msg.modelId || els.modelSelect.value;
        state.loadedPreference = els.runtimeSelect.value;
        els.activeModelLabel.textContent = state.loadedModelId;
        setBadge('ready', `Ready · ${msg.device.toUpperCase()} (${msg.dtype})`);
        setProgress(
          100,
          `Model ready (${state.loadedModelId} · ${msg.device.toUpperCase()} ${msg.dtype}) — cached locally in your browser.`
        );
        updateControlsAvailability();
        break;

      case 'stream':
        if (msg.requestId !== state.activeRequestId) return;
        els.outputText.value = msg.text || '';
        {
          const liveWords = msg.text ? msg.text.trim().split(/\s+/).filter(Boolean).length : 0;
          els.wordCount.textContent = `${liveWords} ${liveWords === 1 ? 'word' : 'words'}`;
        }
        break;

      case 'result':
        if (msg.requestId !== state.activeRequestId) return;
        state.isProcessing = false;
        stopProcessingTimer();
        renderOutput({ text: msg.text, chunks: msg.chunks, task: msg.task });
        break;

      case 'error':
        if (msg.requestId && msg.requestId !== state.activeRequestId) return;
        state.isModelLoading = false;
        state.isProcessing = false;
        stopProcessingTimer();
        setBadge('error', 'Error');
        showError(msg.message || 'An unexpected error occurred during processing.');
        updateControlsAvailability();
        break;
    }
  });

  worker.addEventListener('error', (err) => {
    state.isModelLoading = false;
    state.isProcessing = false;
    stopProcessingTimer();
    setBadge('error', 'Worker error');
    showError(
      `Worker failed to run (${err.message || 'unknown error'}). Make sure you serve this site over HTTPS or localhost.`
    );
    updateControlsAvailability();
  });

  state.worker = worker;
  return worker;
}

function triggerModelLoad() {
  clearError();
  const worker = ensureWorker();
  const modelId = els.modelSelect.value;
  const preference = els.runtimeSelect.value;

  if (
    state.modelLoaded &&
    state.loadedModelId === modelId &&
    state.loadedPreference === preference
  ) {
    return;
  }

  state.modelLoaded = false;
  state.isModelLoading = true;
  state.fileProgress.clear();
  els.activeModelLabel.textContent = modelId;
  setBadge('loading', 'Downloading model…');
  setProgress(0, `Connecting to Hugging Face Hub (${modelId})…`);
  updateControlsAvailability();

  worker.postMessage({ type: 'load', modelId, preference });
}

function stopAllWork() {
  if (state.isRecording) {
    stopRecording();
  }

  const wasBusy = state.isModelLoading || state.isProcessing;
  if (state.worker) {
    state.worker.terminate();
    state.worker = null;
  }

  state.activeRequestId += 1;
  state.isModelLoading = false;
  state.isProcessing = false;
  state.modelLoaded = false;
  state.loadedModelId = null;
  state.loadedPreference = null;
  stopProcessingTimer();

  if (wasBusy) {
    setBadge('idle', 'Stopped (থামানো হয়েছে)');
    els.progressLabel.textContent =
      'থামানো হয়েছে — আবার শুরু করতে Load Model বা অডিও দিন।';
  }

  const partial = els.outputText.value.trim();
  if (partial && !state.lastResult) {
    state.lastResult = { text: partial, chunks: [], task: state.task };
  }

  updateControlsAvailability();
}

// ---------- Audio Decoding & Processing ----------

async function decodeAndResampleAudio(blobOrFile) {
  const arrayBuffer = await blobOrFile.arrayBuffer();
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API is not supported in this browser.');
  }

  const decodeCtx = new AudioCtx();
  let decoded;
  try {
    decoded = await decodeCtx.decodeAudioData(arrayBuffer);
  } catch {
    throw new Error(
      'Could not decode this audio file. Try a standard MP3, WAV, M4A, or OGG file.'
    );
  } finally {
    await decodeCtx.close().catch(() => {});
  }

  if (!decoded || decoded.duration <= 0 || decoded.length === 0) {
    throw new Error('The audio clip appears to be empty.');
  }

  const targetLength = Math.max(1, Math.ceil(decoded.duration * TARGET_SAMPLE_RATE));
  const offlineCtx = new OfflineAudioContext(1, targetLength, TARGET_SAMPLE_RATE);
  const source = offlineCtx.createBufferSource();
  source.buffer = decoded;
  source.connect(offlineCtx.destination);
  source.start(0);

  const rendered = await offlineCtx.startRendering();
  return trimSilence(rendered.getChannelData(0), TARGET_SAMPLE_RATE, decoded.duration);
}

function trimSilence(samples, sampleRate, originalDuration) {
  const threshold = 0.008;
  let maxAbs = 0;
  let firstActive = -1;
  let lastActive = -1;

  for (let i = 0; i < samples.length; i++) {
    const abs = Math.abs(samples[i]);
    if (abs > maxAbs) maxAbs = abs;
    if (abs > threshold) {
      if (firstActive === -1) firstActive = i;
      lastActive = i;
    }
  }

  if (maxAbs < 0.005 || firstActive === -1) {
    throw new Error('অডিওতে কোনো স্পষ্ট কথা পাওয়া যায়নি (Audio is silent or too quiet).');
  }

  const pad = Math.floor(0.25 * sampleRate);
  const start = Math.max(0, firstActive - pad);
  const end = Math.min(samples.length, lastActive + pad);
  const trimmed = samples.slice(start, end);

  if (trimmed.length < Math.floor(0.2 * sampleRate)) {
    throw new Error('অডিওটি খুব ছোট বা নীরব (Audio clip is too short or silent).');
  }

  return {
    samples: trimmed,
    duration: Math.min(originalDuration, trimmed.length / sampleRate),
  };
}

function isValidAudioFile(file) {
  if (!file) return false;
  if (file.type && file.type.startsWith('audio/')) return true;
  const lower = file.name.toLowerCase();
  return ACCEPTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

async function setActiveAudio(blob, filename) {
  clearError();
  const { samples, duration } = await decodeAndResampleAudio(blob);

  if (state.currentAudio?.objectUrl) {
    URL.revokeObjectURL(state.currentAudio.objectUrl);
  }

  const objectUrl = URL.createObjectURL(blob);
  state.currentAudio = {
    name: filename,
    baseName: stripExtension(filename),
    blob,
    objectUrl,
    duration,
    samples,
  };

  els.audioPlayer.src = objectUrl;
  els.audioFileName.textContent = filename;
  els.audioMeta.textContent = `Duration: ${formatDuration(duration)} · Resampled to 16 kHz mono`;
  els.audioPreviewBox.classList.remove('hidden');

  updateControlsAvailability();
  runInference();
}

function runInference() {
  if (!state.currentAudio || state.isProcessing || state.isRecording) return;
  clearError();

  const worker = ensureWorker();
  const modelId = els.modelSelect.value;
  const preference = els.runtimeSelect.value;
  const needsLoad =
    !state.modelLoaded ||
    state.loadedModelId !== modelId ||
    state.loadedPreference !== preference;

  if (needsLoad) {
    state.modelLoaded = false;
    if (!state.isModelLoading) {
      state.isModelLoading = true;
      state.fileProgress.clear();
      els.activeModelLabel.textContent = modelId;
      setBadge('loading', 'Loading model…');
      setProgress(0, `Preparing ${modelId}…`);
    }
  }

  state.isProcessing = true;
  state.activeRequestId = ++state.requestCounter;
  state.lastResult = null;
  els.outputText.value = '';
  els.wordCount.textContent = '0 words';
  els.segmentsDetails.classList.add('hidden');
  els.englishBox.classList.add('hidden');
  els.englishText.value = '';
  updateControlsAvailability();

  const statusText = !needsLoad
    ? state.task === 'translate'
      ? 'Translating Bangla speech to English…'
      : 'Transcribing Bangla speech to Bangla script…'
    : `Downloading & initializing ${modelId}…`;
  startProcessingTimer(statusText);

  // Transfer a fresh copy so state.currentAudio.samples remains intact for mode switches
  const audioCopy = new Float32Array(state.currentAudio.samples);
  worker.postMessage(
    {
      type: 'transcribe',
      requestId: state.activeRequestId,
      audio: audioCopy,
      task: state.task,
      modelId,
      preference,
    },
    [audioCopy.buffer]
  );
}

// ---------- File Drag & Drop / Picker ----------

async function handleSelectedFile(file) {
  if (!file) return;
  if (!isValidAudioFile(file)) {
    showError('Unsupported file type. Please upload an MP3, WAV, M4A, or OGG audio file.');
    return;
  }
  try {
    await setActiveAudio(file, file.name);
  } catch (err) {
    showError(err?.message || 'Unable to load audio file.');
  }
}

els.dropZone.addEventListener('click', () => {
  els.audioFileInput.click();
});

els.dropZone.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    els.audioFileInput.click();
  }
});

els.audioFileInput.addEventListener('change', (event) => {
  const file = event.target.files?.[0];
  if (file) {
    handleSelectedFile(file);
  }
  els.audioFileInput.value = '';
});

els.dropZone.addEventListener('dragover', (event) => {
  event.preventDefault();
  els.dropZone.classList.add('border-emerald-500', 'bg-emerald-50/70');
});

els.dropZone.addEventListener('dragleave', (event) => {
  if (!els.dropZone.contains(event.relatedTarget)) {
    els.dropZone.classList.remove('border-emerald-500', 'bg-emerald-50/70');
  }
});

els.dropZone.addEventListener('drop', (event) => {
  event.preventDefault();
  els.dropZone.classList.remove('border-emerald-500', 'bg-emerald-50/70');
  const file = event.dataTransfer?.files?.[0];
  if (file) {
    handleSelectedFile(file);
  }
});

// ---------- Live Microphone Recording ----------

function pickSupportedMimeType() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || '';
}

function stopMediaTracks() {
  if (state.mediaStream) {
    for (const track of state.mediaStream.getTracks()) {
      track.stop();
    }
    state.mediaStream = null;
  }
}

function setRecordingUI(active) {
  state.isRecording = active;
  if (active) {
    els.recordBtn.classList.remove('bg-rose-600', 'hover:bg-rose-700');
    els.recordBtn.classList.add('bg-slate-900', 'hover:bg-slate-800');
    els.recordBtnDot.classList.remove('hidden');
    els.recordBtnText.textContent = 'রেকর্ড বন্ধ করুন (Stop)';
    els.micIconRing.classList.add('ring-4', 'ring-rose-200', 'scale-105');
    els.recordStatus.textContent = 'Recording: 0:00';
  } else {
    els.recordBtn.classList.add('bg-rose-600', 'hover:bg-rose-700');
    els.recordBtn.classList.remove('bg-slate-900', 'hover:bg-slate-800');
    els.recordBtnDot.classList.add('hidden');
    els.recordBtnText.textContent = 'বাংলা রেকর্ড করুন (Record)';
    els.micIconRing.classList.remove('ring-4', 'ring-rose-200', 'scale-105');
    els.recordStatus.textContent = 'ক্লিক করে সরাসরি মাইক্রোফোনে বাংলায় বলুন';
  }
  els.micModeSelect.disabled = active;
  updateControlsAvailability();
}

function getSpeechRecognitionCtor() {
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

function startInstantVoiceTyping() {
  clearError();
  const SpeechRecognitionCtor = getSpeechRecognitionCtor();
  if (!SpeechRecognitionCtor) {
    showError(
      'এই ব্রাউজারে Instant Voice Typing নেই — নিচে "Record Clip for Offline AI Model" বেছে নিন।'
    );
    return;
  }

  const recognition = new SpeechRecognitionCtor();
  recognition.lang = 'bn-BD';
  recognition.continuous = true;
  recognition.interimResults = true;

  let finalTranscript = '';
  let autoFallbackToWhisper = false;
  state.speechRecognition = recognition;
  state.shouldKeepListening = true;
  state.lastResult = null;
  els.outputText.value = '';
  els.wordCount.textContent = '0 words';
  els.segmentsDetails.classList.add('hidden');
  els.englishBox.classList.add('hidden');
  els.englishText.value = '';

  state.recordStartedAt = Date.now();
  setRecordingUI(true);
  els.recordStatus.textContent = 'শুনছি… বাংলায় কথা বলুন (0:00)';

  state.recordTimerId = window.setInterval(() => {
    const secs = (Date.now() - state.recordStartedAt) / 1000;
    els.recordStatus.textContent = `শুনছি… (${formatDuration(secs)})`;
  }, 250);

  recognition.addEventListener('result', (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const piece = event.results[i]?.[0]?.transcript || '';
      if (event.results[i].isFinal) {
        finalTranscript += `${piece.trim()} `;
      } else {
        interim += piece;
      }
    }
    const combined = `${finalTranscript}${interim}`.trim();
    els.outputText.value = combined;
    const words = combined ? combined.split(/\s+/).filter(Boolean).length : 0;
    els.wordCount.textContent = `${words} ${words === 1 ? 'word' : 'words'}`;
    updateControlsAvailability();
  });

  recognition.addEventListener('error', (event) => {
    if (event.error === 'no-speech') return;
    state.shouldKeepListening = false;
    if (event.error === 'not-allowed') {
      showError('মাইক্রোফোন অনুমতি দেওয়া হয়নি — ব্রাউজার সেটিংস থেকে Mic Allow করুন।');
    } else if (
      (event.error === 'network' || event.error === 'service-not-allowed') &&
      !finalTranscript.trim()
    ) {
      autoFallbackToWhisper = true;
    } else if (event.error !== 'aborted') {
      showError(
        `Instant Voice ত্রুটি (${event.error})। অফলাইন মোডের জন্য "Record Clip for Offline AI Model" ব্যবহার করুন।`
      );
    }
  });

  recognition.addEventListener('end', () => {
    if (state.shouldKeepListening) {
      try {
        recognition.start();
        return;
      } catch {
        state.shouldKeepListening = false;
      }
    }

    if (state.recordTimerId !== null) {
      clearInterval(state.recordTimerId);
      state.recordTimerId = null;
    }
    state.speechRecognition = null;
    setRecordingUI(false);

    if (autoFallbackToWhisper) {
      els.micModeSelect.value = 'whisper';
      startRecording();
      return;
    }

    const text = els.outputText.value.trim();
    if (text) {
      state.lastResult = { text, chunks: [], task: 'transcribe' };
    }
    updateControlsAvailability();
  });

  try {
    recognition.start();
  } catch (err) {
    state.shouldKeepListening = false;
    state.speechRecognition = null;
    if (state.recordTimerId !== null) {
      clearInterval(state.recordTimerId);
      state.recordTimerId = null;
    }
    setRecordingUI(false);
    showError(err?.message || 'Could not start live voice recognition.');
  }
}

async function startRecording() {
  clearError();
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    showError('Microphone recording is unavailable in this browser or requires HTTPS / localhost.');
    return;
  }

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
      },
    });
  } catch (err) {
    showError(
      err?.name === 'NotAllowedError'
        ? 'Microphone permission was denied. Allow mic access in your browser settings and try again.'
        : `Could not access microphone: ${err?.message || 'unknown error'}`
    );
    return;
  }

  state.mediaStream = stream;
  state.recordedChunks = [];

  const mimeType = pickSupportedMimeType();
  const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  state.mediaRecorder = recorder;

  recorder.addEventListener('dataavailable', (event) => {
    if (event.data && event.data.size > 0) {
      state.recordedChunks.push(event.data);
    }
  });

  recorder.addEventListener('stop', async () => {
    if (state.recordTimerId !== null) {
      clearInterval(state.recordTimerId);
      state.recordTimerId = null;
    }
    stopMediaTracks();
    setRecordingUI(false);

    const blobType = recorder.mimeType || mimeType || 'audio/webm';
    const blob = new Blob(state.recordedChunks, { type: blobType });
    state.recordedChunks = [];

    if (blob.size === 0) {
      showError('Recording captured no audio data. Please try again.');
      return;
    }

    const ext = blobType.includes('mp4') ? 'm4a' : blobType.includes('ogg') ? 'ogg' : 'webm';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    try {
      await setActiveAudio(blob, `bangla-mic-${stamp}.${ext}`);
    } catch (err) {
      showError(err?.message || 'Failed to decode recorded audio.');
    }
  });

  recorder.start(250);
  state.recordStartedAt = Date.now();
  setRecordingUI(true);

  state.recordTimerId = window.setInterval(() => {
    const secs = (Date.now() - state.recordStartedAt) / 1000;
    els.recordStatus.textContent = `Recording: ${formatDuration(secs)}`;
  }, 250);
}

function stopRecording() {
  state.shouldKeepListening = false;
  if (state.speechRecognition) {
    try {
      state.speechRecognition.stop();
    } catch {
      // Ignore stop race
    }
  }
  if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
    state.mediaRecorder.stop();
  }
}

els.recordBtn.addEventListener('click', () => {
  if (state.isRecording) {
    stopRecording();
  } else if (els.micModeSelect.value === 'instant' && getSpeechRecognitionCtor()) {
    startInstantVoiceTyping();
  } else {
    startRecording();
  }
});

// ---------- Task Toggle, Copy & Export ----------

for (const radio of els.taskRadios) {
  radio.addEventListener('change', (event) => {
    if (!event.target.checked) return;
    state.task = event.target.value;

    if (
      state.task === 'translate' &&
      els.modelSelect.value === 'shamim1122/whisper-small-bangla-onnx'
    ) {
      const hasGpu = 'gpu' in navigator;
      els.modelSelect.value = hasGpu ? 'onnx-community/whisper-small' : 'Xenova/whisper-small';
      els.runtimeSelect.value = hasGpu ? 'webgpu' : 'wasm';
      els.activeModelLabel.textContent = els.modelSelect.value;
    }

    updateTaskUI();
    updateControlsAvailability();

    if (state.currentAudio && state.modelLoaded && !state.isProcessing && !state.isRecording) {
      runInference();
    }
  });
}

els.loadModelBtn.addEventListener('click', triggerModelLoad);
els.stopLoadBtn.addEventListener('click', stopAllWork);
els.stopProcessingBtn.addEventListener('click', stopAllWork);
els.modelSelect.addEventListener('change', () => {
  const modelId = els.modelSelect.value;
  els.activeModelLabel.textContent = modelId;
  if (modelId === 'onnx-community/whisper-small' && 'gpu' in navigator) {
    els.runtimeSelect.value = 'webgpu';
  } else if (
    (modelId === 'shamim1122/whisper-small-bangla-onnx' || modelId.startsWith('Xenova/')) &&
    els.runtimeSelect.value === 'webgpu'
  ) {
    els.runtimeSelect.value = 'wasm';
  }
  updateControlsAvailability();
});
els.runtimeSelect.addEventListener('change', updateControlsAvailability);
els.processBtn.addEventListener('click', runInference);

async function copyOutputText() {
  const text = els.outputText.value.trim();
  if (!text) return;

  try {
    await navigator.clipboard.writeText(text);
  } catch {
    els.outputText.focus();
    els.outputText.select();
    document.execCommand('copy');
  }

  if (state.copyResetTimerId !== null) {
    clearTimeout(state.copyResetTimerId);
  }
  els.copyBtnText.textContent = 'কপি হয়েছে! (Copied)';
  state.copyResetTimerId = window.setTimeout(() => {
    state.copyResetTimerId = null;
    els.copyBtnText.textContent =
      state.task === 'translate' ? 'Copy English Text' : 'বাংলা লেখা কপি করুন';
  }, 2000);
}

function triggerFileDownload(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

els.copyBtn.addEventListener('click', copyOutputText);

function chunkTextByUtf8Bytes(text, maxBytes = 380) {
  const encoder = new TextEncoder();
  const sentences = text
    .split(/(?<=[।.!?\n])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks = [];
  let current = '';

  const pushWordSafe = (piece) => {
    const words = piece.split(/\s+/);
    let buf = '';
    for (const word of words) {
      const candidate = buf ? `${buf} ${word}` : word;
      if (encoder.encode(candidate).length <= maxBytes) {
        buf = candidate;
      } else {
        if (buf) chunks.push(buf);
        buf = word;
      }
    }
    if (buf) chunks.push(buf);
  };

  for (const sentence of sentences) {
    if (encoder.encode(sentence).length > maxBytes) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      pushWordSafe(sentence);
      continue;
    }

    const candidate = current ? `${current} ${sentence}` : sentence;
    if (encoder.encode(candidate).length <= maxBytes) {
      current = candidate;
    } else {
      if (current) chunks.push(current);
      current = sentence;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

async function translateBanglaToEnglishInApp() {
  const text = els.outputText.value.trim();
  if (!text) return;
  clearError();

  els.inAppTranslateBtn.disabled = true;
  els.inAppTranslateBtn.textContent = 'Translating…';
  els.englishBox.classList.remove('hidden');
  els.englishText.value = '';

  try {
    const chunks = chunkTextByUtf8Bytes(text, 380);
    const translatedParts = [];

    for (let i = 0; i < chunks.length; i++) {
      const params = new URLSearchParams({
        q: chunks[i],
        langpair: 'bn|en',
      });
      const res = await fetch(`https://api.mymemory.translated.net/get?${params.toString()}`);
      if (!res.ok) {
        throw new Error(`Translation service error (${res.status})`);
      }
      const data = await res.json();
      if (data?.responseStatus && Number(data.responseStatus) !== 200) {
        throw new Error(data?.responseDetails || 'Translation limit reached.');
      }
      const translated = data?.responseData?.translatedText || '';
      translatedParts.push(translated.trim());
      els.englishText.value = translatedParts.filter(Boolean).join(' ');
    }
  } catch (err) {
    showError(
      `In-app translation failed (${err?.message || 'network error'}). Use the "Google Translate" button next to it.`
    );
  } finally {
    els.inAppTranslateBtn.textContent = 'Auto English (In-App)';
    updateControlsAvailability();
  }
}

els.inAppTranslateBtn.addEventListener('click', translateBanglaToEnglishInApp);

els.copyEnglishBtn.addEventListener('click', async () => {
  const text = els.englishText.value.trim();
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    els.englishText.focus();
    els.englishText.select();
    document.execCommand('copy');
  }
  els.copyEnglishBtn.textContent = 'Copied!';
  window.setTimeout(() => {
    els.copyEnglishBtn.textContent = 'Copy English';
  }, 2000);
});

els.downloadEnglishTxtBtn.addEventListener('click', () => {
  const text = els.englishText.value.trim();
  if (!text) return;
  const base = state.currentAudio?.baseName || 'transcript';
  triggerFileDownload(`${text}\n`, `${base}-english.txt`, 'text/plain;charset=utf-8');
});

els.googleTranslateBtn.addEventListener('click', async () => {
  const text = els.outputText.value.trim();
  if (!text) return;

  const sl = state.task === 'transcribe' ? 'bn' : 'auto';
  const encoded = encodeURIComponent(text);

  if (encoded.length <= 4500) {
    window.open(
      `https://translate.google.com/?sl=${sl}&tl=en&text=${encoded}&op=translate`,
      '_blank',
      'noopener,noreferrer'
    );
    return;
  }

  try {
    await navigator.clipboard.writeText(text);
  } catch {
    els.outputText.focus();
    els.outputText.select();
    document.execCommand('copy');
  }
  showError(
    'লেখাটি বড় হওয়ায় ক্লিপবোর্ডে কপি করা হয়েছে — Google Translate ট্যাবে গিয়ে Paste (Ctrl+V) করুন।'
  );
  window.open(
    `https://translate.google.com/?sl=${sl}&tl=en&op=translate`,
    '_blank',
    'noopener,noreferrer'
  );
});

els.downloadTxtBtn.addEventListener('click', () => {
  const text = els.outputText.value.trim();
  if (!text) return;
  const suffix = state.task === 'translate' ? 'english' : 'bangla';
  const base = state.currentAudio?.baseName || 'transcript';
  triggerFileDownload(`${text}\n`, `${base}-${suffix}.txt`, 'text/plain;charset=utf-8');
});

els.downloadSrtBtn.addEventListener('click', () => {
  const text = els.outputText.value.trim();
  if (!text) return;
  const suffix = state.task === 'translate' ? 'english' : 'bangla';
  const base = state.currentAudio?.baseName || 'transcript';
  const srt = buildSrtContent(
    state.lastResult?.chunks,
    text,
    state.currentAudio?.duration || 5
  );
  triggerFileDownload(srt, `${base}-${suffix}.srt`, 'application/x-subrip;charset=utf-8');
});

// ---------- Startup Capability Check ----------

async function init() {
  const isEdge = /\bEdg\//i.test(navigator.userAgent);
  const hasSpeechApi = Boolean(getSpeechRecognitionCtor());
  if (!hasSpeechApi || isEdge) {
    const instantOpt = els.micModeSelect.querySelector('option[value="instant"]');
    if (instantOpt && !hasSpeechApi) {
      instantOpt.disabled = true;
      instantOpt.textContent = 'Instant Voice (এই ব্রাউজারে সাপোর্ট নেই)';
    }
    els.micModeSelect.value = 'whisper';
  }

  updateTaskUI();
  updateControlsAvailability();

  if ('gpu' in navigator) {
    try {
      const adapter = await navigator.gpu.requestAdapter();
      els.runtimeCapabilityNote.textContent = adapter
        ? 'WebGPU পাওয়া গেছে (চাইলে WebGPU মোড বেছে নিতে পারেন)'
        : 'WebGPU পাওয়া যায়নি (WASM q8 চালু আছে)';
    } catch {
      els.runtimeCapabilityNote.textContent = 'WebGPU ব্লকড (WASM q8 চালু আছে)';
    }
  } else {
    els.runtimeCapabilityNote.textContent = 'WebGPU নেই (WASM q8 চালু আছে)';
  }
}

init();
