#!/usr/bin/env python3
"""Does this regression test fail without the fix? Run the working tree's version of
a test against a base ref's code, and against the working tree.

The base is exported with `git archive` to a temporary directory outside the
repository, and the working tree's test code (tests/ and watch/tests/, so the
shared helpers come along) is copied over it. The working tree is exported the
way evidence-compare exports it: tracked files with their uncommitted changes,
plus untracked files that are not ignored. Both copies run on this tree's
ignored dependencies (the Python .venv and frontend/node_modules).

When the fix is in shared test code (tests/support.py, watch/tests/harness.cjs),
the copied helper brings the fix to the base and the test cannot go red. Name
each such file with --keep-base: the base runs its own version of it, and the
summary names it.

The test runs as check.sh runs it:
  tests/test_*.py        python -m unittest, each extra argument a test name in the module
  tests/<other>.py       a browser flow or the launch smoke, after the copy's frontend is built;
                         extra arguments go to the script (a flow name, for browser flows)
  watch/tests/*.cjs      node

With --runs N, each copy runs the test N times, for a race that fails only when
its interleaving is forced. A run counts as failed when it exits non-zero or
exceeds the timeout, except a base run that could not load the test (an import
error, a missing module): that run is not a failure, and the summary counts it.
The base's first failing run is printed, so you can see whether the test fails
for the reason the fix addresses.

Exit 0: red, meaning every base run failed and every working-tree run passed.
Exit 1: not red, meaning some base run passed or could not load the test, or some working-tree run failed.
Exit 2: the run itself failed (an unknown ref, a missing test, a frontend build that fails,
a --keep-base path that is not a file at the base, is absolute or leaves the repository, a linked
folder that would lead a write out of a temporary copy).
The repository is never written: git status and git worktree list are unchanged.
"""

import argparse
import importlib.util
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
from pathlib import Path

_spec = importlib.util.spec_from_file_location("evidence_compare", Path(__file__).with_name("evidence-compare.py"))
compare = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(compare)

# The working tree's test code, copied over the base: a test brings its helpers with it.
TEST_DIRECTORIES = ["tests", "watch/tests"]
TIMEOUT_SECONDS = 300
# The lines of the base's first failure that are printed.
SHOWN_LINES = 20
# Output that means a run could not load the test, rather than ran it and failed. The last is
# watch/tests/harness.cjs's require of a watch module the base does not have.
LOAD_FAILURES = re.compile(r"Failed to import test module|ImportError|ModuleNotFoundError|MODULE_NOT_FOUND"
                           r"|Cannot find module|ENOENT: no such file or directory, open '[^']*/watch/[^/']+\.js'")


def kind(test: str) -> str:
    """How check.sh runs this test: "watch" (node), "unit" (unittest) or "script" (a browser flow or the smoke)."""
    path = Path(test)
    if path.parts[:2] == ("watch", "tests") and path.suffix == ".cjs":
        return "watch"
    if path.parent == Path("tests") and path.suffix == ".py":
        return "unit" if path.name.startswith("test_") else "script"
    raise compare.Failed(f"{test}: not a test check.sh runs (tests/*.py or watch/tests/*.cjs)")


def command_for(copy: Path, test: str, names: list[str]) -> list[str]:
    """The command check.sh would run for this test, in this copy."""
    python = str(copy / compare.VENV / "bin/python")
    if kind(test) == "watch":
        return ["node", test, *names]
    if kind(test) == "unit":
        return [python, "-m", "unittest", *([f"{Path(test).stem}.{name}" for name in names] or [Path(test).stem])]
    return [python, test, *names]


def kept_path(path: str) -> str:
    """A --keep-base path, normalized. It must be relative and stay inside the repository."""
    normal = os.path.normpath(path)
    if os.path.isabs(normal) or Path(normal).parts[:1] == ("..",):
        raise compare.Failed(f"--keep-base {path}: not a relative path inside the repository")
    return normal


def require_inside(copy: Path, relative: str):
    """Fail before a write at copy/relative that a linked folder would lead out of the copy."""
    if not (copy / relative).parent.resolve().is_relative_to(copy.resolve()):
        raise compare.Failed(f"{relative}: a linked folder leads it out of the temporary copy")


def copy_file(source: Path, copy: Path, relative: str):
    """Copy one file or link into a copy, replacing a link at the destination rather than writing through it."""
    require_inside(copy, relative)
    destination = copy / relative
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.unlink(missing_ok=True)
    shutil.copy2(source, destination, follow_symlinks=False)


def overlay_test_code(base: Path, tree: Path, kept: list[str], aside: Path):
    """Replace the base export's test code with the working tree's, leaving the kept files as the base has them."""
    for relative in kept:
        if not (base / relative).is_file():
            raise compare.Failed(f"--keep-base {relative}: not a file at the base")
        copy_file(base / relative, aside, relative)
    for directory in TEST_DIRECTORIES:
        require_inside(base, directory)
        shutil.rmtree(base / directory, ignore_errors=True)
        if (tree / directory).is_dir():
            shutil.copytree(tree / directory, base / directory, symlinks=True)
    for relative in kept:
        copy_file(aside / relative, base, relative)


