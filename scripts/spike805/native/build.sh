#!/bin/bash
# Build the conway#805 spike scanner. Needs emsdk on PATH (source emsdk_env.sh).
# Output (step_scan.mjs + step_scan.wasm) is not committed.
set -e
cd "$(dirname "$0")"
em++ -O3 -std=c++17 step_scan.cpp -o step_scan.mjs \
  -sMODULARIZE -sEXPORT_ES6 -sENVIRONMENT=node \
  -sALLOW_MEMORY_GROWTH -sMAXIMUM_MEMORY=4GB -sINITIAL_MEMORY=64MB \
  -sEXPORTED_FUNCTIONS=_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPU32,HEAPF64,HEAPU16
