"""Pack the downstream copy of ipa-dict's en_US.txt for local lookup."""

from collections import defaultdict
from gzip import compress
from pathlib import Path
import re
from shutil import copyfile
import sys


def build(source: Path, target: Path) -> None:
    shards: dict[str, dict[str, str]] = defaultdict(dict)
    for line in (source / "en_US.txt").read_text(encoding="utf-8").splitlines():
        spelling, separator, ipa = line.partition("\t")
        word = spelling.lower().replace("’", "'")
        if separator and ipa.strip() and re.fullmatch("[a-z][a-z'-]*", word):
            shards[word[0]].setdefault(word, ipa.strip())

    target.mkdir(parents=True, exist_ok=True)
    for letter, words in sorted(shards.items()):
        data = "\n".join(f"{word}\t{ipa}" for word, ipa in sorted(words.items()))
        (target / f"en-{letter}.tsv.gz").write_bytes(compress(data.encode(), mtime=0))
    for license_name in ("LICENSE-ipa-dict", "LICENSE-cmudict"):
        copyfile(source / license_name, target / license_name)
    commit = (source / "commit.txt").read_text(encoding="ascii").strip()
    if not re.fullmatch("[a-f0-9]{40}", commit):
        raise ValueError("Invalid ipa-dict source version")
    (target / "SOURCE.txt").write_text(
        f"ipa-dict General American English, data/en_US.txt\n"
        f"https://github.com/open-dict-data/ipa-dict/tree/{commit}\n"
        "Source credits: dohliam and ipa-dict contributors, lingz/cmudict-ipa, kylebgorman/syllabify,\n"
        "and Carnegie Mellon University. Source license notices are included in this directory.\n"
        "The extension stores lowercase spellings in separate gzip-compressed TSV files.\n",
        encoding="utf-8",
    )
    print(f"{sum(map(len, shards.values()))} entries across {len(shards)} shards")


if __name__ == "__main__":
    build(Path(sys.argv[1]), Path(__file__).resolve().parents[1] / "public" / "pronunciation")
