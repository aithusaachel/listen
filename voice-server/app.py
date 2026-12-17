"""Listen voice server on a free Hugging Face ZeroGPU Space: Kokoro text-to-speech and Whisper speech-to-text.

API (Gradio): render(texts_json, voice, speed, mode) -> JSON
  texts_json: JSON list of paragraphs
  mode: "auto" (graphics card, falling back to processor), "gpu" or "cpu"
  returns {"device", "took", "clips": [{"mp3": base64, "duration": s, "words": [[word, start, end], ...]}]}

API (Gradio): transcribe(clips_json, language, mode, words) -> JSON
  clips_json: JSON list of base64 FLAC or WAV files (16 kHz mono, 30 s at most each)
  language: "" to detect, or a Whisper language name or code ("english", "fr", ...)
  words: optional names and terms to expect, shown to Whisper as a prompt
  returns {"device", "took", "results": [{"text", "language", "segments": [[start, end, text], ...]}]}
"""
import base64
import io
import json
import time

import spaces  # must be imported before torch on ZeroGPU
import gradio as gr
import numpy as np
import soundfile as sf
import torch
from kokoro import KModel, KPipeline
from transformers import pipeline as hf_pipeline

SR = 24000
MAX_PARAGRAPHS = 64
MAX_CHARS = 60000

cpu_model = KModel().eval()
gpu_model = KModel().to("cuda").eval() if torch.cuda.is_available() else None
pipelines = {code: KPipeline(lang_code=code, model=False) for code in "ab"}

VOICES = [
    "af_heart", "af_bella", "af_nicole", "af_aoede", "af_kore", "af_sarah", "af_nova", "af_sky", "af_alloy",
    "af_jessica", "af_river", "am_michael", "am_fenrir", "am_puck", "am_echo", "am_eric", "am_liam", "am_onyx",
    "am_adam", "bf_emma", "bf_isabella", "bf_alice", "bf_lily", "bm_george", "bm_fable", "bm_lewis", "bm_daniel",
]


def synth(text, voice, speed, model, device):
    pipeline = pipelines[voice[0]]
    pack = pipeline.load_voice(voice)
    parts, words, offset = [], [], 0.0
    for result in pipeline(text, voice, speed):
        ps = result.phonemes
        if not ps:
            continue
        out = model(ps, pack[len(ps) - 1].to(device), speed, return_output=True)
        audio = out.audio.detach().cpu().numpy()
        tokens = result.tokens or []
        try:
            KPipeline.join_timestamps(tokens, out.pred_dur)
            for t in tokens:
                if t.start_ts is not None and t.end_ts is not None and t.text.strip():
                    words.append([t.text, round(offset + t.start_ts, 3), round(offset + t.end_ts, 3)])
        except Exception:
            pass
        parts.append(audio)
        offset += len(audio) / SR
    audio = np.concatenate(parts) if parts else np.zeros(1, dtype=np.float32)
    return audio, words


def synth_many(texts, voice, speed, model, device):
    with torch.inference_mode():
        return [synth(t, voice, speed, model, device) for t in texts]


@spaces.GPU(duration=40)
def synth_gpu(texts, voice, speed):
    return synth_many(texts, voice, speed, gpu_model, "cuda")


def trim(audio, words, threshold=0.006, pad=0.03):
    loud = np.flatnonzero(np.abs(audio) > threshold)
    if loud.size == 0:
        return audio, words
    p = int(SR * pad)
    start, end = max(0, loud[0] - p), min(len(audio), loud[-1] + p)
    shift = start / SR
    limit = (end - start) / SR
    words = [[w, round(max(0.0, s - shift), 3), round(min(limit, e - shift), 3)] for w, s, e in words]
    return audio[start:end], words


def mp3(audio):
    buf = io.BytesIO()
    sf.write(buf, audio, SR, format="MP3")
    return base64.b64encode(buf.getvalue()).decode()


