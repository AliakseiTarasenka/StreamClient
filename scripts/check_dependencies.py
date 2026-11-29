"""Verify the lockfile, requirements export, and isolated lint hook versions."""

import argparse
import difflib
from pathlib import Path
import subprocess
import sys
import tomllib
from typing import Any

import yaml


EXPORT_COMMAND = [
    "uv",
    "export",
    "--locked",
    "--group",
    "dev",
    "--no-hashes",
    "--no-annotate",
    "--no-header",
    "--no-emit-project",
]


def _hook_errors(root: Path) -> list[str]:
    """Require each local lint hook to install its exact locked version."""
    lock = tomllib.loads((root / "uv.lock").read_text(encoding="utf-8"))
    config: Any = yaml.safe_load((root / ".pre-commit-config.yaml").read_text(encoding="utf-8"))
    packages = {package["name"]: package["version"] for package in lock["package"]}
    errors = []
    for name in ("black", "flake8"):
        version = packages.get(name)
        if not version:
            errors.append(f"No locked version found for {name}.")
            continue
        expected = f"{name}=={version}"
        hooks = [
            hook
            for repo in config.get("repos", [])
            if repo.get("repo") == "local"
            for hook in repo.get("hooks", [])
            if hook.get("id") == name
        ]
        pins = (
            [
                dependency
                for dependency in hooks[0].get("additional_dependencies", [])
                if dependency.lower().replace("_", "-").startswith(name)
            ]
            if len(hooks) == 1
            else []
        )
        if pins != [expected]:
            errors.append(f"The {name} hook must specify {expected} in additional_dependencies.")
    return errors


def synchronize(root: Path, write: bool = False) -> int:
    """Compare the locked export and hook pins; only write on explicit request."""
    root = Path(root)
    try:
        result = subprocess.run(
            EXPORT_COMMAND, cwd=root, capture_output=True, text=True, check=False
        )
        if result.returncode:
            print(result.stderr or "uv export failed.", file=sys.stderr, end="")
            return result.returncode
        errors = _hook_errors(root)
        if errors:
            print("\n".join(errors), file=sys.stderr)
            return 1
        requirements = root / "requirements.txt"
        current = requirements.read_text(encoding="utf-8") if requirements.exists() else ""
        if current != result.stdout:
            if write:
                requirements.write_text(result.stdout, encoding="utf-8")
                print("Updated requirements.txt from uv.lock.")
            else:
                diff = difflib.unified_diff(
                    current.splitlines(keepends=True),
                    result.stdout.splitlines(keepends=True),
                    fromfile="requirements.txt",
                    tofile="uv export",
                )
                print(
                    "requirements.txt differs from uv.lock; run make deps-export.", file=sys.stderr
                )
                sys.stderr.writelines(diff)
                return 1
        print("Dependency export and hook pins match uv.lock.")
        return 0
    except (OSError, ValueError, KeyError, TypeError, yaml.YAMLError) as error:
        print(f"Dependency check failed: {error}", file=sys.stderr)
        return 1


def main() -> int:
    """Run from any directory using the repository containing this script."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="Update requirements.txt")
    args = parser.parse_args()
    return synchronize(Path(__file__).resolve().parents[1], write=args.write)


if __name__ == "__main__":
    sys.exit(main())
