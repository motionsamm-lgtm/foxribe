# What Foxribe is made of

Foxribe's own code is under the [MIT licence](LICENSE). It stands on the work below. The full licence texts come with the app, in `resources\licences` of its folder, next to Electron's `LICENSE.electron.txt` and `LICENSES.chromium.html`.

## Speech models (downloaded on first use, from their official pages)

| Model | Used for | Licence |
|---|---|---|
| [Whisper large-v3](https://huggingface.co/openai/whisper-large-v3) by OpenAI, [CTranslate2 version](https://huggingface.co/Systran/faster-whisper-large-v3) by Systran | Best and Balanced | MIT version by Systran, original Apache 2.0 |
| [Whisper large-v3-turbo](https://huggingface.co/openai/whisper-large-v3-turbo) by OpenAI, [CTranslate2 version](https://huggingface.co/dropbox-dash/faster-whisper-large-v3-turbo) | Fast | MIT |
| [Qwen3-ASR-1.7B](https://huggingface.co/Qwen/Qwen3-ASR-1.7B-hf) by Alibaba Cloud | Best, second listen | Apache 2.0 |
| [Qwen3-ForcedAligner-0.6B](https://huggingface.co/Qwen/Qwen3-ForcedAligner-0.6B-hf) by Alibaba Cloud | Word times | Apache 2.0 |
| [pyannote segmentation 3.0](https://huggingface.co/pyannote/segmentation-3.0), [ONNX version](https://github.com/k2-fsa/sherpa-onnx) | Speaker labels | MIT |
| [3D-Speaker ERes2Net](https://github.com/modelscope/3D-Speaker) | Speaker labels | Apache 2.0 |
| [Silero VAD](https://github.com/snakers4/silero-vad), inside faster-whisper | Finding speech | MIT |

## Inside the installer

| Part | Licence |
|---|---|
| [Electron](https://github.com/electron/electron), with Chromium and Node.js | MIT, and the licences in `LICENSES.chromium.html` |
| [electron-updater](https://github.com/electron-userland/electron-builder) | MIT |
| [Python](https://www.python.org) | PSF |
| [faster-whisper](https://github.com/SYSTRAN/faster-whisper), [CTranslate2](https://github.com/OpenNMT/CTranslate2), [ONNX Runtime](https://github.com/microsoft/onnxruntime) | MIT |
| [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), [tokenizers](https://github.com/huggingface/tokenizers), [huggingface_hub](https://github.com/huggingface/huggingface_hub), [Requests](https://github.com/psf/requests) | Apache 2.0 |
| [PyAV](https://github.com/PyAV-Org/PyAV) | BSD 3-Clause |
| [FFmpeg](https://ffmpeg.org), as built by [PyAV](https://github.com/PyAV-Org/pyav-ffmpeg) | LGPL 3 |
| Inside that FFmpeg: libopus, libvpx, dav1d, SVT-AV1, libwebp, libvmaf, libvpl, LAME, libiconv, zlib, OpenCore AMR, GCC runtime | BSD, MIT, Apache 2.0, LGPL, zlib, GPL with runtime exception |
| [NumPy](https://github.com/numpy/numpy) and small Python packages | BSD, MIT, Apache 2.0, MPL 2.0, PSF |
| NVIDIA cuBLAS, cuDNN and NVRTC runtime files | NVIDIA's own licences, which allow sharing these runtime files inside an application |
| [Instrument Sans](https://github.com/Instrument/instrument-sans) font | SIL Open Font License 1.1 |

This software contains FFmpeg libraries under the LGPL 3. Their source is at [ffmpeg.org](https://ffmpeg.org/download.html) and the build recipe at [pyav-ffmpeg](https://github.com/PyAV-Org/pyav-ffmpeg). They are separate files in `resources\engine\_internal\av.libs`, so you can replace them with your own build. The x264 and x265 encoders (GPL) are **not** included; empty stand-ins take their place ([how](scripts/leave_out_gpl.py)).

NVIDIA's files are not open source. You may use them as part of Foxribe, not take them apart or share them on their own.

## Downloaded with the second model

Straight from python.org, pytorch.org and pypi.org to your PC, not shared by this project: Python (PSF), [PyTorch](https://github.com/pytorch/pytorch) (BSD 3-Clause and others, with NVIDIA's runtime files), [Transformers](https://github.com/huggingface/transformers), Accelerate and safetensors (Apache 2.0), and small packages under MIT, BSD, Apache 2.0, MPL 2.0 and PSF licences. Every file and its checksum is listed in [engine/pack.json](engine/pack.json).

Foxribe is not made or supported by OpenAI, Alibaba Cloud, NVIDIA, Adobe or Anthropic. Their names belong to them.

## The Mac app (beta)

The same parts, without CTranslate2's speech model files, NVIDIA's files, PyTorch and Transformers. Instead:

| Part | Licence |
|---|---|
| [MLX](https://github.com/ml-explore/mlx) by Apple | MIT |
| [mlx-audio](https://github.com/Blaizzy/mlx-audio) by Prince Canuma | MIT |

It downloads the models from their makers' own pages: [Whisper large-v3](https://huggingface.co/openai/whisper-large-v3) (Apache 2.0) and [large-v3-turbo](https://huggingface.co/openai/whisper-large-v3-turbo) (MIT) by OpenAI, and the two Qwen models above. Every file and its checksum is listed in [engine/pack-mac.json](engine/pack-mac.json). The x264 and x265 encoders are left out here too ([how](scripts/build_engine_mac.py)). The licences are in `Contents/Resources/licences` inside the app.
