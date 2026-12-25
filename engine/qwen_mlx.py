"""Qwen3-ASR and its aligner on Apple's MLX, for Macs with Apple Silicon.

Only the model calls differ from Windows. Voting, retakes, doubt marks and the repeat check stay in Qwen and decide.py, and the
weights are the very same files. The layers come from mlx-audio (MIT); splitting words and repairing times follow the
Qwen3-ASR code in transformers (Apache-2.0)."""
import json, os, unicodedata
from pathlib import Path
from types import SimpleNamespace
import numpy as np
import mlx.core as mx
import mlx.nn as nn
from mlx.utils import tree_unflatten
from mlx_audio.lm.models.cache import KVCache
from mlx_audio.stt.models.qwen3_asr.config import ModelConfig
from mlx_audio.stt.models.qwen3_asr.qwen3_asr import Qwen3ASRModel
import merge as M
import packs
from audio import SR
from qwen_asr_local import ALIGN, ASR, Qwen

DTYPE = getattr(mx, os.environ.get('WHALE_MLX_DTYPE', 'bfloat16'))     # the precision the weights are published in
STAMP, STAMP_MS = '<timestamp>', 80
MIN_SAMPLES = 8000
RENAME = (('model.audio_tower.', 'audio_tower.'), ('model.language_model.', 'model.'), ('model.multi_modal_projector.linear_1.', 'audio_tower.proj1.'),
          ('model.multi_modal_projector.linear_2.', 'audio_tower.proj2.'), ('score.', 'lm_head.'))
CHINESE = ((0x4E00, 0x9FFF), (0x3400, 0x4DBF), (0x20000, 0x2A6DF), (0x2A700, 0x2B73F), (0x2B740, 0x2B81F), (0x2B820, 0x2CEAF), (0xF900, 0xFAFF), (0x2F800, 0x2FA1F))


def rename(key):
    for old, new in RENAME:
        if key.startswith(old):
            return new + key[len(old):]
    return key


def load(folder):
    folder = Path(folder)
    config = json.loads((folder / 'config.json').read_text(encoding='utf-8'))
    text = config['text_config']
    text.setdefault('rope_theta', (text.get('rope_parameters') or {}).get('rope_theta', 1000000.0))
    text['tie_word_embeddings'] = True
    net = Qwen3ASRModel(ModelConfig.from_dict(config))
    weights = {}
    for key, value in mx.load(str(folder / 'model.safetensors')).items():
        key = rename(key)
        if key == 'lm_head.weight':
            if value.shape[0] == text['vocab_size']:
                continue                                     # the same numbers as the word table
            net.lm_head = nn.Linear(value.shape[1], value.shape[0], bias=False)
        if '.conv2d' in key and value.ndim == 4:
            value = value.transpose(0, 2, 3, 1)
        weights[key] = value.astype(DTYPE)
    net.load_weights(list(weights.items()))                  # complains about anything missing or left over
    mx.eval(net.parameters()); net.eval()
    return net


def features(audio):
    """Log-mel picture of one clip, as Qwen3-ASR expects it."""
    from faster_whisper.feature_extractor import FeatureExtractor
    if not hasattr(features, 'make'):
        features.make = FeatureExtractor(feature_size=128)
    audio = np.asarray(audio, np.float32)
    return features.make(np.pad(audio, (0, max(0, MIN_SAMPLES - len(audio)))), padding=0)


