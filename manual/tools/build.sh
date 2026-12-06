#!/bin/bash
# 説明書（manual.pdf）を作り直す。
#   manual/tools/build.sh shots   … アプリの画面写真を撮り直す（manual/img/shot-*.png。測定室の 2 枚もふくむ）
#   manual/tools/build.sh room    … 測定室のページの写真だけを撮り直す（manual/img/shot-share-*.png。「重ねて表示」と、公開中の「JSON」ボタン）
#   manual/tools/build.sh pdf     … manual/index.html から manual.pdf を作る
#   manual/tools/build.sh         … 両方
# アプリの画面を変えたら shots → 写真を見て manual/index.html の説明や印の位置を直す → pdf の順に。
# 場面をえらんで撮り直すときは ONLY="graph hover" manual/tools/build.sh shots（測定室のページの 3 枚は、いつも撮り直す）。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
WORK="${TMPDIR:-/tmp}/multi-logger-manual"
SCENES="start home pick setup recording graph keep hover memo memophoto photohover phototable select table compare overlay addsensor list ask water roomsetup remote"
# 「共有しよう」の写真は測定室のページ（room.html）を撮る。場所がちがうときは ROOM_HTML で指定する
ROOM_HTML="${ROOM_HTML:-$ROOT/room.html}"
ROOM_SCENES="before after json"

PROFILE="$WORK/profile"
chrome() {
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --no-first-run \
    --user-data-dir="$PROFILE" "$@" 2>/dev/null
}
# 写真は 1920×1200（1.5 倍）。2 倍だと PDF が 8MB をこえる
shoot() {
  chrome --window-size=1280,800 --force-device-scale-factor=1.5 "$@"
}

shots() {
  mkdir -p "$WORK" "$ROOT/manual/img"
  # index.html の複製を作り、akadako.js をにせもののボードとカメラ（mock.js）に差し替えて、台本を足す
  sed -e 's#<script src="https://699.jp/src/js/akadako.js"></script>#<script src="mock.js"></script>#' \
      -e 's#</body>#<script src="scenes.js"></script></body>#' \
      "$ROOT/index.html" > "$WORK/app.html"
  grep -q 'src="mock.js"' "$WORK/app.html" || { echo "akadako.js の読み込みを差し替えられませんでした" >&2; exit 1; }
  cp "$ROOT/manual/tools/mock.js" "$ROOT/manual/tools/scenes.js" "$ROOT/v2db.js" "$ROOT/qrcode.js" "$WORK/"
  rm -rf "$WORK/fonts"; cp -R "$ROOT/fonts" "$WORK/fonts"
  # 1 つだけ撮り直すときは ONLY="graph hover" のように指定する
  if [ -n "${ONLY:-}" ]; then SCENES="$ONLY"; fi
  # 場面ごとに Chrome を立てて、台本が終わるのを待って撮る（shots.mjs。時計は早回ししない。いくつかを同時に動かして、全部で 5 分ほど）。
  # 場面ごとに新しいプロフィールを使うので、記録はまざらない
  if [ "${SKIP_APP:-}" != "1" ]; then
    node --experimental-websocket "$ROOT/manual/tools/shots.mjs" "$WORK" "$ROOT/manual/img" $SCENES
  fi
  room_shots
}

# 測定室のページを、にせものの測定室（room-mock.js）で開いて「重ねて表示」を撮る
room_shots() {
  if [ ! -f "$ROOM_HTML" ]; then
    echo "測定室のページが見つからないので、shot-share-*.png は撮り直しません: $ROOM_HTML" >&2
    return
  fi
  sed -e 's#</head>#<script src="room-mock.js"></script></head>#' "$ROOM_HTML" > "$WORK/room.html"
  grep -q 'src="room-mock.js"' "$WORK/room.html" || { echo "room-mock.js を差し込めませんでした" >&2; exit 1; }
  cp "$ROOT/manual/tools/room-mock.js" "$ROOT/v2db.js" "$WORK/"
  for scene in $ROOM_SCENES; do
    shoot --virtual-time-budget=8000 \
      --screenshot="$ROOT/manual/img/shot-share-$scene.png" "file://$WORK/room.html?room=demo#scene=$scene"
    echo "撮影: shot-share-$scene.png"
  done
}

pdf() {
  mkdir -p "$WORK"
  chrome --no-pdf-header-footer --virtual-time-budget=5000 \
    --print-to-pdf="$ROOT/manual.pdf" "file://$ROOT/manual/index.html"
  echo "作成: manual.pdf"
}

case "${1:-all}" in
  shots) shots ;;
  room) mkdir -p "$WORK"; room_shots ;;
  pdf) pdf ;;
  all) shots; pdf ;;
  *) echo "使い方: $0 [shots|room|pdf]" >&2; exit 1 ;;
esac