def render(texts_json, voice, speed, mode):
    t0 = time.time()
    texts = [str(t).strip() for t in json.loads(texts_json or "[]") if str(t).strip()]
    if not texts or len(texts) > MAX_PARAGRAPHS or sum(map(len, texts)) > MAX_CHARS:
        raise gr.Error(f"Send 1 to {MAX_PARAGRAPHS} paragraphs, {MAX_CHARS} characters at most.")
    if voice not in VOICES:
        raise gr.Error("Unknown voice.")
    speed = max(0.5, min(2.0, float(speed or 1.0)))
    results, device, note = None, "cpu", ""
    if mode in ("auto", "gpu") and gpu_model is not None:
        try:
            results, device = synth_gpu(texts, voice, speed), "gpu"
        except Exception as e:  # out of daily GPU time, or no GPU free right now
            note = str(e)[:200]
            if mode == "gpu":
                raise gr.Error("Graphics card unavailable: " + note)
    if results is None:
        results = synth_many(texts, voice, speed, cpu_model, "cpu")
    clips = []
    for audio, words in results:
        audio, words = trim(audio, words)
        clips.append({"mp3": mp3(audio), "duration": round(len(audio) / SR, 3), "words": words})
    return {"device": device, "took": round(time.time() - t0, 3), "note": note, "clips": clips}


# ---------- speech to text ----------

# the full model on the graphics card (most accurate); the faster turbo model on the processor
STT_MODEL_GPU = "openai/whisper-large-v3"
STT_MODEL_CPU = "openai/whisper-large-v3-turbo"
STT_SR = 16000
MAX_CLIPS = 8
MAX_CLIP_SECONDS = 30.5



def make_asr(model, dtype, device):
    try:  # newer transformers name the argument "dtype"
        return hf_pipeline("automatic-speech-recognition", model=model, dtype=dtype, device=device)
    except TypeError:
        return hf_pipeline("automatic-speech-recognition", model=model, torch_dtype=dtype, device=device)


stt_gpu = make_asr(STT_MODEL_GPU, torch.float16, "cuda") if torch.cuda.is_available() else None
_stt_cpu = None


def stt_cpu():
    global _stt_cpu
    if _stt_cpu is None:
        _stt_cpu = make_asr(STT_MODEL_CPU, torch.float32, "cpu")
    return _stt_cpu


# what Whisper tends to "hear" in silence or music; dropped when the clip is that and nothing else
JUNK = {
    "thank you.", "thank you", "thanks for watching!", "thanks for watching.", "thank you for watching.",
    "thank you for watching!", "you", "bye.", "bye!", ".", "subtitles by the amara.org community",
    "please subscribe.", "i'll see you next time.", "thank you so much for watching!",
}


def load_clip(b64):
    audio, sr = sf.read(io.BytesIO(base64.b64decode(b64)), dtype="float32", always_2d=True)
    audio = audio.mean(axis=1)
    if sr != STT_SR:  # the app always sends 16 kHz; this is only a safety net
        n = int(round(len(audio) * STT_SR / sr))
        audio = np.interp(np.linspace(0, len(audio) - 1, n), np.arange(len(audio)), audio).astype(np.float32)
    return audio


def stt_run(asr, audios, language, words="", beams=1):
    kw = {"task": "transcribe"}
    if beams > 1:
        kw["num_beams"] = beams
    if language:
        kw["language"] = language
    inputs = [{"raw": a, "sampling_rate": STT_SR} for a in audios]
    with torch.inference_mode():
        if words:
            try:  # names and terms to expect help Whisper spell them
                ids = asr.tokenizer.get_prompt_ids(words[-300:], return_tensors="pt").to(asr.model.device)
                outs = asr(inputs, batch_size=len(audios), return_timestamps=True, generate_kwargs={**kw, "prompt_ids": ids})
                return [strip_prompt(o, words) for o in (outs if isinstance(outs, list) else [outs])]
            except Exception:
                pass
        return asr(inputs, batch_size=len(audios), return_timestamps=True, generate_kwargs=kw)


def strip_prompt(out, words):
    # some versions echo the prompt at the start of the text
    w = words.strip()
    if w and (out.get("text") or "").strip().startswith(w):
        out["text"] = out["text"].strip()[len(w):]
        for c in out.get("chunks") or []:
            if (c.get("text") or "").strip().startswith(w):
                c["text"] = c["text"].strip()[len(w):]
    return out


def stt_seconds(audios, language, words=""):
    return min(150, 10 + int(sum(len(a) for a in audios) / STT_SR / 4))


@spaces.GPU(duration=stt_seconds)
def stt_on_gpu(audios, language, words=""):
    try:  # beam search: a little slower, a little more accurate
        return stt_run(stt_gpu, audios, language, words, beams=5)
    except Exception:  # out of memory, or a version that can't combine these options: plain decoding
        torch.cuda.empty_cache()
        return stt_run(stt_gpu, audios, language, words)


