"""Run with python3 tools/guards/preflight.py [--check]. Capture JSON goes to stdout."""
import argparse
import ctypes
import errno
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

REPO = Path(__file__).resolve().parents[2]
BOARD = Path("docs/10-system-design/50-agent-layout-language/20-section/assets/canvases/example-section.canvas.json")
RUNS = Path("packages/eval-suite/runner/scripts/fixtures/scorecard/runs")

# Scan literal reads, including env aliases and upper-case arguments to helpers.
NAME = r"[A-Z][A-Z0-9_]*"
DIRECT = re.compile(rf"\benv\s*(?:\??\.\s*({NAME})\b|(?:\?\.)?\[\s*['\"]({NAME})['\"]\s*\])")
HELPER = re.compile(rf"\b\w+\(\s*['\"]({NAME})['\"]\s*[,)]")
CLASSES = {
    "path": {"CANVAS_DIR", "CLAUDE_PROJECT_DIR", "CODECAINE_ACTION_LOG", "CODECAINE_ENV_FILE",
             "HOME", "TMPDIR"},
    "unset-path": {"ZZ_CANVASES_DIR", "NUCLEO_LIBRARY_DIR", "TM_COPY", "TM_RACE", "TM_SENTINEL"},
    "secret": {"CODEX_LB_API_KEY", "TOKEN_GATEWAY_API_KEY"},
    "flag": {"DEV", "NODE_ENV", "VITE_STUDIO_DEV_PAGES", "T3CODE_THREAD_ID"},
    "not-env": {"BRAND_ICON_GLYPH_ELEMENTS", "TABLER_ICON_GLYPH_ELEMENTS", "CS", "QT", "CREATED", "OPENED", "EDGES", "SIGTERM"},
}


def source_names(repo):
    names = set()
    binding_sources = []
    for directory, dirs, files in os.walk(repo):
        if Path(directory) == repo:
            dirs[:] = [d for d in dirs if d in {"packages", "tools"}]
        dirs[:] = [d for d in dirs if d not in {
            ".git", "node_modules", "dist", "dist-electron", "docs-framework",
            "runs", "vendor", "docs-eval",
        }]
        for filename in files:
            path = Path(directory, filename)
            if path.suffix not in {".ts", ".tsx", ".mts", ".js", ".mjs", ".cjs", ".baml"}:
                continue
            source = path.read_text()
            if path.suffix != ".baml" and re.search(r"\benv\b", source):
                binding_sources.append(str(path))
            names.update(a or b for a, b in DIRECT.findall(source))
            if ".test." not in filename and not {"test", "__tests__", "baml_client"}.intersection(path.parts):
                names.update(HELPER.findall(source))
    audit = Path(__file__).with_name("env-bindings.mjs")
    bun = shutil.which("bun")
    if not bun:
        raise RuntimeError("Bun is required for the source audit")
    result = subprocess.run([bun, "--no-env-file", "--no-install", str(audit)],
                            input=json.dumps(binding_sources), capture_output=True,
                            text=True, check=True, env={}, cwd=audit.parent)
    names.update(json.loads(result.stdout))
    return names


def check_classes(repo=REPO):
    unknown = source_names(repo) - set.union(*CLASSES.values())
    if unknown:
        raise ValueError(f"Unclassified environment names: {sorted(unknown)}")


def validate(root, env):
    # No pass-through paths, ports, URLs, credentials or ambient runtime options.
    allowed = CLASSES["path"]
    if set(env) != allowed:
        raise ValueError(f"Unexpected or missing capture environment names: {sorted(set(env) ^ allowed)}")
    for name, value in env.items():
        path = Path(value)
        if not path.is_absolute() or root not in path.resolve().parents:
            raise ValueError(f"{name} escapes capture root")


def deny_network():
    # Linux libseccomp. Refuse outbound connections and listeners even in native dependencies.
    lib = ctypes.CDLL("libseccomp.so.2")
    lib.seccomp_init.argtypes = [ctypes.c_uint32]
    lib.seccomp_init.restype = ctypes.c_void_p
    lib.seccomp_syscall_resolve_name.argtypes = [ctypes.c_char_p]
    lib.seccomp_rule_add.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int, ctypes.c_uint]
    lib.seccomp_load.argtypes = [ctypes.c_void_p]
    lib.seccomp_release.argtypes = [ctypes.c_void_p]
    ctx = lib.seccomp_init(0x7fff0000)  # SCMP_ACT_ALLOW
    if not ctx:
        raise RuntimeError("seccomp initialization failed")
    try:
        for name in (b"connect", b"bind", b"listen", b"sendto", b"sendmsg", b"sendmmsg", b"io_uring_setup"):
            number = lib.seccomp_syscall_resolve_name(name)
            if number < 0 or lib.seccomp_rule_add(ctx, 0x50000 | errno.EPERM, number, 0):
                raise RuntimeError(f"Cannot restrict {name!r}")
        if lib.seccomp_load(ctx):
            raise RuntimeError("Cannot install capture network filter")
    finally:
        lib.seccomp_release(ctx)


def capture():
    bun = shutil.which("bun")
    if not bun:
        raise RuntimeError("Bun is required")
    with tempfile.TemporaryDirectory(prefix="canvas-read-") as tmp:
        root = Path(tmp).resolve()
        project = root / "workspace"
        boards = project / "canvases"
        env = dict(HOME=root / "home", TMPDIR=root / "tmp", CANVAS_DIR=boards,
                   CLAUDE_PROJECT_DIR=project, CODECAINE_ENV_FILE=root / "empty.env",
                   CODECAINE_ACTION_LOG=root / "actions.sqlite")
        validate(root, env)
        for directory in (env["HOME"], env["TMPDIR"], boards):
            directory.mkdir(parents=True)
        env["CODECAINE_ENV_FILE"].touch()
        # Only regular fixture files can enter the private workspace.
        for source in [REPO / BOARD, *(REPO / RUNS).rglob("*")]:
            if source.is_symlink() or source.resolve() != source:
                raise ValueError(f"Linked fixture: {source}")
            if source.is_file():
                dest = boards / source.name if source == REPO / BOARD else project / "runs" / source.relative_to(REPO / RUNS)
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(source, dest)
                os.utime(dest, (946684800, 946684800))
        for progress in (project / "runs").glob("*/run_progress.json"):
            if json.loads(progress.read_text()).get("status") != "completed":
                raise ValueError("Only completed eval fixtures can be captured")
        module = json.dumps(str(REPO / "tools/guards/read-capture.mjs"))
        entry = f"import {{ capture }} from {module}; await capture(process.cwd())"
        subprocess.run([bun, "--no-env-file", "--no-install", "-e", entry],
                       cwd=project, env=env, preexec_fn=deny_network, check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="only audit source environment names")
    args = parser.parse_args()
    check_classes()
    if not args.check:
        capture()
