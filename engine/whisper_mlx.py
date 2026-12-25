"""Whisper on Apple's MLX, for Macs with Apple Silicon.

faster-whisper does everything around the model: features, tokens, prompts, silence, long recordings, word times. It talks to
one small object, ctranslate2.models.Whisper. MlxWhisper below is that object on MLX, with the same search and the same answers,
so whisper_asr.py and every rule after it are shared with Windows. The layers come from mlx-audio (MIT)."""
import gc, json, math, os
from pathlib import Path
from types import SimpleNamespace
import numpy as np
import mlx.core as mx
from mlx.utils import tree_unflatten
from mlx_audio.stt.models.whisper.whisper import Model, ModelDimensions
from mlx_audio.stt.models.whisper.timing import dtw, median_filter
from faster_whisper import WhisperModel
from faster_whisper.feature_extractor import FeatureExtractor

DTYPE = getattr(mx, os.environ.get('WHALE_MLX_DTYPE', 'float16'))      # the precision the weights are published in
GB = 1 << 30


def free():
    """Gives memory back to the Mac, so the next model has it."""
    gc.collect(); mx.clear_cache()


def check():
    """Fails when the packaged MLX cannot calculate here. Names the chip it runs on."""
    x = mx.random.normal((1, 2, 4, 8)).astype(mx.float16)
    assert mx.isfinite(mx.fast.scaled_dot_product_attention(x, x, x, scale=.5)).all().item()
    device = mx.device_info() if hasattr(mx, 'device_info') else mx.metal.device_info()
    return f"MLX {mx.__version__} on {mx.default_device()}, {device.get('device_name', 'no graphics chip')}"


