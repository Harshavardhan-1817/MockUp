"""Call a Groq chat model and get JSON back, robustly.

Tries Groq's JSON mode first (response_format=json_object, supported on all
Groq models), then falls back to a plain call and extracts the JSON object.
Raw output is logged when parsing fails so problems show up in Render logs.
"""

import json
import re


def parse_json(text: str):
    text = (text or "").strip().replace("```json", "").replace("```", "").strip()
    match = re.search(r"\{.*\}", text, re.DOTALL)
    if match:
        text = match.group()
    return json.loads(text)


def invoke_json(llm, prompt: str, attempts: int = 3, label: str = "LLM"):
    last = None
    json_llm = llm.bind(response_format={"type": "json_object"})
    for i in range(attempts):
        model = json_llm if i < attempts - 1 else llm  # last try without JSON mode
        raw = ""
        try:
            raw = model.invoke(prompt).content
            return parse_json(raw)
        except Exception as e:
            last = e
            print(f"{label} attempt {i + 1} failed: {type(e).__name__}: {e}")
            if raw:
                print(f"{label} raw output (first 500 chars): {raw[:500]!r}")
    raise last
