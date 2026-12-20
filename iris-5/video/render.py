#!/usr/bin/env python3
"""Assemble Handnote demo video from Playwright clips + AI narration + SRT.

Sections (total ≈ 2:35):
  s1 title card          12.0 s   narration s1
  s2 demo overview       32.4 s   raw/s2-demo-overview.webm
  s3 sign note (demo)    33.5 s   raw/s3-sign-note-demo.webm
  s4 live + usage        17.4 s   raw/live-s4-s6.webm  [0.25 .. 17.63]
  s5 live voice→avatar   23.2 s   raw/live-s4-s6.webm  [17.63 .. 40.82]
  s6 feedback + costs    13.7 s   raw/live-s4-s6.webm  [40.82 .. 54.52]
  s7 accessibility       15.8 s   raw/s7-accessibility.webm
  s8 closing card         7.2 s   narration s8

Output: video/sections/*.mp4 -> video/Handnote_IRIS5_DemoVideo_1080p.mp4
"""
import json
import re
import subprocess
import sys
from pathlib import Path

V = Path(__file__).resolve().parent
OUT = V / "sections"
OUT.mkdir(parents=True, exist_ok=True)
NAR = V / "narration"

NARR = {
    "s1": "Nine in ten deaf children are born to hearing parents. And when families live apart, the people who love them often cannot talk in the language they think in. This is Handnote.",
    "s2": "This is Handnote, a family messenger built around sign language. Mina is Deaf and signs ASL. Grandma Rose is hearing and uses her voice. Mina signs a note, and Sign-Speak IRIS 5 turns it into English text, timed captions, and a voice note for Grandma. Grandma answers the way she always does, by talking, and gets back a video of a signing avatar. Nobody has to switch language. With no key, the app runs in demo mode: four sample notes, and every simulated step is clearly labelled.",
    "s3": "Let's add a sign note. I pick a sample clip and send it. Handnote shows every stage: upload the clip, check the media, IRIS 5 reads the signs, write the English transcript, and make the voice note. In demo mode these steps are simulated, and the app says so. Live, Handnote posts the clip to Sign-Speak's files endpoint, asks IRIS 5, the glance model, to translate it, and receives text, timed segments, and an SRT caption file. One more call turns the text into a spoken voice note.",
    "s4": "Now let's go live. Handnote ships with a small, zero-dependency server. The secret API key stays on the server and never reaches the browser. The badge reads, Live, Sign-Speak, server key. And usage comes straight from the Sign-Speak account.",
    "s5": "Now I'll send Grandma's reply as a voice note. Speech-to-text writes her words down, and Sign-Speak's signing avatar model renders a video of an avatar signing them, with captions from the returned segments. This is a real API call: open How this was made, and every request is there. Method, endpoint, status, request id, and timing.",
    "s6": "Every line can be rated or corrected. That feedback goes back to Sign-Speak, to help IRIS 5 get better. At list rates a note costs a few cents, and the hackathon's hundred-dollar credit covers thousands of them.",
    "s7": "Handnote is built for Deaf users: captions on every video, keyboard first, AA contrast, and text size up to one hundred fifty percent. Demo clips never leave the browser, and live clips go only to Sign-Speak.",
    "s8": "Handnote. Family voice notes, in everyone's language. Try it free at the link on screen.",
}

LEAD = 0.40  # narration starts this many seconds into a section
CLIP_PRE = 0.25  # seconds of Playwright pre-roll at the start of each clip


def probe_dur(path: Path) -> float:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
        capture_output=True, text=True, check=True,
    ).stdout.strip()
    return float(out)


def srt_time(t: float) -> str:
    ms = int(round(t * 1000))
    h, ms = divmod(ms, 3600000)
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def split_cues(text: str):
    text = text.strip()
    sents = re.split(r"(?<=[.!?])\s+", text)
    chunks = []
    for s in sents:
        if len(s) <= 72:
            chunks.append(s)
            continue
        parts = re.split(r"(?<=[,;:])\s+", s)
        cur = ""
        for p in parts:
            if cur and len(cur) + 1 + len(p) > 72:
                chunks.append(cur)
                cur = p
            else:
                cur = f"{cur} {p}".strip() if cur else p
        if cur:
            chunks.append(cur)
    # hard-wrap anything still long
    out = []
    for c in chunks:
        while len(c) > 84:
            cut = c.rfind(" ", 0, 72)
            if cut < 20:
                cut = 72
            out.append(c[:cut].strip())
            c = c[cut:].strip()
        if c:
            out.append(c)
    return out


