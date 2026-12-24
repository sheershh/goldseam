#!/usr/bin/env bash
# Downloads a pinned open-weights model and refuses it if the hash does not match.
set -euo pipefail
case "$1" in
  gpt-oss-20b)
    url=https://huggingface.co/ggml-org/gpt-oss-20b-GGUF/resolve/main/gpt-oss-20b-MXFP4.gguf
    sha=27cd6c432c7672cb812a92f611cf3ba7bbc35928262bb1e1253ff4ee6ae35901 ;;
  qwen3-coder-30b)
    url=https://huggingface.co/unsloth/Qwen3-Coder-30B-A3B-Instruct-GGUF/resolve/main/Qwen3-Coder-30B-A3B-Instruct-UD-Q2_K_XL.gguf
    sha=3dee4686d756e8842aec638c5725666c76584edce76d71088732b52d2c5d7a45 ;;
  *) echo "Unknown model $1" >&2; exit 2 ;;
esac
mkdir -p "$HOME/models"
curl -fL --retry 5 -sS -o "$HOME/models/model.gguf" "$url"
echo "$sha  $HOME/models/model.gguf" | sha256sum -c
