#!/bin/sh
# Makes the two Hindi test clips for Spike 1 with the macOS voice Lekha.
# Output: clips/promise.pcm and clips/cutin.pcm. Raw PCM16, 16 kHz, mono, with 1.2 s of silence at the end.
# The voice is synthetic. No real buyer speech is used.
set -e
cd "$(dirname "$0")"
mkdir -p clips
make() {
  say -v Lekha -o "clips/$1.aiff" "$2"
  ffmpeg -y -loglevel error -i "clips/$1.aiff" -af "apad=pad_dur=1.2" -ar 16000 -ac 1 -f s16le "clips/$1.pcm"
  rm "clips/$1.aiff"
}
make promise "तीस तारीख तक कर देंगे"
make cutin "रुकिए, मेरी बात सुनिए"
ls -l clips
