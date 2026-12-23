"""Write settings.example.json for this computer. It does not activate anything."""
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
# Python exits with code 2 for a missing script, and code 2 makes Claude block the action.
# This small starter swallows that, so a moved or deleted probe cannot block anything.
STARTER = ("import runpy,sys\n"
           "try: runpy.run_path(sys.argv[1], run_name='__main__')\n"
           "except Exception: pass")
EVENTS = {"SessionStart": 15, "SessionEnd": 15, "UserPromptSubmit": 15, "PostToolUse": 15,
          "Notification": 15, "SubagentStart": 15, "SubagentStop": 15, "Stop": 15,
          "PreToolUse": 90, "PermissionRequest": 90}


def settings():
    def handler(timeout):
        return {"type": "command", "command": sys.executable,
                "args": ["-P", "-c", STARTER, str(HERE / "hook.py")], "timeout": timeout}
    return {"hooks": {event: [{"hooks": [handler(t)]}] for event, t in EVENTS.items()}}


if __name__ == "__main__":
    target = HERE / "settings.example.json"
    target.write_text(json.dumps(settings(), ensure_ascii=False, indent=2), encoding="utf-8")
    print(target)