def tidy(out, length):
    segs = []
    for c in out.get("chunks") or []:
        t = (c.get("text") or "").strip()
        if not t:
            continue
        a, b = c.get("timestamp") or (None, None)
        a = 0.0 if a is None else float(a)
        b = length if b is None else min(float(b), length)
        segs.append([round(a, 2), round(max(a, b), 2), t])
    text = " ".join(s[2] for s in segs).strip() or (out.get("text") or "").strip()
    if text.lower() in JUNK:
        return "", []
    if not segs and text:
        segs = [[0.0, round(length, 2), text]]
    return text, segs


def transcribe(clips_json, language, mode, words=""):
    t0 = time.time()
    clips = json.loads(clips_json or "[]")
    if not isinstance(clips, list) or not clips or len(clips) > MAX_CLIPS:
        raise gr.Error(f"Send 1 to {MAX_CLIPS} clips.")
    try:
        audios = [load_clip(c) for c in clips]
    except Exception:
        raise gr.Error("Could not read the audio.")
    if any(len(a) > MAX_CLIP_SECONDS * STT_SR for a in audios):
        raise gr.Error("Each clip must be 30 seconds or less.")
    language = (language or "").strip().lower()[:20] or None
    words = (words or "").strip()[:300]
    outs, device, note = None, "cpu", ""
    if mode in ("auto", "gpu") and stt_gpu is not None:
        try:
            outs, device = stt_on_gpu(audios, language, words), "gpu"
        except Exception as e:  # out of daily GPU time, or no GPU free right now
            note = str(e)[:200]
            if mode == "gpu":
                raise gr.Error("Graphics card unavailable: " + note)
    if outs is None:
        outs = stt_run(stt_cpu(), audios, language, words)
    if isinstance(outs, dict):
        outs = [outs]
    results = []
    for out, a in zip(outs, audios):
        text, segs = tidy(out, len(a) / STT_SR)
        results.append({"text": text, "segments": segs})
    return {"device": device, "took": round(time.time() - t0, 3), "note": note, "results": results}


def try_stt(path):
    if not path:
        return "Record or upload something first."
    audio, sr = sf.read(path, dtype="float32", always_2d=True)
    audio = audio.mean(axis=1)
    if sr != STT_SR:
        n = int(round(len(audio) * STT_SR / sr))
        audio = np.interp(np.linspace(0, len(audio) - 1, n), np.arange(len(audio)), audio).astype(np.float32)
    audio = audio[: 30 * STT_SR]
    buf = io.BytesIO()
    sf.write(buf, audio, STT_SR, format="WAV", subtype="PCM_16")
    out = transcribe(json.dumps([base64.b64encode(buf.getvalue()).decode()]), "", "auto", "")
    return f"{out['results'][0]['text']}\n\n({out['device']} · {out['took']} s, first 30 s only)"


def try_it(text, voice):
    out = render(json.dumps([text]), voice, 1.0, "auto")
    clip = out["clips"][0]
    path = f"/tmp/try_{int(time.time() * 1000)}.mp3"
    with open(path, "wb") as f:
        f.write(base64.b64decode(clip["mp3"]))
    return path, f"{out['device']} · {out['took']} s for {clip['duration']} s of audio"


with gr.Blocks(title="Listen voice") as demo:
    gr.Markdown("### Listen voice server")
    with gr.Tab("Speak"):
        box = gr.Textbox(value="This is Listen, reading to you in a natural voice.", label="Text")
        pick = gr.Dropdown(VOICES, value="af_heart", label="Voice")
        out = gr.Audio(label="Audio", type="filepath")
        info = gr.Markdown()
        gr.Button("Speak").click(try_it, [box, pick], [out, info], api_name="try_it")
    with gr.Tab("Transcribe"):
        mic = gr.Audio(sources=["microphone", "upload"], type="filepath", label="Audio")
        heard = gr.Textbox(label="Text", lines=6)
        gr.Button("Transcribe").click(try_stt, [mic], [heard], api_name="try_stt")
    api_in = [gr.Textbox(visible=False), gr.Textbox(visible=False), gr.Number(visible=False), gr.Textbox(visible=False)]
    api_out = gr.JSON(visible=False)
    gr.Button(visible=False).click(render, api_in, api_out, api_name="render")
    stt_in = [gr.Textbox(visible=False), gr.Textbox(visible=False), gr.Textbox(visible=False), gr.Textbox(visible=False)]
    stt_out = gr.JSON(visible=False)
    gr.Button(visible=False).click(transcribe, stt_in, stt_out, api_name="transcribe")

demo.queue(default_concurrency_limit=4).launch()
