#!/usr/bin/env bash
# Mengubah video mentah kiriman dashboard menjadi video 720p, preview 6 detik dan thumbnail.
# Pemakaian: process-upload.sh <folder kiriman> <folder website>
# Isi folder kiriman: job.txt (satu nama video per baris) dan potongan file <nama>.000, <nama>.001, dst.
set -uo pipefail
in=$1; site=$2; ok=0
mkdir -p "$site/assets/videos" "$site/assets/previews" "$site/assets/thumbs"
tmp=$(mktemp -d)

while IFS= read -r n || [ -n "$n" ]; do
  n=${n%$'\r'}
  [[ $n =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]] || { echo "skip: nama tidak valid"; continue; }
  [ -e "$site/assets/videos/$n.mp4" ] && { echo "skip: $n sudah ada"; continue; }
  cat "$in/$n".[0-9][0-9][0-9] > "$tmp/raw" || { echo "FAIL $n: potongan tidak ada"; continue; }
  dur=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$tmp/raw" | tr -d '\r')
  start=$(awk -v d="${dur:-0}" 'BEGIN{print (d>8)?1:0}')

  if ffmpeg -v error -nostdin -y -i "$tmp/raw" -map 0:v:0 -map 0:a:0? \
       -vf "scale='if(gt(iw,ih),1280,720)':-2:flags=lanczos,format=yuv420p" -fpsmax 30 \
       -c:v libx264 -preset medium -crf 25 -maxrate 1100k -bufsize 2200k \
       -c:a aac -b:a 96k -ac 2 -map_metadata -1 -movflags +faststart "$tmp/video.mp4" \
  && ffmpeg -v error -nostdin -y -ss "$start" -i "$tmp/video.mp4" -t 6 -an \
       -vf "scale='if(gt(iw,ih),854,480)':-2,format=yuv420p" -c:v libx264 -preset medium -crf 28 \
       -maxrate 450k -bufsize 900k -movflags +faststart "$tmp/preview.mp4" \
  && ffmpeg -v error -nostdin -y -ss "$start" -i "$tmp/video.mp4" -frames:v 1 -q:v 4 "$tmp/thumb.jpg" \
  && [ -s "$tmp/thumb.jpg" ] && [ "$(wc -c < "$tmp/video.mp4")" -lt 95000000 ]; then
    mv "$tmp/video.mp4" "$site/assets/videos/$n.mp4"
    mv "$tmp/preview.mp4" "$site/assets/previews/$n.mp4"
    mv "$tmp/thumb.jpg" "$site/assets/thumbs/$n.jpg"
    ok=$((ok+1)); echo "ok $n (${dur}s)"
  else
    echo "FAIL $n: file tidak bisa diproses atau hasilnya terlalu besar"
  fi
  rm -f "$tmp"/*
done < "$in/job.txt"

rm -rf "$tmp"
echo "selesai: $ok video"
