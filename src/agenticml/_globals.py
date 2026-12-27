"""Module-level singleton: `agenticml.init()`, `agenticml.log()`, `agenticml.finish()`.

Mirrors the wandb / neptune ergonomics: one active run per process. Power
users can still construct `Run` directly for multi-run scenarios.
"""

import logging
import os
import threading

from .code_tracking import _normalize_task
from .distributed import is_main_process
from .run import Run
from .store.layout import resolve_root, run_dir, valid_run_id

logger = logging.getLogger("agenticml")

_VALID_MODES = {"local", "offline", "disabled"}

_lock = threading.Lock()
_active_run = None  # may be a Run or _DisabledRun


class _DisabledRun:
    run_id = None
    task = None
    notes = None
    group = None
    job_type = None
    _launcher_owned = False

    def __init__(self, verbose=False):
        # Per-instance — class-level mutable defaults would leak state
        # across init()/finish() cycles in the same process.
        self.config = {}
        self.summary = {}
        self.tags = []
        self._finished = False
        if verbose:
            print("agenticml: tracking disabled")

    def log(self, metrics, step=None, commit=True):
        return

    def log_artifact(self, file_path, name=None, type="file", metadata=None, copy=False):
        return None

    def finish(self, status="finished"):
        if self._launcher_owned:
            return
        self._finished = True

    def track_files(self, *paths):
        return

    def track_model(self, model, name="default", extra_metadata=None):
        return

    def track_optimizer(self, optimizer, name="default", extra_metadata=None):
        return

    def track_loss(self, loss, name="default", extra_metadata=None):
        return

    def track_dataloader(self, dataloader, name="default", extra_metadata=None):
        return

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


def _resolve_mode(explicit):
    mode = (explicit or os.environ.get("AGENTICML_MODE") or "local").lower()
    if mode not in _VALID_MODES:
        logger.warning("unknown AGENTICML_MODE=%r; falling back to 'local'", mode)
        mode = "local"
    return "local" if mode == "offline" else mode


def _split_tags(raw):
    """Parse ``AGENTICML_TAGS``: comma-separated, stripped, empties dropped."""
    return [tag.strip() for tag in (raw or "").split(",") if tag.strip()]


def _env_text(variable):
    return os.environ.get(variable, "").strip() or None


def _run_exists(dir, run_id):
    try:
        return (run_dir(resolve_root(dir), run_id) / "meta.json").is_file()
    except Exception:
        # Run() reports the problem. Meanwhile do not touch stored fields.
        return True


def _apply_env_defaults(name, dir, kwargs):
    """Label a new run from the environment, for a script a job queue starts.

    Fills ``kwargs`` in place and returns the name. An argument that is not
    None wins; tags are merged. Reopening an existing run changes nothing.
    A bad value is ignored: it must never stop or disable training.
    """
    run_id = kwargs.get("id")
    if run_id is not None and _run_exists(dir, run_id):
        return name
    if name is None:
        name = _env_text("AGENTICML_NAME")
    for argument, variable in (
        ("group", "AGENTICML_GROUP"),
        ("job_type", "AGENTICML_JOB_TYPE"),
        ("notes", "AGENTICML_NOTES"),
    ):
        if kwargs.get(argument) is None:
            value = _env_text(variable)
            if value is not None:
                kwargs[argument] = value
    if kwargs.get("parent_run_id") is None:
        parent = _env_text("AGENTICML_PARENT")
        if parent is not None:
            if valid_run_id(parent):
                kwargs["parent_run_id"] = parent
            else:
                logger.warning("ignoring AGENTICML_PARENT=%r: not a valid run id", parent)
    env_tags = _split_tags(os.environ.get("AGENTICML_TAGS"))
    if env_tags:
        tags = []
        for tag in [*(kwargs.get("tags") or []), *env_tags]:
            if tag not in tags:
                tags.append(tag)
        kwargs["tags"] = tags
    if kwargs.get("allow_cross_task") is None:
        if os.environ.get("AGENTICML_ALLOW_CROSS_TASK", "").strip().lower() in {"1", "true", "yes", "on"}:
            kwargs["allow_cross_task"] = True
    return name


