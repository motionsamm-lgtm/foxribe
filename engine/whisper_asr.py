"""Whisper on one self-contained chunk at a time.

faster-whisper's own long-form loop restarts each window at the previous word's estimated end,
which can hear a word twice. Here a chunk is decoded exactly once, so that cannot happen."""
import zlib
import numpy as np


NO_SPACES = ('zh', 'ja', 'th', 'lo', 'my', 'yue')


class Whisper:
    def __init__(self, name, device='cuda', compute_type=None, beam=5, stamps=False):
        from faster_whisper import WhisperModel
        self.beam, self.device, self.name, self.stamps = beam, device, name, stamps
        import packs
        if device == 'mlx':
            from whisper_mlx import MlxWhisperModel
            self.model = MlxWhisperModel(packs.model_path(name) or name); return
        self.model = WhisperModel(packs.model_path(name) or name, device=device, compute_type=compute_type or ('float16' if device == 'cuda' else 'int8'))

    def close(self):
        import gc
        self.model.model.unload_model(); self.model = None; gc.collect()

    def _encode(self, audio):
        from faster_whisper.audio import pad_or_trim
        features = self.model.feature_extractor(audio)
        frames = min(features.shape[-1], self.model.feature_extractor.nb_max_frames)
        return self.model.encode(pad_or_trim(features[..., :self.model.feature_extractor.nb_max_frames])), frames

    def _tokenizer(self, language):
        from faster_whisper.tokenizer import Tokenizer
        return Tokenizer(self.model.hf_tokenizer, self.model.model.is_multilingual, task='transcribe', language=language)

    def detect_language(self, pieces):
        """Vote over speech from the whole recording, not only its opening."""
        totals = {}
        for audio in pieces:
            encoded, _ = self._encode(audio)
            for token, p in self.model.model.detect_language(encoded)[0]:
                totals[token[2:-2]] = totals.get(token[2:-2], 0) + p
        return max(totals, key=totals.get) if totals else 'en'

    def transcribe(self, audio, language, names=''):
        """Returns {'text', 'words': [{'text','start','end','prob'}], 'logprob', 'no_speech'} for one chunk."""
        encoded, frames = self._encode(audio)
        tok = self._tokenizer(language)
        prompt = self.model.get_prompt(tok, [], without_timestamps=not self.stamps, hotwords=names or None)
        limit = min(self.model.max_length - len(prompt), 60 + int(len(audio) / 16000 * 14))
        best = None
        # Low temperatures only: past 0.4 Whisper is guessing, and a guess is worse than a flagged word.
        for temperature in (0.0, 0.2, 0.4):
            options = dict(beam_size=self.beam, patience=1) if temperature == 0 else dict(
                beam_size=1, num_hypotheses=1, best_of=None, sampling_topk=0, sampling_temperature=temperature)
            options.pop('best_of', None)
            r = self.model.model.generate(encoded, [prompt], length_penalty=1, max_length=len(prompt) + limit,
                                          return_scores=True, return_no_speech_prob=True, suppress_blank=True,
                                          suppress_tokens=list(self._suppress(tok)), **options)[0]
            tokens = [t for t in r.sequences_ids[0] if t < tok.eot]
            text = tok.decode(tokens).strip()
            logprob = r.scores[0] * (len(r.sequences_ids[0]) ** 1) / (len(r.sequences_ids[0]) + 1)
            raw = text.encode('utf-8')
            squeeze = len(raw) / max(1, len(zlib.compress(raw)))
            item = dict(text=text, tokens=tokens, logprob=logprob, no_speech=r.no_speech_prob, looped=squeeze > 2.4)
            if best is None or (best['looped'], -best['logprob']) > (item['looped'], -logprob):
                best = item
            if not item['looped'] and logprob > -1.0:
                break
        best['words'] = self._words(tok, best.pop('tokens'), encoded, frames)
        return best

    def _suppress(self, tok):
        return sorted({*tok.non_speech_tokens, tok.transcribe, tok.translate, tok.sot, tok.sot_prev, tok.sot_lm, *([self.model.hf_tokenizer.token_to_id('<|nospeech|>')] if self.model.hf_tokenizer.token_to_id('<|nospeech|>') else [])})

    def _words(self, tok, tokens, encoded, frames):
        if not tokens:
            return []
        found = self.model.find_alignment(tok, [tokens], encoded, frames)[0]
        out = []
        for w in found:
            text = w['word']
            if not text:
                continue
            # Punctuation and pieces without a leading space belong to the word before.
            if out and (not text.startswith(' ') and tok.language_code not in NO_SPACES
                        or not any(c.isalnum() or '\u0900' <= c <= '\u097f' for c in text)):
                out[-1]['text'] += text.strip(); out[-1]['end'] = float(w['end'])
                continue
            out.append(dict(text=text.strip(), start=float(w['start']), end=float(w['end']), prob=float(w['probability'])))
        return out

    def time_words(self, audio, language, words):
        """[(start, end)] for words that are already known, in seconds within this clip."""
        encoded, frames = self._encode(audio)
        tok = self._tokenizer(language)
        glue = '' if language in NO_SPACES else ' '
        tokens = tok.encode(' ' + glue.join(words))[:440]
        found, at, spans = self.model.find_alignment(tok, [tokens], encoded, frames)[0], 0, []
        for w in found:                            # where each piece sits in the text, spaces left out
            size = len(''.join(w['word'].split()))
            spans.append((at, at + size, float(w['start']), float(w['end']))); at += size
        out, at = [], 0
        for word in words:
            size = len(''.join(word.split()))
            mine = [s for s in spans if s[0] < at + size and s[1] > at]
            out.append((mine[0][2], mine[-1][3]) if mine else None); at += size
        return out

    def long_listen(self, audio, language, progress, beam=5):
        """faster-whisper's own loop over the whole recording. Returns (language, lines of timed words).

        With several people talking it follows quick speaker changes better than single chunks do. It can hear a word twice
        where one line ends and the next begins; decide.check_line_ends takes care of that."""
        segments, info = self.model.transcribe(
            audio, language=None if language == 'auto' else language, task='transcribe', beam_size=beam,
            vad_filter=True, vad_parameters={'min_silence_duration_ms': 500}, condition_on_previous_text=False, word_timestamps=True,
            compression_ratio_threshold=2.4, log_prob_threshold=-1.0, no_speech_threshold=0.6, temperature=(0.0, 0.2, 0.4, 0.6, 0.8, 1.0))
        lines = []
        for s in segments:
            line = []
            for w in s.words or []:
                if line and (not w.word.startswith(' ') and info.language not in NO_SPACES or not any(c.isalnum() or '\u0900' <= c <= '\u097f' for c in w.word)):
                    line[-1]['text'] += w.word.strip(); line[-1]['end'] = float(w.end)
                elif w.word.strip():
                    line.append(dict(text=w.word.strip(), start=float(w.start), end=float(w.end), prob=float(w.probability)))
            if line:
                lines.append(line)
            progress(s.end)
        return info.language, lines

    def score(self, audio, language, texts):
        """Average log probability this model gives each candidate text for the same audio."""
        encoded, frames = self._encode(audio)
        tok = self._tokenizer(language); scores = []
        for text in texts:
            tokens = tok.encode(' ' + text.strip())[:440]
            r = self.model.model.align(encoded, tok.sot_sequence, [tokens], frames)[0]
            scores.append(float(np.sum(np.log(np.maximum(r.text_token_probs, 1e-6)))))
        return scores