def places(frames):
    """How many places a clip takes in the text."""
    rest, total = frames % 100, frames // 100 * 13
    return total + ((((rest - 1) // 2 + 1) - 1) // 2 + 1 - 1) // 2 + 1


def split_for_alignment(text):
    """Whole words without punctuation; Chinese per character."""
    out, word = [], ''
    for c in text.strip() + ' ':
        chinese = any(a <= ord(c) <= b for a, b in CHINESE)
        if chinese or c.isspace():
            out += [word] if word else []; word = ''
            out += [c] if chinese else []
        elif c == "'" or unicodedata.category(c)[0] in 'LN':
            word += c
    return out


def straighten(raw):
    """Times never run backwards: keeps the longest rising row and repairs what falls outside it."""
    n = len(raw)
    if not n:
        return []
    size, before = [1] * n, [-1] * n
    for i in range(1, n):
        for j in range(i):
            if raw[j] <= raw[i] and size[j] + 1 > size[i]:
                size[i], before[i] = size[j] + 1, j
    good, i = set(), size.index(max(size))
    while i != -1:
        good.add(i); i = before[i]
    out, a = list(raw), 0
    while a < n:
        if a in good:
            a += 1; continue
        b = a
        while b < n and b not in good:
            b += 1
        left, right = out[a - 1] if a else None, out[b] if b < n else None
        for k in range(a, b):
            if left is None or right is None:
                out[k] = right if left is None else left
            elif b - a <= 2:
                out[k] = left if k - (a - 1) <= b - k else right
            else:
                out[k] = left + (right - left) / (b - a + 1) * (k - a + 1)
        a = b
    return [int(v) for v in out]


class Tokens:
    """The tokenizer calls that Qwen._words makes."""
    def __init__(self, folder):
        from tokenizers import Tokenizer
        self.fast = Tokenizer.from_file(str(Path(folder) / 'tokenizer.json'))

    def encode(self, text):
        return self.fast.encode(text, add_special_tokens=False).ids

    def decode(self, ids, skip_special_tokens=True):
        return self.fast.decode(ids, skip_special_tokens=skip_special_tokens)

    def id(self, token):
        return self.fast.token_to_id(token)


class QwenMlx(Qwen):
    def prepare(self):
        mx.set_cache_limit(1 << 30)
        self.model = None

    def set_batch(self):
        self.batch = 1                    # memory is shared with everything else on the Mac, and one clip already keeps the chip busy

    def peak(self):
        return round(mx.get_peak_memory() / 2**20)

    def unload(self):
        from whisper_mlx import free
        self.model = None; free()

    # ---- speech to text -------------------------------------------------------------------------
    def load_asr(self):
        folder = packs.model_path(ASR)
        self.proc = SimpleNamespace(tokenizer=Tokens(folder)); self.model = load(folder)
        self.stops = {self.proc.tokenizer.id('<|im_end|>'), self.proc.tokenizer.id('<|endoftext|>')}

    def _embed(self, tokens, before, after, audio):
        """The text around a clip, with the clip's own places filled in."""
        picture = mx.array(features(audio))
        sound = self.model.audio_tower(picture[None].astype(DTYPE))
        assert sound.shape[0] == places(picture.shape[-1]), 'The clip does not fit its places.'
        words = self.model.model.embed_tokens
        a, b = (words(mx.array(tokens.encode(t))) for t in (before + '<|audio_start|>', '<|audio_end|>' + after))
        return mx.concatenate([a, sound.astype(a.dtype), b])[None]

    def _request(self, audio):
        job = self.job
        return self._embed(self.proc.tokenizer, f'<|im_start|>system\n{job.get("names") or ""}<|im_end|>\n<|im_start|>user\n',
                           f'<|im_end|>\n<|im_start|>assistant\nlanguage {job["language_name"]}<asr_text>', audio)

    def _read(self, cache, embeds=None, ids=None):
        return self.model.model(input_ids=ids, inputs_embeds=embeds, cache=cache)

    def _chances(self, hidden):
        logits = self.model.model.embed_tokens.as_linear(hidden).astype(mx.float32)
        return logits - mx.logsumexp(logits, axis=-1, keepdims=True)

    def _open(self, audio):
        cache = [KVCache() for _ in self.model.model.layers]
        return cache, self._chances(self._read(cache, self._request(audio))[:, -1:])

    def listen(self, audios):
        return [self._listen(a) for a in audios]

    def _listen(self, audio):
        cache, chances = self._open(audio)
        ids, probs = [], []
        for _ in range(60 + int(len(audio) / SR * 14)):
            best = chances[0, -1].argmax(); sure = mx.exp(chances[0, -1, best]); mx.eval(best, sure)
            if int(best) in self.stops:
                break
            ids.append(int(best)); probs.append(float(sure))
            chances = self._chances(self._read(cache, ids=mx.array([[ids[-1]]])))
        return self._words(ids, probs)

    def score(self, audio, texts):
        """Total log probability of each candidate transcript for the same audio. The clip itself is read once."""
        cache, first = self._open(audio)
        tok, out = self.proc.tokenizer, []
        for text in texts:
            ids = tok.encode(text) + [tok.id('<|im_end|>')]
            chances = first
            if len(ids) > 1:
                chances = mx.concatenate([first, self._chances(self._read(cache, ids=mx.array([ids[:-1]])))], axis=1)
            total = mx.take_along_axis(chances[0], mx.array(ids)[:, None], axis=-1).sum(); mx.eval(total)
            for layer in cache:
                layer.trim(len(ids) - 1)
            out.append(float(total))
        return out

    # ---- word times -----------------------------------------------------------------------------
    def load_aligner(self):
        folder = packs.model_path(ALIGN)
        self.atok, self.model = Tokens(folder), load(folder)

    def align(self, audio, words):
        """Start and end (seconds in this clip) for every word."""
        if not words:
            return []
        if self.job.get('language_name') == 'English':
            words = [M.spoken(w) for w in words]         # "$1,000" takes as long to say as "one thousand dollars"
        clean = [split_for_alignment(w) for w in words]
        flat = [part for parts in clean for part in parts]
        if not flat:
            return [(0.0, 0.0)] * len(words)
        after = (STAMP * 2).join(flat) + STAMP * 2
        hidden = self._read(None, self._embed(self.atok, '', after, audio))
        ids = np.array(self.atok.encode('<|audio_end|>' + after))
        marks = np.flatnonzero(ids == self.atok.id(STAMP)) + hidden.shape[1] - len(ids)
        found = self.model.lm_head(hidden[0, mx.array(marks)]).argmax(axis=-1); mx.eval(found)
        times = [t / 1000 for t in straighten([t * STAMP_MS for t in found.tolist()])]
        out, k = [], 0
        for parts in clean:
            if parts:
                out.append((round(times[2 * k], 3), round(times[2 * (k + len(parts)) - 1], 3))); k += len(parts)
            else:
                t = out[-1][1] if out else 0.0
                out.append((t, t))
        return out
