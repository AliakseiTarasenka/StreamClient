"""Development automation rejects drift and preserves local configuration."""

from pathlib import Path
import shutil
import sys
import tomllib

import pytest

from scripts.bootstrap import initialize_env
from scripts.check_dependencies import synchronize


@pytest.fixture
def dependency_project(tmp_path, monkeypatch):
    """Exercise the real uv export offline against an isolated project copy."""
    root = Path(__file__).resolve().parents[2]
    for name in ("pyproject.toml", "uv.lock", "requirements.txt", ".pre-commit-config.yaml"):
        shutil.copyfile(root / name, tmp_path / name)
    monkeypatch.setenv("UV_OFFLINE", "1")
    monkeypatch.setenv("UV_PYTHON", sys.executable)
    return tmp_path


def project_contents(root):
    return {path.name: path.read_bytes() for path in root.iterdir() if path.is_file()}


def test_dependency_check_accepts_synchronized_files_without_writing(dependency_project):
    before = project_contents(dependency_project)
    assert synchronize(dependency_project) == 0
    assert project_contents(dependency_project) == before


def test_dependency_check_rejects_and_export_repairs_requirements_drift(dependency_project, capsys):
    requirements = dependency_project / "requirements.txt"
    requirements.write_text("httpx==0.0.0\n", encoding="utf-8")
    before = project_contents(dependency_project)

    assert synchronize(dependency_project) == 1
    assert "make deps-export" in capsys.readouterr().err
    assert project_contents(dependency_project) == before

    assert synchronize(dependency_project, write=True) == 0
    assert synchronize(dependency_project) == 0
    after = project_contents(dependency_project)
    assert after.pop("requirements.txt") != before.pop("requirements.txt")
    assert after == before


@pytest.mark.parametrize("name", ["black", "flake8"])
def test_dependency_check_rejects_stale_hook_pins(dependency_project, capsys, name):
    lock = tomllib.loads((dependency_project / "uv.lock").read_text(encoding="utf-8"))
    version = next(package["version"] for package in lock["package"] if package["name"] == name)
    config = dependency_project / ".pre-commit-config.yaml"
    config.write_text(
        config.read_text(encoding="utf-8").replace(f"{name}=={version}", f"{name}==0.0.0"),
        encoding="utf-8",
    )
    before = project_contents(dependency_project)

    assert synchronize(dependency_project) == 1
    assert f"{name}=={version}" in capsys.readouterr().err
    assert project_contents(dependency_project) == before


@pytest.mark.parametrize("write", [False, True])
def test_stale_lock_fails_without_modifying_dependency_files(dependency_project, write):
    project = dependency_project / "pyproject.toml"
    original = project.read_text(encoding="utf-8")
    dependencies = tomllib.loads(original)["dependency-groups"]["dev"]
    mypy = next(dependency for dependency in dependencies if dependency.startswith("mypy=="))
    project.write_text(
        original.replace(mypy, "mypy==0.0.0"),
        encoding="utf-8",
    )
    before = project_contents(dependency_project)

    assert synchronize(dependency_project, write=write) != 0
    assert project_contents(dependency_project) == before


def test_bootstrap_creates_configuration_once_and_preserves_local_edits(tmp_path):
    example = tmp_path / ".env.example"
    example.write_bytes(b"OUTPUT_PATH=output\n")
    assert initialize_env(tmp_path)
    assert (tmp_path / ".env").read_bytes() == example.read_bytes()

    (tmp_path / ".env").write_bytes(b"OUTPUT_PATH=operator-output\n")
    assert not initialize_env(tmp_path)
    assert (tmp_path / ".env").read_bytes() == b"OUTPUT_PATH=operator-output\n"


def test_bootstrap_preserves_a_dangling_configuration_symlink(tmp_path):
    (tmp_path / ".env.example").write_bytes(b"OUTPUT_PATH=output\n")
    target = tmp_path / "operator.env"
    (tmp_path / ".env").symlink_to(target)

    assert not initialize_env(tmp_path)
    assert (tmp_path / ".env").is_symlink()
    assert not target.exists()
