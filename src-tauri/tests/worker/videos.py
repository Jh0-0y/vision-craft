"""Test video set for `extract-frames` (and later `predict-video`). Nothing big is checked in:
this makes the files with the local ffmpeg.

    VC_FFMPEG=/opt/homebrew/bin/ffmpeg python videos.py <out dir>

Encoders here (libx264, libx265) are for test files only; the app itself does not need them.
`make(out)` returns {name: path}. Small sizes on purpose (whole set is a few hundred KiB).
"""

import json
import os
import subprocess
import sys
from pathlib import Path

SRC = "testsrc2=size=320x240:rate={rate}:duration={secs}"
X264 = ["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-g", "15", "-bf", "2"]

# name -> (ffmpeg args after `-y`, what it is). `{o}` is the output path.
GOOD = {
    "cfr30.mp4": (["-f", "lavfi", "-i", SRC.format(rate=30, secs=2), *X264, "{o}"],
                  "H.264 8-bit 30 fps, 60 frames, B-frames"),
    "cfr2997.mp4": (["-f", "lavfi", "-i", SRC.format(rate="30000/1001", secs=1.5), *X264, "{o}"],
                    "H.264 8-bit 29.97 fps"),
    "vfr.mp4": (["-f", "lavfi", "-i", SRC.format(rate=30, secs=2), "-vf",
                 "setpts='if(lt(N,30),N/30,1+(N-30)/10)/TB'", "-fps_mode", "passthrough", *X264, "{o}"],
                "variable frame rate: 30 frames at 30 fps then 30 at 10 fps"),
    "hevc10.mp4": (["-f", "lavfi", "-i", SRC.format(rate=25, secs=1), "-c:v", "libx265", "-pix_fmt",
                    "yuv420p10le", "-tag:v", "hvc1", "-x265-params", "log-level=error", "{o}"],
                   "HEVC 10-bit (phone style)"),
    "h264_10.mp4": (["-f", "lavfi", "-i", SRC.format(rate=25, secs=1), *X264[:4], "-pix_fmt", "yuv420p10le",
                     "-profile:v", "high10", "{o}"], "H.264 10-bit"),
    "vp9.webm": (["-f", "lavfi", "-i", SRC.format(rate=25, secs=1), "-c:v", "libvpx-vp9", "-deadline", "realtime",
                  "-g", "10", "{o}"], "VP9 in webm (no nb_frames)"),
    "av1.mp4": (["-f", "lavfi", "-i", SRC.format(rate=25, secs=1), "-c:v", "libsvtav1", "-preset", "10", "{o}"], "AV1 in mp4"),
    "h264.mkv": (["-i", "{cfr30}", "-c", "copy", "{o}"], "cfr30 in matroska (no nb_frames)"),
    "rot90.mp4": (["-display_rotation", "90", "-i", "{cfr30}", "-c", "copy", "{o}"],
                  "cfr30 with a 90 degree display matrix (not re-encoded)"),
    "still.mp4": (["-f", "lavfi", "-i", "color=c=gray:size=320x240:rate=30:duration=1", *X264, "{o}"],
                  "30 identical frames (similar-frame skipping)"),
    "dot.mp4": (["-f", "lavfi", "-i", "color=c=gray:size=320x240:rate=10:duration=1", "-f", "lavfi", "-i",
                 "color=c=white:size=12x12:rate=10:duration=1", "-filter_complex", "[0][1]overlay=x='t*200':y=100",
                 *X264, "{o}"], "10 frames, a 12 px square moving 20 px a frame on a still background"),
}
# Files that must be refused (by ffprobe rules in Rust, or by the worker when opened).
BAD = {
    "hls_as.mp4": "#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\n{cfr30}\n#EXT-X-ENDLIST\n",
    "concat_as.mp4": "ffconcat version 1.0\nfile '{cfr30}'\n",
}


def make(out: Path, ffmpeg: str | None = None) -> dict[str, Path]:
    ffmpeg = ffmpeg or os.environ.get("VC_FFMPEG", "ffmpeg")
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    paths = {n: out / n for n in [*GOOD, *BAD, "truncated.mp4", "noise.mp4"]}
    fill = {"cfr30": str(paths["cfr30.mp4"])}
    for name, (args, _) in GOOD.items():
        cmd = [ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
               *[a.format(o=paths[name], **fill) for a in args]]
        subprocess.run(cmd, check=True, env={**os.environ, "SVT_LOG": "1"})  # SVT-AV1: errors only
    for name, text in BAD.items():
        paths[name].write_text(text.format(**fill))
    whole = paths["cfr30.mp4"].read_bytes()
    paths["truncated.mp4"].write_bytes(whole[: len(whole) // 2])  # moov is at the end: no index
    paths["noise.mp4"].write_bytes(os.urandom(4096))
    return paths


def ffprobe(path: Path) -> tuple[dict, list[float]]:
    """(`probe` as the app sends it (security p6-video-limits 2-4) to the worker, every frame's time in ms) from VC_FFPROBE."""
    cmd = [os.environ.get("VC_FFPROBE", "ffprobe"), "-v", "error", "-select_streams", "v:0", "-of", "json",
           "-count_packets", "-show_entries",
           "stream=width,height,avg_frame_rate,nb_frames,nb_read_packets,codec_name:stream_side_data=rotation"
           ":frame=best_effort_timestamp_time", "-show_frames", str(path)]
    j = json.loads(subprocess.run(cmd, check=True, capture_output=True).stdout)
    s = j["streams"][0]
    rot = next((d["rotation"] for d in s.get("side_data_list", []) if "rotation" in d), 0)
    probe = {"width": s["width"], "height": s["height"], "rotation": int(rot),
             "fps": [int(v) for v in s["avg_frame_rate"].split("/")],
             "codec": s["codec_name"], **({"frames": int(s["nb_frames"]), "frames_from": "nb_frames"}
                                          if s.get("nb_frames") else
                                          {"frames": int(s["nb_read_packets"]), "frames_from": "packets"})}
    return probe, [float(f["best_effort_timestamp_time"]) * 1000 for f in j["frames"]]


if __name__ == "__main__":
    for name, p in make(Path(sys.argv[1])).items():
        print(f"{p.stat().st_size:>8}  {name}")
