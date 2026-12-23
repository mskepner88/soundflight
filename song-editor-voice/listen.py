"""Keeps the installed Whisper model loaded and turns speech into text.

Reads a 4 byte big-endian length followed by 16 kHz mono 16-bit samples from
stdin, writes one line of JSON to stdout. Audio stays in memory.
"""
import json
import os
import struct
import sys

out = os.fdopen(os.dup(1), "w", buffering=1)
os.dup2(2, 1)  # Library messages must not mix with replies.


def reply(**fields):
    out.write(json.dumps(fields) + "\n")


model_path = os.path.expanduser("~/.cache/whisper/base.en.pt")
try:
    if not os.path.isfile(model_path):
        raise FileNotFoundError("base.en.pt is not in ~/.cache/whisper")
    import numpy as np
    import whisper

    # An explicit path never triggers a download.
    model = whisper.load_model(model_path)
    reply(ready=True)
except Exception as error:
    reply(error=str(error)[:200])
    sys.exit(1)

while True:
    head = sys.stdin.buffer.read(4)
    if len(head) < 4:
        break
    data = sys.stdin.buffer.read(struct.unpack(">I", head)[0])
    try:
        audio = np.frombuffer(data, dtype="<i2").astype(np.float32) / 32768
        result = model.transcribe(
            audio, language="en", fp16=False, condition_on_previous_text=False
        )
        # Whisper invents short phrases for silence. Drop segments it doubts.
        kept = [
            s["text"].strip()
            for s in result["segments"]
            if not (s["no_speech_prob"] > 0.6 and s["avg_logprob"] < -0.7)
        ]
        reply(text=" ".join(kept).strip())
    except Exception as error:
        reply(error=str(error)[:200])
