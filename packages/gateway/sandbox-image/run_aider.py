"""Answers one message with Aider, through its Python package.

The message comes on stdin and the model in $MODEL. Each line of the output is a JSON object:
{"text"}, {"usage"} or {"error"}. Aider gets no file and no folder to work on.
"""

import contextlib
import json
import os
import sys
from pathlib import Path

out = os.fdopen(os.dup(1), "w", encoding="utf8")


def say(**piece):
    out.write(json.dumps(piece) + "\n")
    out.flush()


def saved(name):
    return (Path.home() / ".aiuth" / name).read_text().strip()


def aider(message):
    os.environ.update(OPENROUTER_API_KEY=saved("key"), OPENROUTER_API_BASE=saved("base"))
    from aider.coders import Coder
    from aider.io import InputOutput
    from aider.models import Model

    errors = []

    class Quiet(InputOutput):
        def tool_error(self, message="", strip=True):
            errors.append(str(message))

    model = Model(f"openrouter/{os.environ['MODEL']}")
    coder = Coder.create(
        main_model=model,
        edit_format="ask",
        io=Quiet(yes=False, pretty=False, fancy_input=False),
        fnames=[],
        use_git=False,
        map_tokens=0,
        stream=True,
        detect_urls=False,
        suggest_shell_commands=False,
        auto_lint=False,
    )
    # Unlike `run`, this never reads the message as one of Aider's commands, such as /run.
    for text in coder.run_stream(message):
        if text:
            say(text=text)
    if errors:
        say(error=" ".join(errors))
    say(usage={"input": coder.total_tokens_sent, "output": coder.total_tokens_received})


message = sys.stdin.read()
Path("/tmp/empty").mkdir(exist_ok=True)
os.chdir("/tmp/empty")
try:
    # What Aider prints about itself isn't part of the answer.
    with contextlib.redirect_stdout(sys.stderr):
        aider(message)
except Exception as error:
    say(error=str(error))
    sys.exit(1)
