#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
app='build/Air Prix Motion.app'
binary="$app/Contents/MacOS/AirPrixMotion"
# Sin cambios en el código no hace falta recompilar: npm start arranca más rápido y la app
# conserva su identidad (el hash del binario), que es a la que macOS le dio el permiso de movimiento.
if [[ -x "$binary" && "$binary" -nt MotionBridge.swift && "$binary" -nt Info.plist && "$binary" -nt build.sh ]]; then
  exit 0
fi
mkdir -p "$app/Contents/MacOS"
cp Info.plist "$app/Contents/Info.plist"
xcrun swiftc -swift-version 5 -O -target "$(uname -m)-apple-macos14.0" -framework Cocoa -framework CoreMotion MotionBridge.swift -o "$binary"
codesign --force --sign - --identifier local.airprix.motion "$app"
