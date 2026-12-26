<div align="center">

# RepoExplorer

### Ask a repo how it works.

Paste a public GitHub link and ask questions in plain English. Every statement in the answer points to the exact lines that prove it.

[**Try it**](https://www.sahildhawane.in/repo-explorer) · [How it works](#how-it-works) · [Retrieval benchmark](#retrieval-benchmark) · [Run it yourself](#run-it-yourself)

</div>

<img src="docs/screenshots/landing.png" alt="The landing page: a link field on mint green, beside a printout of Express code with the cited lines marked in orange" width="100%">

## What it does

- **Answers with proof.** Answers appear as they're written. Numbered marks open the exact lines in the code beside them.
- **Remembers the conversation.** "And what if the port is taken?" works as a follow-up.
- **Shows what a change will touch.** Pick any function to see what uses it, what it uses, and which tests cover it. These links come from reading the code, not from the AI.
- **Draws the flow.** Every answer comes with a flow drawn by the AI, the way an engineer sketches a system on a whiteboard: what sets it off, what happens in plain words, where it forks, and what comes out. Each step opens its code. A dashed line means no direct call was found in the code. If the AI gives no usable flow after a second try, one is built from the call graph instead.
- **Introduces the repo.** Opening one shows what it's for, how it runs, and questions worth asking about it.
- **Suggests what to ask next.** Always a mix: deeper into the answer, another part, the whole system, and what to know before changing it.
- **Follows a request from the site to the server.** `authApi.login` → `POST /api/auth/login` → the controller that handles it, across Express, Next.js, FastAPI and Flask.
- **Explains history.** Each function's real commits, followed with Git's own line tracking, with a short summary.
- **Opens in seconds.** Express takes about 7 seconds on a laptop. You can ask at once, and search keeps improving in the background.
- **Links you can share.** `/r/expressjs/express?q=How does routing work?` opens the repo and asks the question.

It reads JavaScript, TypeScript, Vue, Svelte, Python, Go, Java, Kotlin, Ruby, Rust, PHP, C#, Swift, C and C++.

<img src="docs/screenshots/answer.png" alt="An answer about res.json with numbered marks, beside the cited line in lib/response.js" width="100%">
<img src="docs/screenshots/flow.png" alt="The flow for the same answer: each step says what happens in plain words and which lines do it" width="100%">
<img src="docs/screenshots/uses.png" alt="The Uses view for res.send in Express: used by 3 functions, uses 5, and covered in 32 places in the tests" width="100%">
<img src="docs/screenshots/history.png" alt="The history of res.send: a short summary, then each commit with its pull request and changed lines" width="100%">

## How it works

```mermaid
flowchart LR
    U([You]) --> FE["Site<br/>React + Vite"]
    FE <-->|questions, streamed answers| BE["Backend<br/>Node + Express"]
    BE -->|copies, reads| Repo[("GitHub repo")]
    BE <-->|pieces of code, questions| AI["AI service<br/>Python + FastAPI"]
    AI <--> DB[("ChromaDB")]
    AI <--> G["Gemini"]
```

**Reading a repo** (`backend/analysis`)

1. The repo is copied with its latest 200 commits.
2. Babel reads JavaScript and TypeScript, and tree-sitter reads the rest. Functions get the name a person would use: `res.send`, `Cart.total`, `app.get('/users')`.
3. Tests and examples are kept apart. In Express they make up 3,002 of 3,111 functions, and they used to crowd the real code out of the answers.
4. Imports, exports and scopes are followed to build the call graph. Requests such as `fetch('/api/login')` are matched to the route that answers them.
5. READMEs, settings and top-level code are included, along with a short factual overview of the repo.

**Answering a question** (`service`)

1. Several rankings are merged with reciprocal rank fusion: keywords tuned for code, meaning (vectors), and names mentioned in the question. While a new repo's vectors are still being made, the AI also suggests words the code is likely to use.
2. The ten best pieces are joined by the ones they call and are called by, so a flow has its beginning and end. Questions about the whole repo get a tour instead: its docs, its entry points, and the piece that directs each part.
3. Gemini reads them with real line numbers. It answers only from these, cites lines as it writes, then draws the flow and suggests questions.
4. Citations are checked against the pieces it was given, and links in the flow against the call graph.

The index is built in two stages: everything is searchable by keyword within seconds, and vectors follow. Vectors are matched by content, so an update only costs quota for code that changed. If the host restarts and loses its disk, the next question rebuilds what's missing.

## Retrieval benchmark

Does search put the right code in front of the AI? 64 questions in plain words, none naming the function that answers them, over four repos at fixed commits. "Held-out" repos were never used while tuning.

| | Repos | Right code in top 5 | in top 10 | MRR |
|---|---|---|---|---|
| **Complete index** | Requests (held-out) | **16 / 16** | 16 / 16 | 0.67 |
| **Complete index** | Express, RepoExplorer (tuned on) | **34 / 34** | 34 / 34 | 0.82 |
| **New repo, first minutes** (keywords and AI-suggested words) | Requests, Axios (held-out) | **23 / 30** | 27 / 30 | 0.54 |
| Keywords only, for comparison | Requests, Axios (held-out) | 10 / 30 | 12 / 30 | 0.16 |

Axios has not been scored with a complete index yet. The sets are small, so read these as a guide rather than a guarantee. Run it yourself:

```bash
cd service
.venv/bin/python evals/run.py             # keywords only, free
.venv/bin/python evals/run.py --terms     # as in a new repo's first minutes
.venv/bin/python evals/run.py --vectors   # complete index, uses Gemini quota once
```

### Does an answer make sense?

Finding the right code isn't enough. `evals/answers.py` asks 11 questions a newcomer would ask, in short conversations, and lists what wouldn't make sense to them: flows that explain nothing, steps that are only names, suggestions nobody would ask, text not meant for readers.

```bash
.venv/bin/python evals/answers.py expressjs/express --show   # with both services running
```

## Run it yourself

You need Node 22 or newer, Python 3.11 or newer, Git, and a free [Gemini API key](https://aistudio.google.com/apikey).

```bash
git clone https://github.com/Sahil0282/repo-explorer.git
cd repo-explorer
npm install && npm install --prefix backend && npm install --prefix frontend
python3 -m venv service/.venv && service/.venv/bin/pip install -r service/requirements.txt
cp service/.env.example service/.env   # then put your key in it
```

Then, in two terminals:

```bash
cd service && .venv/bin/python -m uvicorn main:app --port 8001
```

```bash
npm run dev
```

Open http://localhost:5173.

### Tests

```bash
npm test --prefix backend
npm test --prefix frontend
cd service && .venv/bin/pip install -r requirements-dev.txt && .venv/bin/python -m pytest tests
```

## Deploying

| Service | Setting | Why |
|---|---|---|
| Site | `VITE_API_URL` | The backend's address. Read when the site is built. |
| Backend | `CORS_ORIGIN` | The site's addresses, separated by commas, without a slash at the end. |
| Backend | `AI_SERVICE_URL` | The AI service's address. |
| Backend and AI service | `AI_SERVICE_TOKEN` | The same long random value on both. **Without it, anyone who finds the AI service can use your Gemini quota.** |
| AI service | `GEMINI_API_KEY` | Your key. |

The site has two addresses and works the same at both: [sahildhawane.in/repo-explorer](https://www.sahildhawane.in/repo-explorer), where the portfolio passes requests on to it, and [repo-explorer-one.vercel.app](https://repo-explorer-one.vercel.app). The path is set once, in `frontend/src/lib/base.js`; the build goes into a folder of that name, and routes start after whichever address the page was opened at. Both must be in `CORS_ORIGIN`.

Optional: `GITHUB_TOKEN` on the backend for a higher GitHub limit, and `GEMINI_MODEL`, `GEMINI_BACKUP_MODEL` and `EMBED_BUDGET` on the AI service.

The repos listed on the home page open with full search from `service/prebuilt_vectors.npz`. Run `python prebuild.py` in `service` now and then to keep them current.

## Security

- Every path goes through one module (`backend/utils/repoPaths.js`). Crafted repo names, `../`, symlinks and `.git` are refused, and tests cover each.
- Repos are only read, never run. Symlinks are written as plain text when copying.
- Links must be `https://github.com/owner/repo`, checked with a real URL parser.
- Limits per visitor on opening repos and asking questions, and a cap on request size.
- To build the index and write answers, a repo's code is sent to Google's Gemini. Only public repos can be opened.

## Limits

Public repos up to 1,500 files and 150 MB. Links between functions are most complete in JavaScript and TypeScript. In other languages, and for method calls whose object type isn't known, a link is made only when the name is unique, and marked as matched by name.