def init(
    project=None,
    name=None,
    mode=None,
    only_main_process=True,
    dir=None,
    verbose=False,
    lineage=True,
    _raise_init_errors=False,
    _env_defaults=True,
    **kwargs,
):
    """Start a run and register it as the module-level active run.

    With `only_main_process=True` (default), non-rank-0 ranks in distributed
    training get a `_DisabledRun` automatically, so user code keeps calling
    `agenticml.log(...)` without coordinating logging duties manually.

    `project` defaults to `AGENTICML_PROJECT`, then the repository or
    directory name. An explicit project wins. `name` may be omitted.
    `mode` precedence: explicit arg > AGENTICML_MODE env > 'local'.
    `"offline"` is an alias for `"local"`.
    `dir` selects the local root (explicit arg > AGENTICML_DIR > ``~/.agenticml``).
    `verbose=True` prints the run id and local asset paths to stdout.

    A new run also reads `AGENTICML_NAME`, `AGENTICML_GROUP`,
    `AGENTICML_JOB_TYPE`, `AGENTICML_NOTES`, `AGENTICML_PARENT` and
    `AGENTICML_ALLOW_CROSS_TASK`; an argument you pass wins. `AGENTICML_TAGS`
    is merged after your `tags`. An invalid `AGENTICML_PARENT` logs a warning
    and is ignored. Reopening an existing run with `id=` reads none of these,
    so its stored values are kept. `AGENTICML_RUN_ID` and `AGENTICML_RESUME`
    are read only by `agenticml run`.
    """
    global _active_run

    if only_main_process and not is_main_process():
        with _lock:
            _active_run = _DisabledRun()
        return _active_run

    resolved_mode = _resolve_mode(mode)
    with _lock:
        active = _active_run
        if (
            active is not None
            and getattr(active, "_launcher_owned", False)
            and not getattr(active, "_finished", False)
        ):
            _attach(active, project, name, kwargs)
            return active

        if _active_run is not None and not getattr(_active_run, "_finished", False):
            logger.warning("init() called with an active run; finishing previous run first")
            try:
                _active_run.finish()
            except Exception:
                logger.exception("failed to finish previous active run")

        if resolved_mode == "disabled":
            _active_run = _DisabledRun(verbose=verbose)
            return _active_run

        try:
            if _env_defaults:
                name = _apply_env_defaults(name, dir, kwargs)
            _active_run = Run(
                project=project,
                name=name,
                mode=resolved_mode,
                dir=dir,
                verbose=verbose,
                lineage=lineage,
                **kwargs,
            )
        except Exception:
            if _raise_init_errors:
                raise
            logger.exception("could not initialize tracking; tracking disabled")
            _active_run = _DisabledRun()
        return _active_run


def _attach(run, project, name, kwargs):
    """Merge a script's own init() into the run `agenticml run` started.

    ``None`` means that argument was omitted, so it is not a conflict with
    the run the launcher already started. A run with no project or name
    attribute is not a conflict either.
    """
    missing = object()
    run_id = kwargs.get("id")
    resume = kwargs.get("resume")
    current_id = getattr(run, "run_id", None)
    if run_id != current_id and (run_id is not None or resume in ("allow", "must")):
        logger.warning(
            "agenticml run already started run %r; ignoring id=%r resume=%r "
            "(pass --id/--resume to agenticml run)",
            current_id, run_id, resume,
        )
    current_project = getattr(run, "project", missing)
    current_name = getattr(run, "name", missing)
    project_differs = (
        project is not None and current_project is not missing and project != current_project
    )
    name_differs = name is not None and current_name is not missing and name != current_name
    task = kwargs.get("task")
    current_task = getattr(run, "task", missing)
    if task is not None and current_task is not missing and _normalize_task(task) != current_task:
        logger.warning(
            "agenticml run already started task %r; keeping it instead of task=%r",
            current_task, task,
        )
    parent_run_id = kwargs.get("parent_run_id")
    current_parent = getattr(getattr(run, "writer", None), "_meta", {}).get("parent_run_id", missing)
    if parent_run_id is not None and current_parent is not missing and parent_run_id != current_parent:
        logger.warning(
            "agenticml run already started parent_run_id %r; keeping it instead of parent_run_id=%r",
            current_parent, parent_run_id,
        )
    if project_differs or name_differs:
        logger.warning(
            "agenticml run already started run %r in project %r; "
            "keeping it instead of project=%r name=%r",
            None if current_name is missing else current_name,
            None if current_project is missing else current_project,
            project,
            name,
        )
    config = kwargs.get("config")
    if config:
        run.config.update(config)
        explicit = getattr(run, "_explicit_config_keys", None)
        if explicit is not None:
            explicit.update(config)
    for tag in kwargs.get("tags") or []:
        if tag not in run.tags:
            run.tags.append(tag)
    for attr in ("notes", "group", "job_type"):
        value = kwargs.get(attr)
        if value is not None and getattr(run, attr, None) is None:
            setattr(run, attr, value)


