#!/bin/sh
# Puts Персонажик into ~/Applications, lets macOS run it and starts it. Run it from the unpacked
# archive: sh ~/Downloads/personazhyk/install.command
# Nothing here needs sudo, and Gatekeeper stays on: only this app's quarantine mark is removed.
MINIMUM=13 # tools/pack-mac.js writes what this Electron needs

# Only the system's own tools: an "xattr" from pip or conda has no -r and would seem to succeed.
PATH=${PERSONAZHYK_PATH:-/usr/bin:/bin:/usr/sbin:/sbin} # the variable is for the tests only
export PATH

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
target=$HOME/Applications/Personazhyk.app

stop() {
  printf '\n%s\n' "$1" >&2
  exit 1
}

[ "$(uname -s)" = Darwin ] || stop 'Персонажик: цей файл лише для macOS.'
[ "$(id -u)" != 0 ] || stop 'Персонажик: не запускайте через sudo.'
version=$(sw_vers -productVersion 2>/dev/null)
major=${version%%.*}
case $major in
  '' | *[!0-9]*) ;;
  *) [ "$major" -ge "$MINIMUM" ] || stop "Персонажик: потрібна macOS $MINIMUM або новіша, а тут $version." ;;
esac

# hw.optional.arm64 is 1 on Apple Silicon even when this shell runs under Rosetta.
if [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then arch=arm64; else arch=x64; fi
source=$here/$arch/Personazhyk.app
[ -d "$source" ] || stop "Персонажик: в цьому архіві немає збірки для вашого процесора ($arch)."

if pgrep -f "$target/Contents/MacOS/Electron" >/dev/null 2>&1; then
  stop 'Персонажик зараз працює. Вийдіть (значок угорі в рядку меню, «Вийти») і запустіть цю команду ще раз.'
fi

printf 'Встановлюю Персонажика (%s) у %s ...\n' "$arch" "$target"
mkdir -p "$HOME/Applications" || stop 'Не вдалося створити теку Applications.'
rm -rf "$target.new"
# ditto keeps the links and the permissions inside the app.
ditto "$source" "$target.new" || stop 'Не вдалося скопіювати програму.'
rm -rf "$target" || stop 'Не вдалося прибрати стару версію.'
mv "$target.new" "$target" || stop 'Не вдалося покласти програму на місце.'

# Without the mark of a download Gatekeeper does not check the app.
xattr -dr com.apple.quarantine "$target" 2>/dev/null
marks=$(xattr -r "$target" 2>/dev/null) || stop 'Не вдалося перевірити позначку карантину. Надішліть текст із цього вікна.'
if printf '%s\n' "$marks" | grep -q com.apple.quarantine; then
  stop 'Не вдалося зняти позначку карантину. Надішліть текст із цього вікна.'
fi

# A signature of this Mac's own ("ad-hoc"). The app also runs without it, so a failure only warns.
if ! codesign --force --deep --sign - "$target" >/dev/null 2>&1; then
  printf '%s\n' 'Увага: підписати програму не вдалося. Це не заважає запуску.'
fi

open "$target" --args --launcher || stop 'Не вдалося запустити програму. Надішліть текст із цього вікна.'
# "open" succeeds even if the app quits at once: look whether it is still there.
sleep 3
pgrep -f "$target/Contents/MacOS/Electron" >/dev/null 2>&1 ||
  stop 'Програму встановлено, але вона не працює: схоже, одразу закрилась. Надішліть текст із цього вікна і файл ~/Library/Application Support/personazhyk/error.log (якщо він є).'
printf '\n%s\n' 'Готово: програму запущено. Мають з’явитися жучок і значок угорі в рядку меню (якщо їх немає, напишіть про це у звіті). Це вікно можна закрити.'
