"""Qwen3-ASR (second listen) and Qwen3-ForcedAligner (exact word times), run one after the other."""
import gc, re, sys
import numpy as np
from audio import cut, SR
import merge as M
import decide
import packs

ASR = 'Qwen/Qwen3-ASR-1.7B-hf'
ALIGN = 'Qwen/Qwen3-ForcedAligner-0.6B-hf'
CJK = re.compile(r'[\u3400-\u9fff\uf900-\ufaff]')


def split_words(text):
    """Display words with their punctuation. Chinese is split per character."""
    out = []
    for token in text.split():
        if CJK.search(token):
            for part in re.findall(r'[\u3400-\u9fff\uf900-\ufaff][^\w\u3400-\u9fff]*|[^\u3400-\u9fff\uf900-\ufaff]+', token):
                out.append(part)
        elif out and not any(c.isalnum() for c in token):
            out[-1] += ' ' + token if token in '-–—' else token
        else:
            out.append(token)
    return out


class Sureness:
    """Remembers how sure the model was of each token it wrote. Keeping every step's full scores instead cost 1 GB of VRAM."""
    def __init__(self, torch):
        self.torch, self.kept = torch, []

    def __call__(self, input_ids, scores):
        self.kept.append(self.torch.softmax(scores.float(), -1).amax(-1))
        return scores


