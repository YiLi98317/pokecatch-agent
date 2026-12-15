#!/usr/bin/env python3
"""Package the extension in a folder that Chrome can load unpacked."""

import argparse
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parent.parent
EXTENSION = ROOT / "extension"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=ROOT / "releases")
    parser.add_argument("--expected-tag", help="Require a tag matching v<manifest version>")
    args = parser.parse_args()

    manifest = json.loads((EXTENSION / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]
    if args.expected_tag and args.expected_tag != f"v{version}":
        parser.error(f"Release tag {args.expected_tag!r} must match manifest version v{version}")

    references = [manifest["background"]["service_worker"], manifest["side_panel"]["default_path"]]
    for entry in manifest.get("content_scripts", []):
        references.extend(entry.get("js", []))
        references.extend(entry.get("css", []))
    for reference in references:
        if not (EXTENSION / reference).is_file():
            parser.error(f"Missing manifest file: {reference}")

    files = []
    for path in sorted(EXTENSION.rglob("*")):
        relative = path.relative_to(EXTENSION)
        if any(part.startswith(".") for part in relative.parts):
            continue
        if path.is_symlink():
            parser.error(f"Cannot package symbolic link: {relative}")
        if path.is_file():
            files.append((path, relative))

    args.output_dir.mkdir(parents=True, exist_ok=True)
    output = args.output_dir.resolve() / f"pokecatch-helper-{version}-unpacked.zip"
    with ZipFile(output, "w", ZIP_DEFLATED) as archive:
        for path, relative in files:
            archive.write(path, (Path("pokecatch-helper") / relative).as_posix())
    print(output)


if __name__ == "__main__":
    main()
