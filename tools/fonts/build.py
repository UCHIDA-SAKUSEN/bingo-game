"""画面で使う文字だけを抜き出した小さなフォント(woff2)を public/fonts に作る。

Google Fonts から読み込むと、日本語フォントは数百個のファイルに分かれていて、
オフラインで使えるようにまとめて保存するのが難しい。そこで、アプリの画面に出てくる文字だけを
抜き出して同梱する。画面の文言を変えたら、もう一度実行すること:

    uv run python build.py

フォントは google/fonts の決まったコミットから取得し、CHECKSUMS.txt の SHA-256 と照合する。
ライセンスはどちらも SIL Open Font License 1.1(public/fonts/OFL.txt)。
"""

import hashlib
import re
import sys
import urllib.request
from pathlib import Path

from fontTools import subset

ROOT = Path(__file__).resolve().parents[2]
VENDOR = Path(__file__).with_name("vendor")
OUT = ROOT / "public" / "fonts"
CHECKSUMS = Path(__file__).with_name("CHECKSUMS.txt")

# google/fonts の取得元(コミットを固定する)
COMMIT = "97b86ff6f36da243cc5de16185f9e82eebec2970"
BASE = f"https://raw.githubusercontent.com/google/fonts/{COMMIT}/ofl"
SOURCES = {
    "MPLUSRounded1c-Medium.ttf": f"{BASE}/mplusrounded1c/MPLUSRounded1c-Medium.ttf",
    "MPLUSRounded1c-ExtraBold.ttf": f"{BASE}/mplusrounded1c/MPLUSRounded1c-ExtraBold.ttf",
    "MPLUSRounded1c-Black.ttf": f"{BASE}/mplusrounded1c/MPLUSRounded1c-Black.ttf",
    "Bungee-Regular.ttf": f"{BASE}/bungee/Bungee-Regular.ttf",
    "OFL.txt": f"{BASE}/bungee/OFL.txt",
}
# 作るフォント: (元ファイル, 出力名, 英字だけか)
FONTS = [
    ("MPLUSRounded1c-Medium.ttf", "mplus-rounded-500.woff2", False),
    ("MPLUSRounded1c-ExtraBold.ttf", "mplus-rounded-800.woff2", False),
    ("MPLUSRounded1c-Black.ttf", "mplus-rounded-900.woff2", False),
    ("Bungee-Regular.ttf", "bungee.woff2", True),  # 数字と BINGO などの英字だけに使う
]


def sha256(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def fetch() -> None:
    """フォントを取得し、SHA-256 を照合する(初回は CHECKSUMS.txt に記録する)"""
    VENDOR.mkdir(exist_ok=True)
    known = {}
    if CHECKSUMS.exists():
        for line in CHECKSUMS.read_text().splitlines():
            if line.strip() and not line.startswith("#"):
                h, name = line.split()
                known[name] = h
    for name, url in SOURCES.items():
        dst = VENDOR / name
        if not dst.exists():
            print(f"取得: {url}")
            urllib.request.urlretrieve(url, dst)
        h = sha256(dst)
        if name in known and known[name] != h:
            sys.exit(f"SHA-256 が一致しません: {name}\n  期待 {known[name]}\n  実際 {h}")
        known[name] = h
    lines = [f"# google/fonts@{COMMIT} から取得したファイルの SHA-256"]
    lines += [f"{known[n]}  {n}" for n in SOURCES]
    CHECKSUMS.write_text("\n".join(lines) + "\n")


def used_chars() -> str:
    """アプリの画面に出てくる可能性のある文字(ソース中の文字 + 英数字記号すべて)"""
    chars = set(chr(c) for c in range(0x20, 0x7F))
    chars |= set("…・、。「」（）！？　ー〜")
    files = list((ROOT / "src" / "client").rglob("*.ts*")) + [ROOT / "index.html"]
    for f in files:
        if f.name.endswith(".test.ts"):
            continue
        text = f.read_text(encoding="utf-8")
        # コメントの文字まで入れても数 KB 増えるだけなので、ソースの非 ASCII 文字をすべて含める
        chars |= set(re.findall(r"[^\x00-\x7f]", text))
    return "".join(sorted(chars))


def build() -> None:
    fetch()
    OUT.mkdir(parents=True, exist_ok=True)
    text = used_chars()
    ascii_only = "".join(chr(c) for c in range(0x20, 0x7F))
    for src, out, latin in FONTS:
        opts = subset.Options()
        opts.flavor = "woff2"
        opts.layout_features = ["*"]
        opts.name_IDs = ["*"]
        opts.notdef_outline = True
        font = subset.load_font(str(VENDOR / src), opts)
        sub = subset.Subsetter(opts)
        sub.populate(text=ascii_only if latin else text)
        sub.subset(font)
        subset.save_font(font, str(OUT / out), opts)
        print(f"{out}: {(OUT / out).stat().st_size // 1024} KB")
    (OUT / "OFL.txt").write_text(
        "M PLUS Rounded 1c: Copyright 2016 The Rounded M+ Project Authors.\n"
        "(Bungee の著作権表示は下の本文の先頭にある。どちらも文字を抜き出したサブセット)\n\n"
        + (VENDOR / "OFL.txt").read_text(encoding="utf-8")
    )
    print(f"文字数: {len(text)}")


if __name__ == "__main__":
    build()