def _finish_launched(run, status):
    """Finalize the run `agenticml run` owns, after the script has returned."""
    global _active_run
    run._launcher_owned = False
    try:
        run.finish(status=status)
    finally:
        with _lock:
            if _active_run is run:
                _active_run = None


def get_active_run():
    return _active_run


def _require_active(method):
    run = _active_run
    if run is None:
        raise RuntimeError(f"agenticml.{method}() called before agenticml.init()")
    return run


def log(metrics, step=None, commit=True):
    _require_active("log").log(metrics, step=step, commit=commit)


def log_artifact(file_path, name=None, type="file", metadata=None, copy=False):
    return _require_active("log_artifact").log_artifact(
        file_path, name=name, type=type, metadata=metadata, copy=copy
    )


def finish(status="finished"):
    global _active_run
    run = _active_run
    if run is None:
        return
    try:
        run.finish(status=status)
    finally:
        # A run owned by `agenticml run` stays active until the script returns.
        if not getattr(run, "_launcher_owned", False):
            _active_run = None


def track_files(*paths):
    _require_active("track_files").track_files(*paths)


def track_model(model, name="default", extra_metadata=None):
    _require_active("track_model").track_model(
        model, name=name, extra_metadata=extra_metadata
    )


def track_optimizer(optimizer, name="default", extra_metadata=None):
    _require_active("track_optimizer").track_optimizer(
        optimizer, name=name, extra_metadata=extra_metadata
    )


def track_loss(loss, name="default", extra_metadata=None):
    _require_active("track_loss").track_loss(
        loss, name=name, extra_metadata=extra_metadata
    )


def track_dataloader(dataloader, name="default", extra_metadata=None):
    _require_active("track_dataloader").track_dataloader(
        dataloader, name=name, extra_metadata=extra_metadata
    )


class _ProxyDict:
    """Forward dict ops to the active run's attribute (config or summary)."""

    def __init__(self, attr):
        self._attr = attr

    def _target(self):
        run = _active_run
        if run is None:
            raise RuntimeError(f"agenticml.{self._attr} accessed before agenticml.init()")
        return getattr(run, self._attr)

    def __getitem__(self, key): return self._target()[key]
    def __setitem__(self, key, value): self._target()[key] = value
    def __delitem__(self, key): del self._target()[key]
    def __contains__(self, key): return key in self._target()
    def __iter__(self): return iter(self._target())
    def __len__(self): return len(self._target())
    def get(self, key, default=None): return self._target().get(key, default)
    def update(self, *args, **kwargs): self._target().update(*args, **kwargs)
    def keys(self): return self._target().keys()
    def values(self): return self._target().values()
    def items(self): return self._target().items()

    def __repr__(self):
        run = _active_run
        if run is None:
            return f"<agenticml.{self._attr} (no active run)>"
        return repr(getattr(run, self._attr))


config = _ProxyDict("config")
summary = _ProxyDict("summary")
