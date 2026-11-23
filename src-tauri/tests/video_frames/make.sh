#!/bin/sh
# Frame check videos (PM P6 H-3): every frame carries its source frame number N as a 12-bit bar
# code (12 blocks of 40 px across a 480×96 frame, block b white when bit b of N is set).
#   cfr.mp4   libx264 with B-frames at 30000/1001 from 0: played as is
#   vfr.mkv   30 fps then 15 fps, some frames 0.4 frame late: converted
#   gap.mp4   30 fps with frame 100 dropped (r 30/1, avg 18015/601, a phone video): converted
#   late.mp4  video starts 0.5 s after an audio track at 0: converted
#   rot.mp4   stored turned 90° clockwise with a display matrix turning it back: converted
#   jitter.mp4  30 fps, frame 400 shown 0.6 frame late (r 30/1): converted
#   step.mp4    30 fps, every 7th frame 0.5 frame late: converted
#   (both encoded at time base 1/90000 so the fractional delay survives; checked below)
#   dropdup.mp4 30 fps, one frame dropped at 300 and one doubled at 600 (r and avg 30/1): converted
#   r60.mp4, r60ntsc.mp4  60/1 and 60000/1001 with B-frames: played as is
# Usage: sh make.sh <out dir>   (VC_FFMPEG and VC_FFPROBE, default ffmpeg and ffprobe; needs libx264
# for the test files only)
set -e
FF=${VC_FFMPEG:-ffmpeg}
FP=${VC_FFPROBE:-ffprobe}
OUT=${1:?out dir}
mkdir -p "$OUT"
cd "$OUT"
CODE="lum='255*mod(floor(N/pow(2,floor(X/40))),2)':cb=128:cr=128"
SRC="color=black:s=480x96:r=30,format=yuv420p"
X264="-c:v libx264 -crf 18 -pix_fmt yuv420p"
q() { $FF -y -hide_banner -v error "$@"; }
q -f lavfi -i "color=black:s=480x96:r=30000/1001,format=yuv420p" -frames:v 600 -vf "geq=$CODE" \
  $X264 -bf 3 -g 60 cfr.mp4
q -f lavfi -i "$SRC" -frames:v 600 \
  -vf "geq=$CODE,setpts='(N+gte(N,300)*(N-300)+gte(mod(N,10),5)*0.4)/30/TB'" \
  -fps_mode passthrough $X264 vfr.mkv
q -f lavfi -i "$SRC" -frames:v 1201 -vf "geq=$CODE,select='not(eq(n\,100))'" -fps_mode passthrough \
  $X264 gap.mp4
q -f lavfi -i "$SRC" -f lavfi -i "sine=d=5" -frames:v 120 -vf "geq=$CODE,setpts=PTS+0.5/TB" \
  -fps_mode passthrough $X264 -c:a aac -shortest late.mp4
q -f lavfi -i "$SRC" -frames:v 300 -vf "geq=$CODE,transpose=1" $X264 rot-raw.mp4
q -display_rotation 90 -i rot-raw.mp4 -c copy rot.mp4
rm rot-raw.mp4
# Time base 1/90000 end to end, pts in whole ticks (3000 a frame): at the default 1/30 the
# fractional pts round back onto the grid.
TB90="-fps_mode passthrough -enc_time_base 1/90000 $X264 -bf 0"
q -f lavfi -i "$SRC" -frames:v 900 -vf "geq=$CODE,settb=1/90000,setpts='N*3000+1800*eq(N,400)'" \
  $TB90 jitter.mp4
q -f lavfi -i "$SRC" -frames:v 600 -vf "geq=$CODE,settb=1/90000,setpts='N*3000+1500*eq(mod(N,7),3)'" \
  $TB90 step.mp4
# The pts must be the intended ones (3000 ticks a frame), or the files test nothing.
pts() { $FP -v error -select_streams v -show_entries packet=pts -of csv=p=0 "$1" | sort -n; }
pts jitter.mp4 | awk '{ n = NR - 1; w = n * 3000 + (n == 400) * 1800 } $1 != w && bad++ < 5 { print "jitter.mp4 frame " n ": pts " $1 ", want " w } END { exit bad || NR != 900 }'
pts step.mp4 | awk '{ n = NR - 1; w = n * 3000 + (n % 7 == 3) * 1500 } $1 != w && bad++ < 5 { print "step.mp4 frame " n ": pts " $1 ", want " w } END { exit bad || NR != 600 }'
q -f lavfi -i "$SRC" -frames:v 900 \
  -vf "geq=$CODE,setpts='(N+gte(N,300)-gte(N,600)*0.5-gte(N,601)*0.5)/30/TB'" -fps_mode passthrough \
  $X264 -bf 0 dropdup.mp4
for r in 60 60000/1001; do
  q -f lavfi -i "color=black:s=480x96:r=$r,format=yuv420p" -frames:v 300 -vf "geq=$CODE" $X264 -bf 2 \
    "r$(echo $r | sed 's|60000/1001|60ntsc|').mp4"
done
