import ast
import json
import os
import re
import sys
from pathlib import Path
from typing import Any, Dict, List


SKIP_DIRS = {
    "node_modules",
    "dist",
    ".git",
    ".gmp_cache",
    "__pycache__",
    ".vite",
    ".next",
    "coverage",
}

PLACEHOLDER_PATTERNS = (
    "your_",
    "_here",
    "placeholder",
    "replace_with",
    "changeme",
    "example",
)


def is_placeholder_or_empty(val: str | None) -> bool:
    if not val:
        return True
    cleaned = val.strip()
    if len(cleaned) < 8:
        return True
    lower = cleaned.lower()
    return any(pat in lower for pat in PLACEHOLDER_PATTERNS)


def find_env_key_line(root: Path, key_name: str) -> Dict[str, Any]:
    for candidate in (".env", ".env.example"):
        env_path = root / candidate
        if env_path.is_file():
            try:
                lines = env_path.read_text(encoding="utf-8", errors="replace").splitlines()
                for idx, line in enumerate(lines, start=1):
                    stripped = line.strip()
                    if stripped.startswith("#") or "=" not in stripped:
                        continue
                    k = stripped.split("=", 1)[0].strip()
                    if k == key_name:
                        return {"file": candidate, "line": idx}
            except OSError:
                pass
    return {"file": ".env.example", "line": 1}


