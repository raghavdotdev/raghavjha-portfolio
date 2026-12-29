#!/bin/sh
# Builds the bundled "Sync Reel": an original one-minute test film with a running seconds
# counter, a beep every second, two audio tracks and subtitles. Nothing in it is third party.
set -e
cd "$(dirname "$0")/.."
T=$(mktemp -d)
awk 'BEGIN{print "WEBVTT\n"; for(i=0;i<30;i++){a=i*2;b=a+2; printf "%02d:%02d.000 --> %02d:%02d.000\nIf you both read %d, you are in sync.\n\n",a/60,a%60,b/60,b%60,a}}' > "$T/en.vtt"
ffmpeg -y -v error -f lavfi -i "testsrc=size=1920x1080:rate=24:duration=60" \
  -f lavfi -i "sine=frequency=330:beep_factor=3:duration=60" \
  -f lavfi -i "sine=frequency=220:beep_factor=4:duration=60" \
  -map 0:v -map 1:a -map 2:a \
  -vf "hue=h=-20:s=0.5,eq=brightness=-0.1" -c:v libx264 -preset ultrafast -crf 16 -c:a aac \
  -metadata:s:a:0 language=eng -metadata:s:a:0 title="High tone" \
  -metadata:s:a:1 language=hin -metadata:s:a:1 title="Low tone" "$T/reel.mp4"
rm -rf public/samples/sync-reel
node media/transcode.mjs "$T/reel.mp4" public/samples/sync-reel
cp "$T/en.vtt" public/samples/sync-reel/en.vtt
rm -rf "$T"
