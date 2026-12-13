# Bangla Audio to English Translator

A privacy-first, single-page web application that transcribes **Bangla (Bengali)** speech and translates it directly into **English text** (or original **Bangla script**) 100% locally in your browser using [Transformers.js](https://huggingface.co/docs/transformers.js) (`@huggingface/transformers`) and [`Xenova/whisper-small`](https://huggingface.co/Xenova/whisper-small).

- **Zero server cost & 100% private:** Audio never leaves your device.
- **No build step:** Plain HTML, Tailwind CSS (CDN), and ES Modules — ready to host for free on GitHub Pages.
- **WebGPU + WASM:** Uses WebGPU (`fp32`) when available, with automatic fallback to WebAssembly (`q8` quantized) or manual WASM selection for lower-memory devices.
- **Local browser caching:** Model weights download once from Hugging Face Hub and are cached in your browser's Cache API / IndexedDB for repeat visits.

## Folder Structure

```text
bangla-audio-translator/
├── index.html      # Single-page UI (Tailwind CSS via CDN)
├── app.js          # UI state, audio decoding/16kHz resampling, mic recorder, TXT/SRT export
├── worker.js       # Web Worker running @huggingface/transformers & Xenova/whisper-small
└── README.md       # Documentation & GitHub Pages deployment instructions
```

## Features

- **Drag-and-drop & file picker:** Supports `MP3`, `WAV`, `M4A`, `OGG` (and `WebM`).
- **Live microphone recording:** Record Bangla speech directly in the browser with a live timer.
- **Model download progress bar:** Tracks multi-file download progress and notes local browser caching.
- **Output mode toggle:** Switch between **English Text** (`task: "translate"`) and **Bangla Script** (`task: "transcribe"`), both configured with `language: "bengali"`.
- **One-click export:** Copy text to clipboard, download plain `.TXT`, or download timestamped `.SRT` subtitles.

## Run Locally

Because ES Modules and Web Workers do not run over the `file://` protocol, serve the folder over `http://localhost`:

```bash
# Option 1: Python (built-in on most systems)
python -m http.server 8000

# Option 2: Node.js
npx serve .
```

Then open `http://localhost:8000` in Chrome, Edge, Firefox, or Safari.

> **Note:** Live microphone recording requires `https://` or `http://localhost`.

## Deploy for Free on GitHub Pages

### Option A: Using Git CLI

1. **Create a new repository on GitHub** (for example, `bangla-audio-translator`). Leave it empty (do not initialize with a README if pushing an existing folder).
2. **Initialize Git and push the files** from inside the `bangla-audio-translator` directory:
   ```bash
   git init
   git add index.html app.js worker.js README.md
   git commit -m "Initial commit: Bangla audio to English translator"
   git branch -M main
   git remote add origin https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git
   git push -u origin main
   ```
3. **Enable GitHub Pages:**
   - Open your repository on GitHub and click **Settings**.
   - In the left sidebar, click **Pages** (under *Code and automation*).
   - Under **Build and deployment → Source**, select **Deploy from a branch**.
   - Under **Branch**, choose **`main`** and **`/ (root)`**, then click **Save**.
4. **Wait 1–2 minutes** for GitHub Actions to publish the site, then visit:
   ```text
   https://<YOUR_USERNAME>.github.io/<YOUR_REPO>/
   ```

### Option B: Without Git (GitHub Web Upload)

1. Go to [github.com/new](https://github.com/new) and create a public repository (e.g., `bangla-audio-translator`).
2. Click **uploading an existing file**, drag and drop `index.html`, `app.js`, `worker.js`, and `README.md`, then click **Commit changes**.
3. Open **Settings → Pages**, set **Source** to **Deploy from a branch**, select **`main`** and **`/ (root)`**, and click **Save**.
4. Your live HTTPS URL (`https://<YOUR_USERNAME>.github.io/<YOUR_REPO>/`) will appear at the top of the **Pages** settings page once deployed.

## Browser & Hardware Tips

- **First load:** `Xenova/whisper-small` downloads ~250 MB in WASM (`q8`) mode or ~970 MB in WebGPU (`fp32`) mode, then caches locally in your browser.
- **Low-memory devices:** Choose **WASM Only (q8 · Smaller Download)** in the runtime dropdown before loading the model to reduce memory usage and download size.
- **WebGPU browsers:** Chrome 113+ / Edge 113+ on desktop provide the fastest GPU acceleration.