def scan_project(root_dir: str, env_overrides: Dict[str, bool] | None = None) -> Dict[str, Any]:
    root = Path(root_dir).resolve()
    env_overrides = env_overrides or {}
    issues: List[Dict[str, Any]] = []
    scanned_files: List[str] = []

    py_files_checked = 0
    json_files_checked = 0
    source_files_checked = 0

    if not root.exists() or not root.is_dir():
        return {
            "ok": False,
            "error": f"Project root does not exist: {root_dir}",
            "issues": [
                {
                    "id": "root-missing",
                    "severity": "critical",
                    "category": "filesystem",
                    "file": str(root_dir),
                    "line": 1,
                    "message": "Project root directory not accessible",
                }
            ],
            "scannedFiles": [],
            "scannedFilesCount": 0,
        }

    # Walk real workspace files using os.walk
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
        rel_dir = Path(dirpath).relative_to(root)

        # Skip heavy static binary asset trees
        if rel_dir.parts[:2] == ("public", "assets"):
            continue

        for filename in sorted(filenames):
            full_path = Path(dirpath) / filename
            rel_path = full_path.relative_to(root).as_posix()

            # Check Python files with ast.parse()
            if filename.endswith(".py"):
                scanned_files.append(rel_path)
                py_files_checked += 1
                try:
                    content = full_path.read_text(encoding="utf-8")
                    ast.parse(content, filename=rel_path)
                except SyntaxError as exc:
                    issues.append(
                        {
                            "id": f"py-ast-{rel_path}:{exc.lineno or 1}",
                            "severity": "critical",
                            "category": "python_ast_syntax",
                            "file": rel_path,
                            "line": exc.lineno or 1,
                            "column": exc.offset or 1,
                            "message": f"Python AST SyntaxError: {exc.msg}",
                            "detail": (exc.text or "").strip(),
                        }
                    )
                except Exception as exc:
                    issues.append(
                        {
                            "id": f"py-read-{rel_path}",
                            "severity": "high",
                            "category": "filesystem",
                            "file": rel_path,
                            "line": 1,
                            "message": f"Unable to inspect Python file: {exc}",
                        }
                    )
                continue

            # Check key JSON config files with json.loads()
            if filename in {
                "package.json",
                "tsconfig.json",
                "metadata.json",
                "firebase-applet-config.json",
                "firebase-blueprint.json",
            } and rel_dir == Path("."):
                scanned_files.append(rel_path)
                json_files_checked += 1
                try:
                    raw = full_path.read_text(encoding="utf-8")
                    parsed = json.loads(raw)
                    if filename == "package.json" and isinstance(parsed, dict):
                        if "dependencies" not in parsed or not isinstance(parsed["dependencies"], dict):
                            issues.append(
                                {
                                    "id": "pkg-missing-deps",
                                    "severity": "high",
                                    "category": "config_integrity",
                                    "file": rel_path,
                                    "line": 1,
                                    "message": "package.json is missing a valid 'dependencies' object",
                                }
                            )
                except json.JSONDecodeError as exc:
                    issues.append(
                        {
                            "id": f"json-syntax-{rel_path}:{exc.lineno}",
                            "severity": "critical",
                            "category": "json_syntax",
                            "file": rel_path,
                            "line": exc.lineno,
                            "column": exc.colno,
                            "message": f"JSON SyntaxError: {exc.msg}",
                        }
                    )
                except Exception as exc:
                    issues.append(
                        {
                            "id": f"json-read-{rel_path}",
                            "severity": "high",
                            "category": "filesystem",
                            "file": rel_path,
                            "line": 1,
                            "message": f"Unable to read config file: {exc}",
                        }
                    )
                continue

            # Check requirements.txt if present in root
            if filename == "requirements.txt" and rel_dir == Path("."):
                scanned_files.append(rel_path)
                try:
                    req_lines = full_path.read_text(encoding="utf-8").splitlines()
                    for idx, line in enumerate(req_lines, start=1):
                        stripped = line.strip()
                        if not stripped or stripped.startswith("#") or stripped.startswith("-"):
                            continue
                        if not re.match(r"^[A-Za-z0-9._\-\[\]]+", stripped):
                            issues.append(
                                {
                                    "id": f"req-invalid-{idx}",
                                    "severity": "medium",
                                    "category": "config_integrity",
                                    "file": rel_path,
                                    "line": idx,
                                    "message": f"Invalid requirement specification: {stripped[:80]}",
                                }
                            )
                except Exception as exc:
                    issues.append(
                        {
                            "id": "req-read-err",
                            "severity": "high",
                            "category": "filesystem",
                            "file": rel_path,
                            "line": 1,
                            "message": f"Unable to read requirements.txt: {exc}",
                        }
                    )
                continue

            # Track TypeScript/TSX/JS/HTML source files and check for merge conflict markers
            if filename.endswith((".ts", ".tsx", ".js", ".jsx")) or (
                filename in {"index.html", ".env.example", "app.py"} and rel_dir == Path(".")
            ):
                scanned_files.append(rel_path)
                source_files_checked += 1
                try:
                    text = full_path.read_text(encoding="utf-8", errors="replace")
                    for idx, line in enumerate(text.splitlines(), start=1):
                        if line.startswith(("<<<<<<< ", ">>>>>>> ")) or line.strip() == "=======":
                            issues.append(
                                {
                                    "id": f"conflict-{rel_path}:{idx}",
                                    "severity": "critical",
                                    "category": "merge_conflict",
                                    "file": rel_path,
                                    "line": idx,
                                    "message": "Unresolved git merge conflict marker detected",
                                    "detail": line.strip()[:120],
                                }
                            )
                except Exception as exc:
                    issues.append(
                        {
                            "id": f"src-read-{rel_path}",
                            "severity": "high",
                            "category": "filesystem",
                            "file": rel_path,
                            "line": 1,
                            "message": f"Unable to read source file: {exc}",
                        }
                    )

    # Check required environment variables (never expose raw secret values)
    gemini_env_ok = not is_placeholder_or_empty(os.environ.get("GEMINI_API_KEY"))
    groq_env_ok = not is_placeholder_or_empty(os.environ.get("GROQ_API_KEY"))
    nvidia_env_ok = not is_placeholder_or_empty(os.environ.get("NVIDIA_API_KEY"))
    tavily_env_ok = not is_placeholder_or_empty(os.environ.get("TAVILY_API_KEY"))

    gemini_custom_ok = bool(env_overrides.get("geminiCustomConfigured", False))
    groq_custom_ok = bool(env_overrides.get("groqCustomConfigured", False))

    gemini_ok = gemini_env_ok or gemini_custom_ok
    groq_ok = groq_env_ok or groq_custom_ok
    tavily_ok = tavily_env_ok

    env_status = {
        "GEMINI_API_KEY": {
            "configured": gemini_ok,
            "source": "env" if gemini_env_ok else ("custom_header" if gemini_custom_ok else "missing"),
        },
        "GROQ_API_KEY": {
            "configured": groq_ok,
            "source": "env" if groq_env_ok else ("custom_header" if groq_custom_ok else "missing"),
        },
        "NVIDIA_API_KEY": {
            "configured": nvidia_env_ok,
            "source": "env" if nvidia_env_ok else "missing",
        },
        "TAVILY_API_KEY": {
            "configured": tavily_ok,
            "source": "env" if tavily_env_ok else "missing",
        },
    }

    if not gemini_ok:
        loc = find_env_key_line(root, "GEMINI_API_KEY")
        issues.append(
            {
                "id": "env-missing-GEMINI_API_KEY",
                "severity": "high",
                "category": "missing_env",
                "file": loc["file"],
                "line": loc["line"],
                "message": "GEMINI_API_KEY is missing or set to a placeholder value",
                "detail": "Gemini multimodal & Live WebSocket features require GEMINI_API_KEY",
            }
        )

    if not groq_ok:
        loc = find_env_key_line(root, "GROQ_API_KEY")
        issues.append(
            {
                "id": "env-missing-GROQ_API_KEY",
                "severity": "high",
                "category": "missing_env",
                "file": loc["file"],
                "line": loc["line"],
                "message": "GROQ_API_KEY is missing or set to a placeholder value",
                "detail": "Groq GPT-OSS 120B/20B, Qwen & Llama Prompt Guard routes require GROQ_API_KEY",
            }
        )

    if not tavily_ok:
        loc = find_env_key_line(root, "TAVILY_API_KEY")
        issues.append(
            {
                "id": "env-missing-TAVILY_API_KEY",
                "severity": "warning",
                "category": "missing_env",
                "file": loc["file"],
                "line": loc["line"],
                "message": "TAVILY_API_KEY is missing or set to a placeholder value",
                "detail": "Tavily real-time web search grounding falls back when TAVILY_API_KEY is unset",
            }
        )

    return {
        "ok": True,
        "rootDir": str(root),
        "scannedFilesCount": len(scanned_files),
        "scannedFiles": scanned_files,
        "stats": {
            "pythonFilesChecked": py_files_checked,
            "jsonFilesChecked": json_files_checked,
            "sourceFilesChecked": source_files_checked,
        },
        "envStatus": env_status,
        "issues": issues,
    }


def main() -> None:
    try:
        raw_input = sys.stdin.read().strip()
        payload = json.loads(raw_input) if raw_input else {}
        root_dir = payload.get("rootDir") or os.getcwd()
        env_overrides = payload.get("envOverrides") or {}
        result = scan_project(root_dir, env_overrides)
        print(json.dumps(result))
    except Exception as exc:
        print(
            json.dumps(
                {
                    "ok": False,
                    "error": str(exc),
                    "issues": [
                        {
                            "id": "scanner-exception",
                            "severity": "critical",
                            "category": "scanner_runtime",
                            "file": "python/diagnostics_scanner.py",
                            "line": 1,
                            "message": f"Python diagnostic scanner exception: {exc}",
                        }
                    ],
                    "scannedFiles": [],
                    "scannedFilesCount": 0,
                }
            )
        )


if __name__ == "__main__":
    main()
