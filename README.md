# Whale Local

A Windows desktop prototype for local audio/video transcription with three modes. It uses `faster-whisper` and `Qwen3-ASR`, and downloads the models once. Files are not uploaded by the app.

## Setup

1. Install 64-bit Python 3.12 and Node.js on Windows.
2. Double-click `setup_windows.bat`.
3. Double-click `start_windows.bat`.
4. First transcription downloads model weights; leave the app online until the initial model download finishes.

## Installable Windows app

The GitHub Actions workflow at `.github/workflows/windows-installer.yml` builds an x64 NSIS installer. The installer bundles Electron, a PyInstaller-built transcription engine, and CUDA 12/cuDNN 9 runtime libraries, so the installed app does not need Node.js or Python installed separately. It can use a supported NVIDIA GPU and falls back to CPU if CUDA cannot initialize. Whisper downloads model weights the first time each model is selected; the models are several GB in total and remain local afterward. Bundling the GPU runtime makes the installer large.

The source code is in the root of the `motionsamm-lgtm/whale-local-transcriber` repository. Every push to `main` builds a new installer, increments the patch version, and publishes the installer plus updater metadata as the latest GitHub Release. You can also run **Actions → Build Whale Local for Windows → Run workflow** manually. The workflow smoke-checks the frozen Python engine before packaging.

Packaged installs check for releases 12 seconds after launch and then every four hours, download updates automatically, and restart to install one when it is ready. If a batch is running, installation waits for every recording in that batch. Running the project from source with `npm start` does not use the updater. Because this prototype is not Authenticode-signed, Windows may show a SmartScreen warning on installation and updates do not carry a publisher signature.  The first install and first model download both need an internet connection; transcription itself stays on the PC.

Electron's runtime is installed separately under your Windows user folder, so the app does not need to replace or delete Electron files inside the downloaded project. If the runtime is missing or broken, run `repair_all.bat` to install a fresh copy and launch the app. It does not remove the Python environment or transcripts.

Chromium's session and disk cache are stored under `%LOCALAPPDATA%\WhaleLocal\SessionData`. The app enforces one running instance to prevent Windows cache-file collisions. The interface uses the graphics card for smooth motion; set `WHALE_SOFTWARE_UI=1` if a driver misbehaves.

## Whale v2 (this branch)

Runs from source: `setup_v2.bat` once, then `Open Whale v2.bat`. It keeps its data in `%APPDATA%\whale-local-v2`, lists the installed app's transcripts read-only, and never writes to them. The installer workflow has **not** been updated for the second model yet, so do not merge this branch into `main` before that is done.

## Workspace

- **New transcription**: drop recordings, pick a mode, language, names list and speaker labels. The queue shows each step of the work and can be cancelled.
- **Transcript**: click a word to hear it, double-click a line to edit it. Edits save themselves; the original is always kept and can be restored. Click a speaker name to rename it.
- **Possible missing words** show as a small **+**. Click it to hear the spot and add the word in one click.
- **Doubtful words** are underlined. `N` jumps to the next one, `A` takes the other model's version, `K` keeps yours, `R` plays it.
- Other keys: `Space` play or pause, `[` and `]` speed, arrows skip 3 seconds, `E` edit the current line, `Ctrl+F` search and replace, `Ctrl+Z` / `Ctrl+Y` undo and redo.
- **Export**: TXT, SRT (characters per line, words and lines per caption) and JSON with a time for every word, all with your edits.
- **Settings**: six themes or Follow Windows, text size, updates.

Speaker detection is optional. It downloads and caches the Sherpa-ONNX speaker models on first use.

## Modes

- Cheetah: `large-v3-turbo`, one pass.
- Dolphin: `large-v3`, one pass.
- Names list: in every mode a listed name can only replace a word that sounds like it.
- Whale: `large-v3` and `Qwen3-ASR-1.7B` listen separately. Where they differ, both models score both versions against the audio and the better supported one is used; the word is marked for checking. A forced aligner then times every word. Needs an NVIDIA GPU; otherwise, and for languages Qwen does not support (such as Urdu), Whale uses Whisper alone.

How repeats are handled: the recording is cut only at real silences and every piece is transcribed once, so a word cannot be heard twice at a boundary. A repeated word or line is removed only when the audio holds a single sound for both copies, never from the text alone. Nothing stops a transcript early.

GPU models run one at a time in their own processes, so 8 GB of VRAM is enough. If the GPU cannot be used the engine continues on the CPU.

## Benchmark

`bench/bench.py` runs clips one by one through any engine, `bench/batch.py` runs the whole set with the models loaded once, and `bench/errors.py` shows each difference in context. Test clips live in the git-ignored `testdata/` folder; results without text are in `bench-results/`.