def prepare(copy: Path, test: str):
    """Link this tree's dependencies into the copy, and build its frontend if the test serves it."""
    if not (copy / test).is_file():
        raise compare.Failed(f"{test} does not exist in the working tree")
    (copy / compare.VENV).parent.mkdir(parents=True, exist_ok=True)
    (copy / compare.VENV).symlink_to(compare.ROOT / compare.VENV, target_is_directory=True)
    if kind(test) == "script":
        (copy / compare.NODE_MODULES).symlink_to(compare.ROOT / compare.NODE_MODULES, target_is_directory=True)
        result = subprocess.run(["npm", "run", "build", "--prefix", "frontend"], cwd=copy, capture_output=True, text=True)
        if result.returncode:
            raise compare.Failed(f"{copy.name}: the frontend build exited {result.returncode}\n{result.stdout}{result.stderr}")


def run_once(copy: Path, command: list[str]) -> tuple[str, str]:
    """Run the test once in the copy, without any inherited EUCWATCH_* setting: "passed", "failed" or
    "could not load the test", and its output. A timeout, or an interrupt, kills the test's whole process group."""
    env = {key: value for key, value in os.environ.items() if not key.startswith("EUCWATCH_")}
    try:
        process = subprocess.Popen(command, cwd=copy, env={**env, "PYTHONPATH": "laptop:tests"}, text=True,
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
    except OSError as error:
        raise compare.Failed(f"{copy.name}: cannot run {command[0]}: {error.strerror}") from None
    try:
        stdout, stderr = process.communicate(timeout=TIMEOUT_SECONDS)
    except BaseException as error:  # In its own session, the test gets no Ctrl-C of ours.
        os.killpg(process.pid, signal.SIGKILL)
        stdout, stderr = process.communicate()
        if not isinstance(error, subprocess.TimeoutExpired):
            raise
        return "failed", f"{stdout}{stderr}timed out after {TIMEOUT_SECONDS} s"
    output = f"{stdout}{stderr}exited {process.returncode}"
    if process.returncode == 0:
        return "passed", output
    return ("could not load the test" if LOAD_FAILURES.search(output) else "failed"), output


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("base", help="the ref without the fix, e.g. HEAD~1 or main")
    parser.add_argument("test", help="the test file, e.g. tests/browser_backup.py or watch/tests/preset-editor.cjs")
    parser.add_argument("names", nargs="*", help="test names in a unittest module, or the arguments a script takes")
    parser.add_argument("--runs", type=int, default=1, help="how many times each copy runs the test (default 1)")
    parser.add_argument("--keep", action="store_true", help="keep the temporary copies and print where they are")
    parser.add_argument("--keep-base", action="append", default=[], metavar="PATH",
                        help="a file the base runs as it has it, not the working tree's version: use it when the fix "
                             "is in shared test code (repeatable, relative to the repository)")
    args = parser.parse_args()
    scratch = Path(tempfile.mkdtemp(prefix="eucwatch-red-at-"))
    try:
        if args.runs < 1:
            raise compare.Failed("--runs must be at least 1")
        kept = list(dict.fromkeys(kept_path(path) for path in args.keep_base))
        compare.require_dependencies(kind(args.test) == "script")
        commit = compare.git("rev-parse", "--verify", "--quiet", f"{args.base}^{{commit}}", allow_failure=True).strip()
        if not commit:
            raise compare.Failed(f"{args.base} is not a commit")
        base, tree = scratch / "base", scratch / "working-tree"
        base.mkdir()
        tree.mkdir()
        compare.export_base(commit, base)
        compare.export_working_tree(tree)
        overlay_test_code(base, tree, kept, scratch / "kept")
        outcomes = {}
        for copy in (base, tree):
            prepare(copy, args.test)
            command = command_for(copy, args.test, args.names)
            outcomes[copy] = []
            shown = False
            for number in range(1, args.runs + 1):
                outcome, output = run_once(copy, command)
                if copy is tree and outcome != "passed":
                    outcome = "failed"
                print(f"{copy.name} run {number}: {outcome}", flush=True)
                if copy is base and outcome != "passed" and not shown:
                    print("\n".join(output.strip().splitlines()[-SHOWN_LINES:]), flush=True)
                    shown = True
                outcomes[copy].append(outcome)
        failed_at_base, passed_in_tree = outcomes[base].count("failed"), outcomes[tree].count("passed")
        unloaded = outcomes[base].count("could not load the test")
        summary = (f"{failed_at_base} of {args.runs} runs failed there"
                   f"{f' ({unloaded} could not load the test)' if unloaded else ''} and "
                   f"{passed_in_tree} of {args.runs} passed in the working tree")
        if kept:
            summary += f", with {', '.join(kept)} kept at the base"
        if failed_at_base == args.runs and passed_in_tree == args.runs:
            print(f"red at {args.base}: {summary}")
            return 0
        print(f"not red at {args.base}: {summary}")
        return 1
    except compare.Failed as error:
        print(f"red-at: {error}", file=sys.stderr)
        return 2
    except Exception as error:  # Exit 1 means not red only, so anything unforeseen is a failed run.
        print(f"red-at: the run failed: {type(error).__name__}: {error}", file=sys.stderr)
        return 2
    finally:
        if args.keep:
            print(f"kept: {scratch}", file=sys.stderr)
        else:
            shutil.rmtree(scratch, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
