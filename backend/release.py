import json
import os
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).parent
RELEASE = ROOT / "release.json"


def release_info(updated_at):
    date = updated_at.astimezone(timezone.utc)
    return {
        "version": date.strftime("%Y.%m.%d.%H%M%S"),
        "updated_at": date.isoformat(timespec="seconds"),
    }


def installed_release():
    if RELEASE.is_file():
        return json.loads(RELEASE.read_text(encoding="utf-8"))
    # Native installs derive a stable timestamp from the installed application files.
    latest = max(path.stat().st_mtime for path in ROOT.glob("*.py"))
    return release_info(datetime.fromtimestamp(latest, timezone.utc))


if __name__ == "__main__":
    supplied = os.environ.get("KH_UPDATED_AT")
    updated_at = datetime.fromisoformat(supplied) if supplied else datetime.now(timezone.utc)
    RELEASE.write_text(json.dumps(release_info(updated_at)) + "\n", encoding="utf-8")