class Qwen:
    def __init__(self, job, audio=None, emit=None):
        self.job, self.audio, self.emit, self.batch = job, audio, emit, 4
        self.prepare()

    # The Mac has its own version of everything that touches the model: qwen_mlx.py.
    def prepare(self):
        import torch
        self.torch, self.dtype = torch, torch.bfloat16       # the precision the weights are published in

    def set_batch(self):
        free = self.torch.cuda.mem_get_info()[0] / 2**30
        self.batch = 6 if free > 2.5 else 2 if free > 1.2 else 1

    def peak(self):
        return round(self.torch.cuda.max_memory_reserved() / 2**20)

    # ---- speech to text -------------------------------------------------------------------------
    def load_asr(self):
        from transformers import AutoProcessor, Qwen3ASRForConditionalGeneration
        self.proc = AutoProcessor.from_pretrained(packs.model_path(ASR) or ASR)
        self.model = Qwen3ASRForConditionalGeneration.from_pretrained(packs.model_path(ASR) or ASR, dtype=self.dtype, device_map='cuda').eval()

    def unload(self):
        self.model = None; gc.collect(); self.torch.cuda.empty_cache()

    def _request(self, audios):
        job = self.job
        inputs = self.proc.apply_transcription_request(audio=list(audios), language=[job['language_name']] * len(audios),
                                                       prompt=[job['names']] * len(audios) if job.get('names') else None)
        return inputs.to('cuda', self.dtype)

    def listen(self, audios):
        """[{'text', 'words': [{'text','prob'}]}] for a list of clips."""
        torch, tok = self.torch, self.proc.tokenizer
        try:
            inputs = self._request(audios)
            longest = max(len(a) for a in audios) / SR
            with torch.inference_mode():
                sure = Sureness(torch)
                sequences = self.model.generate(**inputs, max_new_tokens=60 + int(longest * 14), do_sample=False, logits_processor=[sure])
        except torch.cuda.OutOfMemoryError:
            torch.cuda.empty_cache()
            if len(audios) == 1:
                raise
            self.batch = 1
            return [x for a in audios for x in self.listen([a])]
        n = inputs['input_ids'].shape[1]
        out, kept = [], torch.stack(sure.kept, 1).tolist()
        for row in range(len(audios)):
            ids = sequences[row, n:].tolist()
            probs = kept[row][:len(ids)]
            stop = next((k for k, t in enumerate(ids) if t in tok.all_special_ids), len(ids))
            out.append(self._words(ids[:stop], probs[:stop]))
        return out

    def _words(self, ids, probs):
        tok = self.proc.tokenizer
        text, ends = '', []
        for k in range(1, len(ids) + 1):
            text = tok.decode(ids[:k], skip_special_tokens=True)
            ends.append(len(text.rstrip('\ufffd')))
        words, at = [], 0
        for w in split_words(text):
            a = text.find(w[0], at); b = a + len(w); at = b
            inside = [p for k, p in enumerate(probs) if ends[k] > a and (ends[k - 1] if k else 0) < b]
            words.append(dict(text=w, prob=min(inside) if inside else 1.0))
        return dict(text=text.strip(), words=words)

    def score(self, audio, texts):
        """Total log probability of each candidate transcript for the same audio."""
        torch, tok, out = self.torch, self.proc.tokenizer, []
        base = self._request([audio])
        n = base['input_ids'].shape[1]
        for text in texts:
            ids = torch.tensor([tok.encode(text, add_special_tokens=False) + [tok.convert_tokens_to_ids('<|im_end|>')]], device='cuda')
            inputs = dict(base)
            inputs['input_ids'] = torch.cat([base['input_ids'], ids], 1)
            inputs['attention_mask'] = torch.ones_like(inputs['input_ids'])
            with torch.inference_mode():
                logits = self.model(**inputs).logits[0, n - 1:-1].float()
            out.append(float(torch.log_softmax(logits, -1).gather(1, ids[0][:, None]).sum()))
        return out

    # ---- word times -----------------------------------------------------------------------------
    def load_aligner(self):
        from transformers import AutoProcessor, Qwen3ASRForTokenClassification
        self.aproc = AutoProcessor.from_pretrained(packs.model_path(ALIGN) or ALIGN)
        self.model = Qwen3ASRForTokenClassification.from_pretrained(packs.model_path(ALIGN) or ALIGN, dtype=self.dtype, device_map='cuda').eval()

    def align(self, audio, words):
        """Start and end (seconds in this clip) for every word."""
        if not words:
            return []
        if self.job.get('language_name') == 'English':
            words = [M.spoken(w) for w in words]         # "$1,000" takes as long to say as "one thousand dollars"
        clean = [self.aproc.split_words_for_alignment(w) for w in words]
        inputs, lists = self.aproc.prepare_forced_aligner_inputs(audio=audio, transcript=' '.join(words))
        inputs = inputs.to('cuda', self.dtype)
        with self.torch.inference_mode():
            logits = self.model(**inputs).logits
        items = self.aproc.decode_forced_alignment(logits=logits, input_ids=inputs['input_ids'], word_lists=lists,
                                                   timestamp_token_id=self.model.config.timestamp_token_id)[0]
        out, k = [], 0
        for parts in clean:
            mine = items[k:k + len(parts)]; k += len(parts)
            if mine:
                out.append((mine[0]['start_time'], mine[-1]['end_time']))
            else:
                t = out[-1][1] if out else 0.0
                out.append((t, t))
        return out

    def time_clips(self, command):
        self.load_aligner()
        return [self.align(cut(self.audio, c['start'], c['end']), c['words']) for c in command['clips']]

    # ---- commands from the orchestrator ------------------------------------------------------------
    def clips(self):
        return [cut(self.audio, c['start'], c['end']) for c in self.job['chunks']]

    def second_listen(self, command):
        """Transcribe every chunk, then score each disagreement with the first model."""
        job = self.job = {**self.job, **command}
        chunks, clips = job['chunks'], self.clips()
        self.load_asr()
        self.set_batch()
        heard = []
        while len(heard) < len(clips):
            heard += self.listen(clips[len(heard):len(heard) + self.batch])
            self.emit(stage='progress', seconds=chunks[len(heard) - 1]['end'], duration=job['duration'])
        out = []
        for clip, h, w in zip(clips, heard, job['whisper']):
            main, other = (h['words'], w['words']) if job['main'] == 'qwen' else (w['words'], h['words'])
            spans, texts = decide.variants(main, other) if not job.get('marks_only') else ([], [])
            out.append(dict(words=h['words'], texts=texts, scores=self.score(clip, texts) if spans else [0.0]))
        self.unload()
        return out

    def listen_again(self, final):
        """Hear everything once more in short pieces. In a long piece both models can skip the same quick restart or small word;
        in a short one Qwen often writes it. The differences only become marks."""
        jobs = [(n, *w) for n, words in enumerate(final) for w in decide.windows(words)]
        found, size = {}, max(1, self.batch * 2)
        order = sorted(range(len(jobs)), key=lambda k: jobs[k][2] - jobs[k][1])       # similar lengths together: less padding
        for k in range(0, len(order), size):
            now = order[k:k + size]
            for i, r in zip(now, self.listen([cut(self.audio, jobs[i][1], jobs[i][2]) for i in now])):
                found[i] = r['words']
        for i, (n, _, _, first, last) in enumerate(jobs):
            decide.mark_differences(final[n], first, last, found[i])

    def time_words(self, command):
        """Exact word times, the repeat check on the audio, and a second look at speech nobody wrote down."""
        job, final, chunks, clips = self.job, command['words'], self.job['chunks'], self.clips()
        rescued = 0
        if job['align']:
            self.load_aligner()
            def times(n):
                for w, (a, b) in zip(final[n], self.align(clips[n], [w['text'] for w in final[n]])):
                    w['start'], w['end'] = a + chunks[n]['start'], b + chunks[n]['start']
            for n in range(len(final)):
                times(n)
                self.emit(stage='progress', seconds=chunks[n]['end'], duration=job['duration'])
        else:
            for n, words in enumerate(final):
                M.borrow_times(words, job['whisper'][n]['words'], chunks[n]['start'], chunks[n]['end'])
        if not job.get('raw'):
            final = [decide.check_audio(words, chunks[n], self.audio) for n, words in enumerate(final)]
            gaps = [(n, a, b) for n, words in enumerate(final) for a, b in decide.join_gaps(decide.uncovered(words, chunks[n]['speech']), words)] if job['align'] else []
            if job['align'] and any(final):
                self.unload(); self.load_asr()
                added = {}
                for n, a, b in reversed(gaps):       # last first, so earlier positions stay valid
                    # Listen again to the gap together with its neighbours. Words that now appear between the same
                    # neighbours were said; a gap that was only a badly timed word brings nothing new.
                    words = final[n]
                    i0, i1, at = decide.around(words, a, b)
                    start = min(a - .15, words[i0]['start'] - .05) if i0 < i1 else a - .15
                    end = max(b + .15, words[i1 - 1]['end'] + .05) if i0 < i1 else b + .15
                    h = self.listen([cut(self.audio, max(0, start), end)])[0]
                    first, last, new = decide.extra_words(words[i0:i1], h['words'], at - i0)
                    if job.get('marks_only') or not new or np.mean([w['prob'] for w in new]) < .5:
                        decide.note(words, at, ' '.join(w['text'] for w in new), a, b)      # speech without text: say so
                    else:
                        old = ' '.join(w['text'] for w in words[i0 + first:i0 + last])
                        for k, w in enumerate(new):
                            w.update(start=(a + b) / 2, end=(a + b) / 2, low=True, alt=old, rescued=True, alt_with_previous=k > 0)
                        decide.carry(words[i0 + first:i0 + last], new, len(new))
                        final[n] = words[:i0 + first] + new + words[i0 + last:]; added[n] = True; rescued += 1
                if not added:
                    self.listen_again(final)
                if added:
                    self.unload(); self.load_aligner()
                    for n in added:
                        times(n)
                    self.unload(); self.load_asr(); self.listen_again(final)
        self.unload()
        return dict(words=final, rescued=rescued, peak_mb=self.peak())