class MlxWhisper:
    """The part of ctranslate2.models.Whisper that faster-whisper and whisper_asr.py use."""
    device, device_index = 'mlx', [0]

    def __init__(self, folder):
        self.folder, self.net = Path(folder), None
        config = json.loads((self.folder / 'config.json').read_text(encoding='utf-8'))
        rules = json.loads((self.folder / 'generation_config.json').read_text(encoding='utf-8'))
        self.dims = ModelDimensions.from_dict(config)
        self.is_multilingual, self.n_mels = self.dims.n_vocab >= 51865, self.dims.n_mels
        self.heads = rules['alignment_heads']
        self.blank = rules.get('begin_suppress_tokens') or [220, 50257]
        self.languages = sorted((n, token) for token, n in (rules.get('lang_to_id') or {}).items())
        self.eot, self.sot = rules['eos_token_id'], rules['decoder_start_token_id']
        self.no_stamps = rules['no_timestamps_token_id']
        self.no_speech, self.first_stamp = self.no_stamps - 1, self.no_stamps + 1
        mx.set_cache_limit(GB)
        mx.random.seed(0)
        self.load_model()

    def load_model(self):
        if self.net is None:
            net = Model(self.dims, DTYPE)
            net.update(tree_unflatten(list(net.sanitize(mx.load(str(self.folder / 'model.safetensors'))).items())))
            mx.eval(net.parameters()); net.eval(); self.net = net

    def unload_model(self, to_cpu=False):
        self.net = None; free()

    # ---- Listening -------------------------------------------------------------------------------
    def encode(self, features, to_cpu=False):
        features = np.asarray(features)
        x = self.net.encoder(mx.array(features if features.ndim == 3 else features[None]).swapaxes(1, 2).astype(DTYPE))
        mx.eval(x)
        return x

    def _step(self, tokens, sound, cache):
        logits, cache, _ = self.net.decoder(mx.array(tokens), sound, cache)
        return logits.astype(mx.float32), cache

    def detect_language(self, sound):
        out = []
        for n in range(sound.shape[0]):
            logits, _ = self._step([[self.sot]], sound[n:n + 1], None)
            p = np.array(mx.softmax(logits[0, -1][mx.array([i for i, _ in self.languages])]))
            out.append([(self.languages[k][1], float(p[k])) for k in np.argsort(-p, kind='stable')])
        return out

    # ---- Writing ---------------------------------------------------------------------------------
    def generate(self, sound, prompts, beam_size=5, patience=1, num_hypotheses=1, length_penalty=1, max_length=448, suppress_blank=True, suppress_tokens=(-1,),
                 max_initial_timestamp_index=50, sampling_topk=1, sampling_temperature=1, **_):
        return [self._generate(sound[n:n + 1], list(prompt), beam_size, patience, num_hypotheses, length_penalty, max_length, suppress_blank,
                               [t for t in suppress_tokens or [] if t >= 0], max_initial_timestamp_index, sampling_topk != 1, sampling_temperature)
                for n, prompt in enumerate(prompts)]

    def _generate(self, sound, prompt, beams, patience, answers, penalty, longest, no_blank, never, latest_start, dice, heat):
        most = min(longest // 2, longest - len(prompt))                  # as CTranslate2 counts it
        logits, cache = self._step([prompt], sound, None)
        silence = float(mx.softmax(logits[0, prompt.index(self.sot)])[self.no_speech])
        rows = answers if dice else beams
        stamps = self.no_stamps not in prompt
        block = np.zeros(self.dims.n_vocab, np.float32); block[never] = -np.inf
        start = block.copy()
        if no_blank:
            start[self.blank] = -np.inf
        block, start = mx.array(block), mx.array(start)
        texts, scores, done = [[]], np.zeros(1, np.float32), []
        for step in range(most):
            chances = logits[:, -1] + (start if step == 0 else block)
            if stamps:
                chances = self._stamp_rules(chances, texts, latest_start)
            chances = chances - mx.logsumexp(chances, axis=-1, keepdims=True)
            last = step + 1 == most
            if dice:
                if step == 0:                                            # every attempt starts from the same prompt
                    chances = mx.repeat(chances, rows, axis=0); texts, scores = [[] for _ in range(rows)], np.zeros(rows, np.float32)
                    self._pick(cache, [0] * rows)
                chosen = mx.random.categorical(chances / heat)
                gained = mx.take_along_axis(chances, chosen[:, None], axis=-1)[:, 0]
                mx.eval(chosen, gained); chosen = chosen.tolist(); scores = scores + np.array(gained); keep = []
                for r, token in enumerate(chosen):
                    if token != self.eot:
                        texts[r] = texts[r] + [token]
                    if token == self.eot or last:
                        done.append((texts[r], float(scores[r])))
                    else:
                        keep.append(r)
                if not keep:
                    break
                origin, tokens = keep, [chosen[r] for r in keep]
                texts, scores = [texts[r] for r in keep], scores[keep]
            else:
                total = (chances + mx.array(scores)[:, None]).reshape(-1)
                few = 2 * beams
                best = mx.argpartition(-total, few)[:few]; value = total[best]
                mx.eval(best, value); best, value = np.array(best), np.array(value)
                order = np.argsort(-value, kind='stable'); best, value = best[order], value[order]
                found = [(int(b) // self.dims.n_vocab, int(b) % self.dims.n_vocab, float(v)) for b, v in zip(best, value)]
                spare, front = iter([f for f in found[beams:] if f[1] != self.eot]), []
                for origin, token, score in found[:beams]:
                    if token == self.eot or last:
                        done.append((texts[origin] + ([] if token == self.eot else [token]), score))
                        origin, token, score = next(spare, (origin, token, -math.inf))
                    front.append((origin, token, score))
                if last or len(done) >= round(beams * patience):
                    break
                origin, tokens, scores = [f[0] for f in front], [f[1] for f in front], np.array([f[2] for f in front], np.float32)
                texts = [texts[o] + [t] for o, t in zip(origin, tokens)]
            self._pick(cache, origin)
            logits, cache = self._step([[t] for t in tokens], sound, cache)
        ranked = sorted(((score / len(text) ** penalty if text else -math.inf, text) for text, score in done), key=lambda x: -x[0])[:answers]
        return SimpleNamespace(sequences_ids=[t for _, t in ranked], scores=[s for s, _ in ranked], no_speech_prob=silence)

    @staticmethod
    def _pick(cache, rows):
        for own, _ in cache:
            own.select(rows)

    def _stamp_rules(self, chances, texts, latest_start):
        """Whisper's own rules for the time marks: in pairs, never backwards, and first."""
        first, block = self.first_stamp, np.zeros((len(texts), self.dims.n_vocab), np.float32)
        for row, text in zip(block, texts):
            row[self.no_stamps] = -np.inf
            if not text:
                row[:first] = -np.inf; row[first + latest_start + 1:] = -np.inf
                continue
            if text[-1] >= first:
                if len(text) < 2 or text[-2] >= first:
                    row[first:] = -np.inf
                else:
                    row[:self.eot] = -np.inf
            marks = [t for t in text if t >= first]
            if marks:
                row[first:marks[-1] + (0 if text[-1] >= first and len(text) > 1 and text[-2] < first else 1)] = -np.inf
        chances = chances + mx.array(block)
        chances = chances - mx.logsumexp(chances, axis=-1, keepdims=True)
        time = mx.logsumexp(chances[:, first:], axis=-1); word = chances[:, :first].max(axis=-1)
        words = mx.array(np.where(np.arange(self.dims.n_vocab) < first, -np.inf, 0).astype(np.float32))
        return mx.where((time > word)[:, None], chances + words, chances)

    # ---- Word times ------------------------------------------------------------------------------
    def align(self, sound, start, texts, frames, median_filter_width=7):
        frames = [frames] * len(texts) if isinstance(frames, (int, np.integer)) else frames
        return [self._align(sound[n:n + 1], list(start), list(text), int(size), median_filter_width) for n, (text, size) in enumerate(zip(texts, frames))]

    def _align(self, sound, start, text, frames, width):
        logits, _, seen = self.net.decoder(mx.array([[*start, self.no_stamps, *text, self.eot]]), sound)
        p = mx.softmax(logits[0, len(start):-2, :self.eot].astype(mx.float32), axis=-1)
        p = mx.take_along_axis(p, mx.array(text)[:, None], axis=1)[:, 0]
        w = mx.stack([seen[layer][0, head] for layer, head in self.heads])[:, :, :frames // 2].astype(mx.float32)
        w = mx.softmax(w, axis=-1)
        w = (w - w.mean(axis=-2, keepdims=True)) / mx.sqrt(mx.var(w, axis=-2, keepdims=True))
        w = np.array(median_filter(w, width).mean(axis=0))[len(start):-1]
        rows, times = dtw(-w)
        return SimpleNamespace(text_token_probs=np.array(p).tolist(), alignments=list(zip(rows.tolist(), times.tolist())))


class MlxWhisperModel(WhisperModel):
    """faster_whisper.WhisperModel with MLX inside."""
    def __init__(self, folder):
        import tokenizers
        from faster_whisper.utils import get_logger
        self.logger, self.model = get_logger(), MlxWhisper(folder)
        self.hf_tokenizer = tokenizers.Tokenizer.from_file(str(Path(folder) / 'tokenizer.json'))
        self.feat_kwargs = self._get_feature_kwargs(str(folder))
        self.feature_extractor = FeatureExtractor(**self.feat_kwargs)
        self.input_stride = 2
        self.num_samples_per_token = self.feature_extractor.hop_length * self.input_stride
        self.frames_per_second = self.feature_extractor.sampling_rate // self.feature_extractor.hop_length
        self.tokens_per_second = self.feature_extractor.sampling_rate // self.num_samples_per_token
        self.time_precision, self.max_length = 0.02, 448

    def encode(self, features):
        return self.model.encode(features)
