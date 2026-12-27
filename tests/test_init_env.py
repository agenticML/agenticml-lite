"""`agenticml.init()` labels a new run from the environment."""

from __future__ import annotations

import logging
import subprocess
import sys

import pytest

import agenticml
from agenticml._globals import _DisabledRun
from agenticml.run import Run
from agenticml.store import RunReader

QUIET = dict(track_source=False, capture_env=False, system_metrics=False,
             auto_track=False, lineage=False)

VARIABLES = (
    "AGENTICML_NAME", "AGENTICML_GROUP", "AGENTICML_TAGS", "AGENTICML_NOTES",
    "AGENTICML_JOB_TYPE", "AGENTICML_PARENT", "AGENTICML_ALLOW_CROSS_TASK",
    "AGENTICML_RUN_ID", "AGENTICML_RESUME", "AGENTICML_MODE", "AGENTICML_TASK",
    "AGENTICML_PROJECT", "AGENTICML_LINEAGE", "AGENTICML_ALL_RANKS",
    "RANK", "PMI_RANK", "OMPI_COMM_WORLD_RANK", "SLURM_PROCID", "LOCAL_RANK",
)


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    for name in VARIABLES:
        monkeypatch.delenv(name, raising=False)
    yield
    agenticml.finish()


def start(**kwargs):
    return agenticml.init(**{"project": "p", **QUIET, **kwargs})


def stored(run):
    agenticml.finish()
    return RunReader(run.root, run.run_id).meta()


@pytest.mark.parametrize("variable, field, value, expected", [
    ("AGENTICML_NAME", "name", " from-env ", "from-env"),
    ("AGENTICML_GROUP", "group", " sweep-3 ", "sweep-3"),
    ("AGENTICML_JOB_TYPE", "job_type", " eval ", "eval"),
    ("AGENTICML_NOTES", "notes", " queued by the job queue ", "queued by the job queue"),
    ("AGENTICML_PARENT", "parent_run_id", " parent-1 ", "parent-1"),
    ("AGENTICML_TAGS", "tags", " asr, ,nightly,asr ", ["asr", "nightly"]),
])
def test_each_variable_alone(monkeypatch, variable, field, value, expected):
    monkeypatch.setenv(variable, value)
    assert stored(start())[field] == expected


@pytest.mark.parametrize("value", ["", "  "])
def test_blank_variable_is_unset(monkeypatch, value):
    for variable in VARIABLES[:7]:
        monkeypatch.setenv(variable, value)
    meta = stored(start(name="n"))
    assert (meta["group"], meta["job_type"], meta["notes"]) == (None, None, "")
    assert (meta["parent_run_id"], meta["tags"]) == (None, [])


def test_argument_beats_variable(monkeypatch):
    for variable in ("AGENTICML_NAME", "AGENTICML_GROUP", "AGENTICML_JOB_TYPE",
                     "AGENTICML_NOTES", "AGENTICML_PARENT"):
        monkeypatch.setenv(variable, "from-env")
    meta = stored(start(name="n", group="g", job_type="j", notes="", parent_run_id="parent-arg"))
    assert (meta["name"], meta["group"], meta["job_type"]) == ("n", "g", "j")
    assert (meta["notes"], meta["parent_run_id"]) == ("", "parent-arg")


@pytest.mark.parametrize("script_tags, expected", [
    (["b", "a"], ["b", "a", "c"]),
    (("b", "a"), ["b", "a", "c"]),
    ([], ["a", "c"]),
    (None, ["a", "c"]),
])
def test_tags_are_merged_script_first(monkeypatch, script_tags, expected):
    monkeypatch.setenv("AGENTICML_TAGS", "a,c")
    assert stored(start(tags=script_tags))["tags"] == expected


@pytest.mark.parametrize("value, argument, warns", [
    (None, None, True),
    ("1", None, False),
    ("TRUE", None, False),
    (" yes ", None, False),
    ("on", None, False),
    ("0", None, True),
    ("1", False, True),
    ("0", True, False),
])
def test_allow_cross_task(monkeypatch, caplog, value, argument, warns):
    parent = start(task="asr").run_id
    agenticml.finish()
    if value is not None:
        monkeypatch.setenv("AGENTICML_ALLOW_CROSS_TASK", value)
    extra = {} if argument is None else {"allow_cross_task": argument}
    with caplog.at_level(logging.WARNING, logger="agenticml"):
        start(task="tts", parent_run_id=parent, **extra)
    assert ("lineage link crosses tasks" in caplog.text) is warns


