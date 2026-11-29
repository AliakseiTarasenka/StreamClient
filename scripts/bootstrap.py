"""Initialize local configuration without replacing an existing .env file."""

import os
from pathlib import Path


def initialize_env(root: Path) -> bool:
    """Copy the example once, preserving existing files and symlinks."""
    destination = root / ".env"
    if os.path.lexists(destination):
        return False
    example = (root / ".env.example").read_bytes()
    try:
        with destination.open("xb") as config:
            config.write(example)
    except FileExistsError:
        # Another process created the configuration after the initial check.
        return False
    return True


def main() -> None:
    """Initialize configuration in the repository containing this script."""
    if initialize_env(Path(__file__).resolve().parents[1]):
        print("Created .env from .env.example.")
    else:
        print("Existing .env preserved.")


if __name__ == "__main__":
    main()
