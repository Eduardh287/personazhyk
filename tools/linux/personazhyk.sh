#!/bin/sh
# Starts the pet from the unpacked archive. Arguments go to the app; without any, the settings
# window opens too.
here=$(CDPATH= cd -- "$(dirname -- "$(readlink -f -- "$0")")" && pwd)
config=${XDG_CONFIG_HOME:-$HOME/.config}/personazhyk
log=$config/start.log
proc=${PERSONAZHYK_PROC:-/proc/sys} # changed by the tests only

mkdir -p "$config"

# Shows a message in the terminal, the log and, if the system can, in a window.
tell() {
  printf '%s\n' "$1" >&2
  printf '%s\n' "$1" >>"$log"
  [ -n "$PERSONAZHYK_NO_DIALOG" ] && return
  if command -v zenity >/dev/null 2>&1; then zenity --error --no-markup --width=480 --text="$1" 2>/dev/null
  elif command -v kdialog >/dev/null 2>&1; then kdialog --error "$1" 2>/dev/null
  elif command -v xmessage >/dev/null 2>&1; then xmessage "$1" 2>/dev/null
  elif command -v notify-send >/dev/null 2>&1; then notify-send 'Персонажик' "$1" 2>/dev/null
  fi
}

# The second half of a start, in a session of its own: waits for the pet and reports if it fails.
if [ -n "$PERSONAZHYK_SUPERVISE" ]; then
  unset PERSONAZHYK_SUPERVISE
  "$here/electron" "$@" >>"$log" 2>&1
  code=$?
  if [ "$code" -ne 0 ]; then
    tell "Персонажик завершився з помилкою (код $code). Останні рядки журналу $log:
$(tail -n 5 "$log")"
  fi
  exit "$code"
fi

machine=${PERSONAZHYK_MACHINE:-$(uname -m)}
if [ "$machine" != x86_64 ]; then
  tell "Персонажик: ця збірка лише для 64-бітних x86 (x86_64), а тут $machine."
  exit 1
fi

# Electron isolates its pages with a sandbox. It needs either unprivileged user namespaces or a
# chrome-sandbox helper owned by root. The sandbox is never switched off here.
read_proc() { cat "$proc/$1" 2>/dev/null; }
helper_ready() { [ "$(stat -c '%u %a' "$here/chrome-sandbox" 2>/dev/null)" = '0 4755' ]; }
namespaces_blocked() {
  [ "$(read_proc kernel/apparmor_restrict_unprivileged_userns)" = 1 ] ||
    [ "$(read_proc kernel/unprivileged_userns_clone)" = 0 ] ||
    [ "$(read_proc user/max_user_namespaces)" = 0 ]
}
if [ "${PERSONAZHYK_UID:-$(id -u)}" = 0 ]; then # the variable is for the tests only
  tell 'Персонажик: не запускайте від root (sudo). Запустіть від свого користувача.'
  exit 1
fi
if ! helper_ready && namespaces_blocked; then
  # The folder's name may hold an apostrophe: the commands must still be right when copied.
  sandbox=$(printf '%s' "$here/chrome-sandbox" | sed "s/'/'\\\\''/g")
  tell "Персонажик не може запуститися: ця система (наприклад, Ubuntu 24.04 і новіші) забороняє програмам із власної теки створювати ізоляцію (user namespaces), а без неї Electron не працює.

Щоб дозволити її лише для Персонажика, виконайте в терміналі (потрібен пароль адміністратора):

sudo chown root:root '$sandbox'
sudo chmod 4755 '$sandbox'

Ці команди можна скопіювати з файлу $log
Потім запустіть ще раз. Після перенесення теки чи нового архіву команди треба повторити."
  exit 1
fi

export PERSONAZHYK_LAUNCHER="$here/personazhyk.sh"
[ $# -eq 0 ] && set -- --launcher
# Under Wayland the pet must run through XWayland, and only the command line can say so.
[ -n "$DISPLAY" ] && set -- --ozone-platform=x11 "$@"

# Keep the log small.
[ -f "$log" ] && [ "$(wc -c <"$log")" -gt 200000 ] && : >"$log"

# Started with the system there is no terminal to close, and some desktops (systemd units) stop
# what is left once this script exits: stay in the foreground then.
case " $* " in
  *' --autostart '*) PERSONAZHYK_SUPERVISE=1 exec sh "$here/personazhyk.sh" "$@" ;;
esac

# Detach, so that closing the terminal does not take the pet with it. A start that fails within a
# few seconds is still reported here.
detach=nohup
command -v setsid >/dev/null 2>&1 && detach=setsid
PERSONAZHYK_SUPERVISE=1 "$detach" sh "$here/personazhyk.sh" "$@" </dev/null >/dev/null 2>&1 &
pid=$!
left=${PERSONAZHYK_GRACE:-5}
while [ "$left" -gt 0 ] && kill -0 "$pid" 2>/dev/null; do
  sleep 1
  left=$((left - 1))
done
kill -0 "$pid" 2>/dev/null && exit 0
wait "$pid"
code=$?
if [ "$code" -ne 0 ]; then
  printf 'Персонажик не запустився (код %s). Журнал: %s\n' "$code" "$log" >&2
  tail -n 5 "$log" >&2
fi
exit "$code"
