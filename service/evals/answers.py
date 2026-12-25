"""Reads real answers the way a newcomer would, and lists what doesn't make sense.

    cd service && .venv/bin/python evals/answers.py [owner/repo ...]

Both services must be running, and the repos opened once. Costs one or two AI
calls per question. It can't tell a good answer from a great one, but it catches
flows that explain nothing, text that isn't meant for readers, and suggestions
nobody would ask. Print everything with --show.
"""
import argparse
import json
import re
import time
import urllib.request

API = "http://localhost:8000/api/repo/ask"
CHATS = [  # each list is one conversation
    ["What does this app do, and who is it for?", "What happens behind the scenes when someone uses it?"],
    ["Explain the architecture like I'm new to the team"],
    ["How does data travel through the system, from start to finish?", "Where could that go wrong?"],
    ["What is the most complicated part, and why?"],
    ["What should a new developer on this project read first?"],
    ["Which outside services does it depend on?", "What if one of them is down?"],
    ["How is it kept secure?"],
    ["What would break first with 1,000 users?"],
]
FILE = re.compile(r"\.(js|jsx|ts|tsx|py|go|rb|java|json|md)\b|/|\(\)|_")
RAW = re.compile(r'"steps"|<<<|```mermaid|\bSOURCE \d|\bsources? \d+\b', re.I)
UNKNOWN = re.compile(r"`[^`]+`|\b[\w.]+\(\)|\b[a-z]+[A-Z]\w*|\b\w+_\w+")


def ask(repo, question, history):
    body = json.dumps({"repoName": repo.replace("/", "_"), "question": question, "history": history}).encode()
    request = urllib.request.Request(API, body, {"Content-Type": "application/json"})
    seen = {"text": "", "flow": {"nodes": [], "edges": []}, "next": [], "first": None, "error": None}
    began = time.time()
    with urllib.request.urlopen(request, timeout=200) as reply:
        for line in reply:
            event = json.loads(line)
            if event["type"] == "text":
                seen["first"] = seen["first"] or time.time() - began
                seen["text"] += event["text"]
            elif event["type"] == "restart":
                seen["text"] = ""
            elif event["type"] == "error":
                seen["error"] = event["message"]
            elif event["type"] == "done":
                seen |= {"flow": event["flow"], "next": event["next"]}
    return seen


def islands(flow):
    group = {n["id"]: n["id"] for n in flow["nodes"]}

    def top(x):
        while group[x] != x:
            x = group[x]
        return x

    for e in flow["edges"]:
        group[top(e["source"])] = top(e["target"])
    return len({top(n) for n in group})


def problems(seen, asked):
    if seen["error"]:
        return [f"error: {seen['error']}"]
    text, flow = seen["text"], seen["flow"]
    found = []
    prose = re.sub(r"```[\s\S]*?```", "", text)
    if RAW.search(text):
        found.append(f"text not meant for readers: {RAW.search(text).group()!r}")
    if not re.search(r"\[\d+(:\d+)?", text):
        found.append("no citation")
    if len(prose.split()) > 420:
        found.append(f"long: {len(prose.split())} words")
    if len(re.findall(r"`[^`]+`", prose)) > len(prose.split()) / 9:
        found.append("reads like a list of names")
    if seen["first"] and seen["first"] > 8:
        found.append(f"slow: first words after {seen['first']:.0f}s")

    if flow.get("from") != "answer":
        found.append("flow drawn from the code, not by the AI")
    else:
        titles = [n["label"] for n in flow["nodes"]]
        if len(titles) < 4:
            found.append(f"thin flow: {len(titles)} steps")
        for t in titles:
            if FILE.search(t) or len(t.split()) < 2:
                found.append(f"step is a name, not an action: {t!r}")
        if sum(1 for n in flow["nodes"] if n.get("detail")) < len(titles):
            found.append("a step without an explanation")
        if any(re.search(r"\[\d+:\d+", f"{n['label']} {n.get('detail', '')}") for n in flow["nodes"]):
            found.append("raw citation marks inside the flow")
        if islands(flow) > 1:
            found.append(f"flow in {islands(flow)} separate pieces")
        docs = [n["label"] for n in flow["nodes"] if re.search(r"\.(md|mdx|rst)$", n.get("file") or "")]
        if docs:
            found.append(f"steps that open docs, not code: {docs}")

    kinds = [q["about"] for q in seen["next"]]
    if len(kinds) < 3:
        found.append(f"only {len(kinds)} suggestions")
    if "system" not in kinds:
        found.append("no suggestion about the whole system")
    for q in seen["next"]:
        if q["question"].lower() in asked:
            found.append(f"suggests what was already asked: {q['question']!r}")
        for name in UNKNOWN.findall(q["question"]):
            if name.strip("`()").lower() not in text.lower():
                found.append(f"suggestion uses an unknown name: {q['question']!r}")
    return found


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("repos", nargs="*", default=["expressjs/express"])
    parser.add_argument("--show", action="store_true")
    args = parser.parse_args()
    total = clean = 0
    for repo in args.repos:
        print(f"\n{repo}")
        for chat in CHATS:
            history = []
            for question in chat:
                seen = ask(repo, question, history)
                found = problems(seen, {h["question"].lower() for h in history} | {question.lower()})
                total += 1
                clean += not found
                print(f"  {'ok ' if not found else '!! '}{'   ' if history else ''}{question}")
                for f in found:
                    print(f"         - {f}")
                if args.show:
                    print("\n" + seen["text"] + "\n")
                    for n in seen["flow"]["nodes"]:
                        print(f"         [{n['type']}] {n['label']}: {n.get('detail', '')} <{(n.get('file') or '').split('/')[-1]}>")
                    for q in seen["next"]:
                        print(f"         ? {q['about']}: {q['question']}")
                history.append({"question": question, "answer": seen["text"][:1500]})
                time.sleep(4.2)  # the free tier allows 15 AI calls a minute
    print(f"\n{clean} of {total} answers with nothing to fix")


if __name__ == "__main__":
    main()