def make_srt(key: str, dur: float) -> Path:
    cues = split_cues(NARR[key])
    weights = [max(len(c), 8) for c in cues]
    total = sum(weights)
    t = LEAD
    end_all = LEAD + dur - 0.05
    span = end_all - t
    lines = []
    for i, (c, w) in enumerate(zip(cues, weights), 1):
        d = span * w / total
        lines.append(f"{i}\n{srt_time(t)} --> {srt_time(t + d - 0.03)}\n{c}\n")
        t += d
    p = OUT / f"{key}.srt"
    p.write_text("\n".join(lines), encoding="utf-8")
    return p


STYLE = ("FontName=Liberation Sans,FontSize=15,PrimaryColour=&H00FFFFFF,"
         "OutlineColour=&H10101010,BorderColour=&H10101010,Outline=1.3,Shadow=0.6,"
         "MarginV=20,Alignment=2")

SECTIONS = [
    # key, kind, source, start, length
    ("s1", "card", "frames/s1-card.png", 0.0, 12.0),
    ("s2", "clip", "raw/s2-demo-overview.webm", CLIP_PRE, 32.4),
    ("s3", "clip", "raw/s3-sign-note-demo.webm", CLIP_PRE, 33.5),
    ("s4", "clip", "raw/live-s4-s6.webm", CLIP_PRE, 17.4),
    ("s5", "clip", "raw/live-s4-s6.webm", CLIP_PRE + 17.4, 23.2),
    ("s6", "clip", "raw/live-s4-s6.webm", CLIP_PRE + 17.4 + 23.2, 13.6),
    ("s7", "clip", "raw/s7-accessibility.webm", CLIP_PRE, 15.8),
    ("s8", "card", "frames/s8-card.png", 0.0, 7.2),
]


def render_section(key, kind, src, start, length, nar_dur):
    srcp = V / src
    narp = NAR / f"{key}.mp3"
    srt = make_srt(key, nar_dur)
    out = OUT / f"{key}.mp4"
    vf_sub = f"subtitles={srt}:force_style='{STYLE}'"
    af = f"aresample=48000,aformat=channel_layouts=stereo,adelay={int(LEAD*1000)}|{int(LEAD*1000)},apad"
    if kind == "card":
        cmd = [
            "ffmpeg", "-y", "-loglevel", "error",
            "-loop", "1", "-framerate", "25", "-t", f"{length + 0.5:.2f}", "-i", str(srcp),
            "-i", str(narp),
            "-filter_complex",
            f"[0:v]scale=1920:1080:flags=lanczos,fps=25,fade=t=in:st=0:d=0.5,fade=t=out:st={length-0.6:.2f}:d=0.6,{vf_sub},format=yuv420p[v];"
            f"[1:a]{af}[a]",
            "-map", "[v]", "-map", "[a]", "-t", f"{length:.2f}",
        ]
    else:
        cmd = [
            "ffmpeg", "-y", "-loglevel", "error",
            "-ss", f"{start:.3f}", "-t", f"{length:.2f}", "-i", str(srcp),
            "-i", str(narp),
            "-filter_complex",
            f"[0:v]scale=1920:1080:flags=lanczos,fps=25,{vf_sub},format=yuv420p[v];"
            f"[1:a]{af}[a]",
            "-map", "[v]", "-map", "[a]", "-t", f"{length:.2f}",
        ]
    cmd += [
        "-c:v", "libx264", "-preset", "medium", "-crf", "18",
        "-r", "25", "-g", "50", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2",
        "-movflags", "+faststart", str(out),
    ]
    subprocess.run(cmd, check=True)
    return out


def main():
    only = set(sys.argv[1:]) or None
    durs = {k: probe_dur(NAR / f"{k}.mp3") for k in NARR}
    print("narration durations:", {k: round(v, 2) for k, v in durs.items()})
    files = []
    for key, kind, src, start, length in SECTIONS:
        if only and key not in only:
            p = OUT / f"{key}.mp4"
        else:
            p = render_section(key, kind, src, start, length, durs[key])
            print("rendered", p.name, round(probe_dur(p), 2), "s")
        files.append(p)
    if not only:
        lst = OUT / "concat.txt"
        lst.write_text("\n".join(f"file '{p.name}'" for p in files), encoding="utf-8")
        final = V / "Handnote_IRIS5_DemoVideo_1080p.mp4"
        subprocess.run([
            "ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0",
            "-i", str(lst), "-c", "copy", "-movflags", "+faststart", str(final),
        ], check=True)
        print("final:", final, round(probe_dur(final), 2), "s", round(final.stat().st_size / 1e6, 1), "MB")


if __name__ == "__main__":
    main()
