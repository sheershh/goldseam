# Goldseam

Goldseam reads a GitHub issue, writes a test that shows the bug, repairs the code, and proves the repair. If it cannot prove it, it says so.

**[Watch the recorded runs](https://goldseam.vercel.app)**

The site draws each run as a broken bowl. Shards are source files, the gold is the agent, and the cracks fill only when a repair holds up.

## How it works

1. **Prepare.** The repository is checked out in a throwaway sandbox, its dependencies are installed, and the network is cut. Its test suite is run twice to learn what already passes.
2. **Prove the bug.** The model writes a test. It has to fail twice on the original code, because of the bug and not because the test itself is broken. No source file can be edited before this.
3. **Repair.** The model edits the source. The new test must pass, and so must every test that passed before.
4. **Start over.** A second attempt begins from a clean copy and is told nothing about the first. A fix counts as verified only if it also passes a test written by another attempt. If two attempts disagree, a third one runs.
5. **Look for side effects.** Goldseam records how the project's tests call the changed code and makes up to 2,000 close variations of those calls, before and after each fix. If a fix changes a call that used to work and the other attempt left it alone, that fix loses its say.

The model proposes tests and edits. Whether they count is decided by ordinary code in [`workspace.py`](goldseam/workspace.py), [`jury.py`](goldseam/jury.py) and [`neighbours.py`](goldseam/neighbours.py).

## Results

The benchmark is 15 real issues from public Python projects, fixed by their maintainers between August and December 2026. The model is gpt-oss-20b, an open model, running on the CPU of GitHub's free runners. Each fix is marked with the maintainers' own tests, which the agent never sees.

<!-- results -->
**8 of 15 bugs fixed**, counting only fixes that Goldseam claimed and that also pass the maintainers' hidden tests. It claimed 10 fixes, so 2 of its claims were wrong.

With a single attempt and no cross-checking, the same runs give 5 fixed out of 8 claimed.

Three runs were made twice: tomlkit #727, soupsieve #314 and werkzeug #3356. The benchmark's own two-hour limit had removed the containers of the first ones before they finished. Only that limit was changed.

| Issue | Goldseam says | Hidden tests | Attempts | Minutes |
|---|---|---|---|---|
| [cachetools #440](https://github.com/tkem/cachetools/issues/440) | Fixed | Pass | 2 | 24 |
| [dateutil #1157](https://github.com/dateutil/dateutil/issues/1157) | Not confirmed | Pass | 3 | 93 |
| [humanize #333](https://github.com/python-humanize/humanize/issues/333) | Bug proven, no fix | – | 3 | 68 |
| [inflect #242](https://github.com/jaraco/inflect/issues/242) | Fixed | Pass | 2 | 15 |
| [more-itertools #1308](https://github.com/more-itertools/more-itertools/issues/1308) | Fixed | Pass | 2 | 39 |
| [more-itertools #1358](https://github.com/more-itertools/more-itertools/issues/1358) | Fixed | Fail | 2 | 26 |
| [more-itertools #1374](https://github.com/more-itertools/more-itertools/issues/1374) | Bug proven, no fix | – | 3 | 119 |
| [parse #274](https://github.com/r1chardj0n3s/parse/issues/274) | Fixed | Pass | 3 | 112 |
| [prettytable #474](https://github.com/prettytable/prettytable/issues/474) | Fixed | Fail | 3 | 26 |
| [python-dotenv #699](https://github.com/theskumar/python-dotenv/issues/699) | Fixed | Pass | 2 | 21 |
| [soupsieve #314](https://github.com/facelessuser/soupsieve/issues/314) | Bug proven, no fix | – | 3 | 229 |
| [soupsieve #338](https://github.com/facelessuser/soupsieve/issues/338) | Fixed | Pass | 3 | 31 |
| [tomlkit #727](https://github.com/python-poetry/tomlkit/issues/727) | Fixed | Pass | 3 | 117 |
| [tomlkit #743](https://github.com/python-poetry/tomlkit/issues/743) | Fixed | Pass | 3 | 58 |
| [werkzeug #3356](https://github.com/pallets/werkzeug/issues/3356) | Not confirmed | Fail | 3 | 119 |
<!-- /results -->

How to read these numbers:

- 15 cases is a small sample, and all of them are bugs whose fix touched one source file.
- python-dotenv #699 is not a blind case. I saw an early run of it before I added cross-checking.
- Two misses turn on details the issue does not give. The hidden test for more-itertools #1358 wants one exact error message, and the one for prettytable #474 wants a dash where the issue asks for an empty cell. Both still count as misses.
- Agreement is not proof. On prettytable #474 one attempt matched the maintainers, and was outvoted by two that did not.
- humanize #333 failed partly because of my edit tool. The line to change appears twice in the file, and the tool's error did not say where. That is fixed now, but the case was not run again, so the score belongs to the version at commit `1737a2d`.

Every step of every run is in [`runs/`](runs), and the table above is generated from those files.

### Looking for side effects

The first bug sent through the website, [boltons #942](https://goldseam.vercel.app/live/fBfAKLS-Bk3N), passed every check and was still wrong. It broke a call that none of the project's 621 passing tests cover. Step 5 above was added because of it, after the benchmark was run, so the score of 8 does not include it.

I measured it on pairs of recorded fixes that had both passed their own checks:

| | Behave alike | Differ | Nothing to compare |
|---|---|---|---|
| Both fixes right | 7 | 0 | 5 |
| At least one wrong | 4 | 3 | 0 |

- It catches the boltons mistake and raised no false alarm, but it misses more wrong pairs than it finds. When two attempts make the same mistake they behave alike.
- It cannot compare code whose calls cannot be repeated, such as a command that needs a file or a method that did not exist before.
- The rule was shaped on these same cases, several of which are the same bug run twice, so expect less on new ones.

It uses no model and took 4 to 29 seconds on most of these. The results are in `runs/compare-v1`, and `uv run python bench/compare_report.py runs/compare-v1` prints this table.

## Use it in the browser

Open [goldseam.vercel.app](https://goldseam.vercel.app) and paste the link of an issue from a small public Python project. You can watch the repair happen, or close the tab and come back to the same address for the result. There is nothing to install. With no bug in mind, the button under the box suggests open ones, picked once a day by the plain rules in [`bench/find_bugs.py`](bench/find_bugs.py).

It runs on free plans, so it takes one bug at a time and a few a day. Each run uses two sandboxes. One holds the keys and runs only Goldseam's own code. The project's code runs in the other, which has no keys, and loses its network before any test is run.

## Run it yourself

You need [uv](https://docs.astral.sh/uv/), Docker, and a model behind a chat-completions endpoint that supports tool calls. The default is a local [llama.cpp](https://github.com/ggml-org/llama.cpp) server on port 8091. A 20B model needs about 16 GB of memory.

```sh
git clone https://github.com/sheershh/goldseam && cd goldseam
uv sync
llama-server -hf ggml-org/gpt-oss-20b-GGUF --port 8091 -c 32768 --jinja
uv run goldseam --sandbox docker --model gpt-oss-20b fix https://github.com/owner/repo/issues/123
```

`--provider gemini`, `groq` or `openrouter` uses a hosted model instead, with the key in `GEMINI_API_KEY`, `GROQ_API_KEY` or `OPENROUTER_API_KEY`. The benchmark above used gpt-oss-20b on its own. On Groq's free plan, where gpt-oss-120b and gpt-oss-20b each make an attempt, a small trial on five of the easier bugs fixed 3 and claimed 4 (`runs/groq-v2`). An earlier trial (`runs/groq-v1`) fixed 1 of the 5 because of a bug in how Goldseam read line numbers.

To rerun the benchmark for free, fork the repository and start the `bench` workflow.

## Check somebody else's fix (experimental)

This part is an experiment. Read the accuracy figures below before trusting a result.

`goldseam check` judges a fix that a person or another AI tool wrote. The model writes two separate tests from the issue alone and never sees the fix. Both must fail on the original code. If they disagree about the fix, a third one is written. Then the fix is applied, and the two tests and the project's own suite are run. Last, it lists the nearby calls that used to work and now give something else. That list is for the reader and does not change the result.

On the website, paste a pull request link in the same box. The description has to name the issue, for example "Fixes #12".

| Result | When |
|---|---|
| Holds | Two tests now pass, and nothing that passed before fails |
| Does not hold | One of the project's own tests passed before and now fails |
| Can't tell | Two new tests still fail, the tests disagree, or two valid tests could not be written. The tests are shown so you can read them |

```sh
uv run goldseam --sandbox docker check --pr https://github.com/owner/repo/pull/123
uv run goldseam --sandbox docker check https://github.com/owner/repo/issues/12 --patch fix.diff
```

It works on public Python repositories.

### How accurate it is

Not accurate enough to rely on yet. It was run twice on the 15 benchmark issues, against 46 fixes already known to be right or wrong. This is the second run, which took a median of 17 minutes per issue on a free CPU runner:

| | Holds | Can't tell | Does not hold |
|---|---|---|---|
| 34 right fixes | 24 | 10 | 0 |
| 5 wrong fixes that looked finished | 4 | 1 | 0 |
| 7 wrong fixes that were unfinished | 1 | 0 | 6 |

- "Holds" was correct for 24 of 29 fixes and it missed most of the convincing wrong ones, which is the case that matters most.
- Four of the five convincing wrong fixes do what the issue text says and passed. They count as wrong because the maintainers' tests expect something the issue does not mention, such as "-" for an empty cell. Tests written from the issue alone cannot catch that.
- All 6 rejections came from the project's own tests, which any CI run would also catch.
- The table uses the current decision rule on the recorded test results. During the run itself, two failing new tests were enough to reject a fix, and that rejected 10 right fixes and only 1 more wrong one. The rule was changed after seeing this.
- The tool was adjusted using these same issues, so expect lower numbers on new ones.

Both runs are in `runs/check-v1-gpt-oss-20b` and `runs/check-v2-gpt-oss-20b`, with the verdicts given at the time. `uv run python bench/check_report.py <folder>` scores them, and `--today` applies the current rule.

To run it on every pull request that says "Fixes #12", add this workflow and a `GROQ_API_KEY` secret:

```yaml
name: goldseam
on: pull_request
permissions:
  contents: read
  issues: read
  pull-requests: read
jobs:
  check:
    runs-on: ubuntu-latest
    timeout-minutes: 60
    steps:
      - uses: sheershh/goldseam@main
        with:
          api-key: ${{ secrets.GROQ_API_KEY }}
```

The result goes in the job summary. It never comments, pushes or merges, and it does not block the pull request. Pull requests from forks get no key, so they are skipped.

## Safety

Issue text and repository code are untrusted. They run only inside the sandbox, which holds no secrets and has no network once dependencies are installed. Installing dependencies does run with network access. Goldseam never writes to GitHub: it prints a patch and leaves the pull request to you.

## Development

```sh
uv run pytest                       # agent, gates and cross-checking, with a scripted model
GOLDSEAM_DOCKER_TESTS=1 uv run pytest tests/test_docker.py
cd web && npm ci && npm test && npm run dev
```

MIT licensed.
