"""Stage 0 probe: log Claude Code hook events; optionally answer from a separate window.

Log only (default). Answering is on only while the file `answer.on` exists next to this script.
Whatever goes wrong, the script prints nothing and exits 0, so Claude shows its usual dialog.
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
LOG = HERE / "events.log"
FLAG = HERE / "answer.on"
WAIT_SECONDS = 60


def log(record):
    record["time"] = time.strftime("%H:%M:%S")
    with LOG.open("a", encoding="utf-8") as f:
        f.write(json.dumps(record, ensure_ascii=False) + "\n")


def safe_fields(data):
    """Names and ids only: no prompts, commands or file contents go into the log."""
    keep = ("hook_event_name", "session_id", "tool_name", "tool_use_id", "agent_id",
            "agent_type", "notification_type", "permission_mode", "source", "reason")
    record = {k: data[k] for k in keep if k in data}
    record["payload_keys"] = sorted(data)
    tool_input = data.get("tool_input")
    if isinstance(tool_input, dict) and "run_in_background" in tool_input:
        record["run_in_background"] = tool_input["run_in_background"]
    response = data.get("tool_response")
    # Only the subagent tool: other tools (MCP) may put free text into "status".
    if data.get("tool_name") == "Agent" and isinstance(response, dict) and "status" in response:
        record["status"] = response["status"]
    return record


def choose(title, text, buttons, seconds):
    """Show a window; return the clicked button's value, or None on close/timeout."""
    import tkinter as tk

    result = {"value": None}
    root = tk.Tk()
    root.title(title)
    root.attributes("-topmost", True)

    frame = tk.Frame(root)
    frame.pack(padx=10, pady=10)
    box = tk.Text(frame, width=80, height=14, wrap="word")
    box.insert("1.0", text)
    bar = tk.Scrollbar(frame, command=box.yview)
    box.pack(side="left")
    bar.pack(side="right", fill="y")
    hint = tk.Label(root, fg="red")
    hint.pack()

    def pick(value):
        result["value"] = value
        root.destroy()

    widgets = []
    for label, value in buttons:
        b = tk.Button(root, text=label, state="disabled", command=lambda v=value: pick(v))
        b.pack(fill="x", padx=10, pady=2)
        widgets.append((b, value))

    ready = {"time": False, "read": False}

    def refresh():
        for b, value in widgets:
            # "Allow" also needs the text scrolled to its end: nothing unseen gets approved.
            ok = ready["time"] and (ready["read"] or value != "allow")
            b.config(state="normal" if ok else "disabled")

    def on_scroll(first, last):
        bar.set(first, last)
        # `last` can briefly read 1.0 before long lines are wrapped, so ask whether
        # the final character is really on screen.
        if box.winfo_ismapped() and box.dlineinfo("end-1c") is not None:
            ready["read"] = True
        hint.config(text="" if ready["read"] else "Прокрутіть текст до кінця, щоб дозволити")
        refresh()

    def wake():
        ready["time"] = True
        on_scroll(*box.yview())

    box.config(state="disabled", yscrollcommand=on_scroll)
    # Buttons wake up after a second, so a click already in flight cannot approve anything.
    root.after(1000, wake)
    root.after(int(seconds * 1000), root.destroy)
    root.mainloop()
    return result["value"]


def answer_question(data):
    tool_input = data["tool_input"]
    questions = tool_input["questions"]
    if any(q.get("multiSelect") for q in questions):
        return None
    deadline = time.monotonic() + WAIT_SECONDS
    answers = {}
    for q in questions:
        left = deadline - time.monotonic()
        if left <= 0:
            return None
        described = "\n".join(f"- {o['label']}: {o.get('description', '')}" for o in q["options"])
        buttons = [(o["label"], o["label"]) for o in q["options"]]
        picked = choose("Claude питає (проба)", f"{q['question']}\n\n{described}", buttons, left)
        if picked is None:
            return None
        answers[q["question"]] = picked
    return {"hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": "allow",
        "updatedInput": {**tool_input, "answers": answers},
    }}


def answer_permission(data):
    text = (f"Інструмент: {data.get('tool_name')}\n"
            f"Тека: {data.get('cwd')}\n\n"
            + json.dumps(data.get("tool_input"), ensure_ascii=False, indent=2))
    buttons = [("Вирішу в Claude", None), ("Заборонити", "deny"), ("Дозволити один раз", "allow")]
    picked = choose("Claude просить дозвіл (проба)", text, buttons, WAIT_SECONDS)
    if picked is None:
        return None
    return {"hookSpecificOutput": {
        "hookEventName": "PermissionRequest",
        "decision": {"behavior": picked},
    }}


def main():
    data = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    record = safe_fields(data)
    log(record)
    if not FLAG.exists():
        return
    event, tool = data.get("hook_event_name"), data.get("tool_name")
    output = None
    if event == "PreToolUse" and tool == "AskUserQuestion":
        output = answer_question(data)
    elif event == "PermissionRequest" and tool not in ("AskUserQuestion", "ExitPlanMode"):
        output = answer_permission(data)
    else:
        return
    log({"hook_event_name": event, "tool_name": tool, "window_returned_decision": output is not None})
    if output is not None:
        sys.stdout.write(json.dumps(output))  # ASCII escapes: safe in any console encoding


if __name__ == "__main__":
    try:
        main()
    except Exception as error:  # a broken probe must never block or approve anything
        try:
            log({"error": type(error).__name__})
        except OSError:
            pass
    sys.exit(0)