@pytest.mark.parametrize("value", ["../escape", "has space", "-leading", "a" * 129])
def test_invalid_parent_warns_and_is_ignored(monkeypatch, caplog, value):
    monkeypatch.setenv("AGENTICML_PARENT", value)
    with caplog.at_level(logging.WARNING, logger="agenticml"):
        run = start(lineage=True)
    assert not isinstance(run, _DisabledRun)
    assert caplog.text.count("ignoring AGENTICML_PARENT") == 1
    assert stored(run)["parent_run_id"] is None


def test_resume_keeps_stored_fields(monkeypatch):
    first = start(name="kept", tags=["old"], notes="old notes", group="old-group",
                  job_type="train", parent_run_id="parent-old")
    run_id = first.run_id
    agenticml.finish()
    for variable in ("AGENTICML_NAME", "AGENTICML_GROUP", "AGENTICML_TAGS",
                     "AGENTICML_NOTES", "AGENTICML_JOB_TYPE", "AGENTICML_PARENT"):
        monkeypatch.setenv(variable, "from-env")
    run = start(id=run_id, resume="allow")
    assert (run.name, run.tags, run.notes) == ("kept", ["old"], "old notes")
    assert (run.group, run.job_type) == ("old-group", "train")
    meta = stored(run)
    assert (meta["name"], meta["tags"], meta["notes"]) == ("kept", ["old"], "old notes")
    assert (meta["group"], meta["job_type"]) == ("old-group", "train")
    assert meta["parent_run_id"] == "parent-old"


def test_resume_looks_in_the_dir_argument(monkeypatch, tmp_path):
    other = tmp_path / "other"
    run_id = start(dir=other, group="old-group").run_id
    agenticml.finish()
    monkeypatch.setenv("AGENTICML_GROUP", "from-env")
    assert start(dir=other, id=run_id, resume="must").group == "old-group"


def test_new_run_with_id_reads_the_variables(monkeypatch):
    monkeypatch.setenv("AGENTICML_GROUP", "sweep-3")
    monkeypatch.setenv("AGENTICML_TAGS", "asr")
    monkeypatch.setenv("AGENTICML_PARENT", "parent-1")
    run = start(id="chosen-id", resume="allow")
    assert run.run_id == "chosen-id"
    meta = stored(run)
    assert (meta["group"], meta["tags"], meta["parent_run_id"]) == ("sweep-3", ["asr"], "parent-1")


def test_run_id_and_resume_stay_launcher_only(monkeypatch):
    monkeypatch.setenv("AGENTICML_RUN_ID", "shared-id")
    monkeypatch.setenv("AGENTICML_RESUME", "allow")
    assert start().run_id != "shared-id"


def test_direct_run_ignores_the_variables(monkeypatch):
    for variable in VARIABLES[:6]:
        monkeypatch.setenv(variable, "from-env")
    with Run("p", "n", **QUIET) as run:
        pass
    meta = RunReader(run.root, run.run_id).meta()
    assert (meta["name"], meta["group"], meta["job_type"]) == ("n", None, None)
    assert (meta["notes"], meta["parent_run_id"], meta["tags"]) == ("", None, [])


@pytest.mark.parametrize("case", ["rank", "disabled"])
def test_untracked_processes_are_unaffected(monkeypatch, caplog, case):
    monkeypatch.setenv("AGENTICML_PARENT", "not a run id")
    monkeypatch.setenv("AGENTICML_TAGS", "asr")
    if case == "rank":
        monkeypatch.setenv("RANK", "1")
    with caplog.at_level(logging.WARNING, logger="agenticml"):
        run = start(mode="disabled" if case == "disabled" else None)
    assert isinstance(run, _DisabledRun)
    assert run.tags == []
    assert "AGENTICML_PARENT" not in caplog.text


def test_launcher_flags_beat_the_variables(monkeypatch, tmp_path):
    root = tmp_path / "launched"
    monkeypatch.setenv("AGENTICML_TAGS", "env-tag")
    monkeypatch.setenv("AGENTICML_GROUP", "env-group")
    monkeypatch.setenv("AGENTICML_PARENT", "env-parent")
    script = tmp_path / "train.py"
    script.write_text("import agenticml\nagenticml.init()\n", encoding="utf-8")
    result = subprocess.run(
        [sys.executable, "-m", "agenticml", "run", "--dir", str(root), "--no-code",
         "--tags", "flag-tag", "--group", "flag-group", "--parent", "flag-parent",
         str(script)],
        cwd=tmp_path, capture_output=True, text=True, timeout=120,
    )
    assert result.returncode == 0, result.stderr
    [directory] = (root / "runs").iterdir()
    meta = RunReader(root, directory.name).meta()
    assert (meta["tags"], meta["group"]) == (["flag-tag"], "flag-group")
    assert meta["parent_run_id"] == "flag-parent"
