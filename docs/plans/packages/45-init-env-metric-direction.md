# 45. `init()` reads the run environment; WER-like metrics are lower-is-better

Status: plan ready (Dec 27, 2026).

## Goal

A job queue starts training scripts it does not own
and must label their runs: which experiment, which job, which parent run.
Two gaps in 3.5.0 stop that:

1. A script that calls plain `agenticml.init()` ignores `AGENTICML_GROUP`,
   `AGENTICML_TAGS`, `AGENTICML_PARENT`, `AGENTICML_NAME`,
   `AGENTICML_JOB_TYPE`, `AGENTICML_NOTES` and
   `AGENTICML_ALLOW_CROSS_TASK`. Only `agenticml run` reads them.
2. The dashboard's `lowerBetter` matches only `loss|err|error`, so for `wer`,
   `cer`, `rtf`, `mse`, ... the "best path", the best run of a task, the sort
   order, the arrows and the delta colours are all inverted.

## Part 45.1: `init()` reads the environment (Sonnet)

Files: `src/agenticml/_globals.py`, `src/agenticml/launch.py`,
`tests/test_run_invariants.py` or a new `tests/test_init_env.py`.

- `init()` gets a private keyword `_env_defaults=True`. `launch._start_run`
  passes `_env_defaults=False`: the launcher already merged flags and
  environment, and a flag must keep winning over the variable.
- Apply the defaults only where a new `Run` is about to be built: after the
  rank check, after the attach-to-launcher return and after the `disabled`
  return.
- Rules, with an argument counted as passed when it is not `None`:
  - `name`, `group`, `job_type`, `notes`, `parent_run_id`: the argument wins,
    else the variable (stripped; empty means unset).
  - `tags`: the union, the script's tags first, then the variable's
    (comma-separated, stripped, empties dropped), no duplicates. This is what
    `_attach` does for a script under `agenticml run`.
  - `allow_cross_task`: the argument when passed, else the variable
    (`1/true/yes/on`).
- An invalid `AGENTICML_PARENT` logs one warning and is ignored. A bad
  variable must never stop or disable training. (`agenticml run` keeps its
  usage error, exit 2.)
- Resume: when `id` is passed and that run already exists in the resolved
  store, apply none of these defaults, so stored tags, notes, group, job type
  and parent are kept. When `id` is passed and the run does not exist yet,
  apply them.
- `AGENTICML_RUN_ID` and `AGENTICML_RESUME` stay launcher-only: one job can
  start several scripts, and a shared id would merge them into one run.
- `Run(...)` built directly does not read the variables.
- Share the tag parsing with `RunSettings.from_env` (one helper), without an
  import cycle (`launch` imports `_globals`).
- Update the `init()` docstring.

Tests: each variable alone; argument beats variable; tag union and order;
invalid parent warns, the run is still tracked and has no explicit parent;
resume of an existing run keeps its stored fields; `id` + `allow` for a new
run applies them; `agenticml run --tags/--group/--parent` still beats the
variables, with a script that calls `init()` itself; `Run()` ignores them;
non-main rank and `mode="disabled"` unaffected.

## Part 45.2: metric direction (Sonnet)

Files: `src/agenticml/ui/static/app.js`, `testbed/tests/test_task_groups.py`.

- `lowerBetter(key)` stays true for `/loss|err|error/i`, and is also true when
  a whole word of the key is one of: `wer cer der eer mer ter rtf mse rmse mae
  mape nll ppl perplexity fid kid fad mcd latency`. Words are split at
  non-alphanumerics and at lower-to-upper camel case (`valWer`, `eval/wer`,
  `seedtts_en.wer`), compared in lower case.
- Whole words only: `power`, `answer`, `timer_score`, `tokens_per_sec` and
  `maeve` stay as they are. `per` is left out on purpose (`tokens_per_sec`).
- Every caller goes through `lowerBetter` already (best run, best path, sort,
  arrows, delta tone, compare table, chart direction); check that and change
  nothing else.

Tests (UI suite): a task with runs `wer=2.40` and `wer=1.95` shows `wer ↓`
and best `1.95`; a `utmos` task still shows `↑` and the largest value; no
overflow at 375px (reuse the existing helper).

## Part 45.3: docs (docs agent writes, supervisor fact-checks)

- `website/src/content/docs/reference/configuration.md`: the sentence above
  the "Run and capture options" table lists what `init()` reads now and the
  rules (argument wins, tags are merged, resume keeps stored values, run id
  and resume are launcher-only).
- `website/src/content/docs/guides/python-sdk.md`: a short section on
  labelling runs from a job queue, with one example.
- `docs/SDK.md`: the lineage paragraph (`AGENTICML_PARENT` with `init()`), and
  the invalid-parent difference between `init()` and `agenticml run`.
- The metric direction rule, where the dashboard guide explains best run or
  arrows, if it does.

## Constraints

- Python 3.10+, no new dependency, no store-format or protocol change.
- `init()` never raises for a bad environment value.

## Done when

All parts are merged, `testbed/.venv/bin/python -m pytest -q tests` and the UI
suite pass, and a script with plain `init()` started with `AGENTICML_GROUP`,
`AGENTICML_TAGS` and `AGENTICML_PARENT` records all three.
