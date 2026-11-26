#!/bin/sh
set -e
for v in "$@"; do
  s=$(date +%s.%N)
  python -m piper -m "models/pt_BR-$v.onnx" -f "out/piper_$v.wav" < texto.txt
  e=$(date +%s.%N)
  d=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "out/piper_$v.wav")
  echo "$v: total=$(python -c "print(round($e-$s,2))")s audio=${d}s"
done
