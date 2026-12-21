import sys
import subprocess
import numpy as np
from faster_whisper import WhisperModel

# Usage: python scripts/transcribe_ass.py <audio_path> <out_ass_path>
audio_path = sys.argv[1]
out_ass = sys.argv[2]

def fmt_ass(sec):
    sec = max(0.0, float(sec))
    h = int(sec // 3600)
    m = int((sec % 3600) // 60)
    s = sec % 60
    return f"{h}:{m:02d}:{s:05.2f}"

# Decode via FFmpeg to 16kHz mono float32 PCM (completely avoids PyAV metadata_errors mismatch!)
raw_pcm = subprocess.check_output([
    "ffmpeg", "-v", "error", "-i", audio_path,
    "-f", "f32le", "-ac", "1", "-ar", "16000", "-"
])
audio_np = np.frombuffer(raw_pcm, dtype=np.float32)

model = WhisperModel("base", device="cpu", compute_type="int8")
segments, _ = model.transcribe(audio_np, language="ru", word_timestamps=True, vad_filter=True)

words = []
for seg in segments:
    if not seg.words:
        continue
    for w in seg.words:
        txt = (w.word or "").strip()
        if txt:
            words.append((w.start, w.end, txt))

# Group into crisp 2-3 word single-line chunks (max ~20 chars) like @y0u_alsolo
groups = []
cur = []
for start, end, txt in words:
    cur_len = sum(len(x[2]) for x in cur) + max(0, len(cur) - 1)
    if cur and (len(cur) >= 3 or cur_len + 1 + len(txt) > 20):
        groups.append(cur)
        cur = [(start, end, txt)]
    else:
        cur.append((start, end, txt))
if cur:
    groups.append(cur)

events = []
for grp in groups:
    g_start = grp[0][0]
    g_end = max(g_start + 0.18, grp[-1][1])
    # Exact per-word highlight: active word glows yellow, others stay crisp white!
    for wi, (ws, we, _) in enumerate(grp):
        ev_start = g_start if wi == 0 else ws
        ev_end = g_end if wi == len(grp) - 1 else max(ev_start + 0.08, grp[wi + 1][0])
        parts = []
        for k, (_, _, t) in enumerate(grp):
            color = "&H0015CCFA&" if k == wi else "&H00FFFFFF&"
            parts.append(f"{{\\c{color}}}{t.upper()}")
        line = " ".join(parts)
        events.append(f"Dialogue: 0,{fmt_ass(ev_start)},{fmt_ass(ev_end)},Default,,0,0,0,,{line}")

header = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,DejaVu Sans,60,&H00FFFFFF&,&H0015CCFA&,&H00181C24&,&H00000000&,-1,0,0,0,100,100,0,0,1,7,2,2,48,140,460,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""

with open(out_ass, "w", encoding="utf-8") as f:
    f.write(header + "\n".join(events) + "\n")

print(f"WHISPER ASS OK: {len(words)} words -> {len(groups)} groups -> {out_ass}")
