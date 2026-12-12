"""ビンゴの読み上げ音声を VOICEVOX(ずんだもん)で生成し、public/voice/*.mp3 に書き出す。

使い方(tools/voice で):
    uv run python generate.py            # 全部作り直す
    uv run python generate.py reach win-  # 名前がこれで始まるものだけ作り直す

事前に README.md の手順で vendor/ に VOICEVOX CORE 一式を用意しておくこと。
生成した音声の利用には「VOICEVOX:ずんだもん」のクレジット表記が必要。
"""

from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

from voicevox_core import Mora
from voicevox_core.blocking import Onnxruntime, OpenJtalk, Synthesizer, VoiceModelFile

HERE = Path(__file__).resolve().parent
VENDOR = HERE / "vendor" / "voicevox_core"
OUT = HERE.parent.parent / "public" / "voice"

# ずんだもん(0.vvm): ノーマル=3, あまあま=1
ZUNDAMON = 3

LETTERS = {"B": "ビー", "I": "アイ", "N": "エヌ", "G": "ジー", "O": "オー"}
MAX_WINNERS = 30
# 掛け声のテンポと、音の頭の前に置く無音(秒)。src/client/sound.ts の同名の値とそろえること
CHANT_BPM = 140
CHANT_PRE = 0.08


def letter_of(n: int) -> str:
    return "BINGO"[(n - 1) // 15]


@dataclass
class Clip:
    name: str
    text: str
    pitch: float = 0.0  # pitch_scale(0 が標準。+0.1 で少し高い)
    intonation: float = 1.0  # 抑揚
    speed: float = 1.0
    stretch: float = 0.0  # 最後の母音を何秒にのばすか(0 ならそのまま)
    tail: float = 0.1  # 末尾の無音(秒)。つなげて再生するものは短く
    no_pause: bool = False  # 読点などで入る句と句の間の無音をなくす
    beat_bpm: float = 0.0  # 指定すると、1音ずつ8分音符の長さにそろえる(音楽に合わせる掛け声用)
    fmt: str = "mp3"  # 音楽と同期させるものは、再生の頭にずれが出ない wav にする


def clips() -> list[Clip]:
    c: list[Clip] = []
    # 抽選結果: 「ビーの12」
    for n in range(1, 76):
        c.append(Clip(f"num-{n}", f"{LETTERS[letter_of(n)]}の{n}", pitch=0.03, intonation=1.15))
    # 司会ボタン: 声の高さは普通のまま、語尾だけのばす
    c.append(Clip("reach", "リーチ", stretch=1.1))
    c.append(Clip("bingo", "ビンゴ", stretch=1.1, tail=0.05))
    for k in range(1, MAX_WINNERS + 1):
        c.append(Clip(f"win-{k}", f"{k}人目", stretch=0.6))
    # 回っている間ループで流す掛け声(末尾の無音がループの間になる)
    # 回っている間、音楽(CHANT_BPM)の毎小節の頭で鳴らす掛け声。
    # 「ビ・ン・ゴ・(休)・ビ・ン・ゴー」を8分音符にそろえて、ちょうど1小節にする。
    c.append(Clip("chant", "ビンゴ、ビンゴー", pitch=0.04, intonation=1.7,
                  beat_bpm=CHANT_BPM, fmt="wav"))
    # 出た数字のまとめ読み: 「出た数字は、全部で12個です」「ビー」「3」「12」…「以上です」
    for n in range(1, 76):
        c.append(Clip(f"total-{n}", f"出た数字は、全部で{n}個です", tail=0.25))
    for letter, kana in LETTERS.items():
        c.append(Clip(f"col-{letter}", kana, pitch=0.03, tail=0.15))
    for n in range(1, 76):
        c.append(Clip(f"n-{n}", str(n), tail=0.12))
    c.append(Clip("end", "以上です"))
    return c


def fit_to_beat(q, bpm: float) -> None:
    """1音(モーラ)ずつ8分音符の長さにそろえ、全体をちょうど1小節(8分音符8つ)にする。

    最後の音はのばして小節の 7/10 までにし、残りを次の小節の頭までの息つぎにする。
    """
    eighth = 60 / bpm / 2
    q.speed_scale = 1.0
    q.pre_phoneme_length = CHANT_PRE
    moras = [m for ap in q.accent_phrases for m in ap.moras]
    used = 0.0
    for ap in q.accent_phrases:
        for m in ap.moras:
            length = eighth * (0.7 if m is moras[-1] else 1.0)
            c = min(m.consonant_length or 0.0, length * 0.5) if m.consonant else 0.0
            if m.consonant:
                m.consonant_length = c
            m.vowel_length = length - c
            used += length
        if ap.pause_mora is not None:  # 読点の休み = 8分休符
            # このバージョンの Python バインディングでは pause_mora が dict で返ってくるので作り直す
            ap.pause_mora = Mora(text="、", consonant=None, consonant_length=None,
                                 vowel="pau", vowel_length=eighth, pitch=0.0)
            used += eighth
    q.post_phoneme_length = 8 * eighth - used


def main() -> None:
    if not VENDOR.exists():
        sys.exit("vendor/voicevox_core がありません。README.md の手順で用意してください。")
    if not shutil.which("ffmpeg"):
        sys.exit("ffmpeg が必要です(brew install ffmpeg)。")

    ort = Onnxruntime.load_once(filename=str(VENDOR / "onnxruntime/lib/libvoicevox_onnxruntime.1.17.3.dylib"))
    synth = Synthesizer(ort, OpenJtalk(str(VENDOR / "dict/open_jtalk_dic_utf_8-1.11")))
    with VoiceModelFile.open(str(VENDOR / "models/vvms/0.vvm")) as model:
        synth.load_voice_model(model)

    OUT.mkdir(parents=True, exist_ok=True)
    prefixes = sys.argv[1:]
    all_clips = [c for c in clips() if not prefixes or any(c.name.startswith(p) for p in prefixes)]
    with tempfile.TemporaryDirectory() as tmp:
        for i, clip in enumerate(all_clips, 1):
            q = synth.create_audio_query(clip.text, ZUNDAMON)
            q.pitch_scale = clip.pitch
            q.intonation_scale = clip.intonation
            q.speed_scale = clip.speed
            q.volume_scale = 1.15
            q.pre_phoneme_length = 0.05
            q.post_phoneme_length = clip.tail
            if clip.beat_bpm:
                fit_to_beat(q, clip.beat_bpm)
            if clip.no_pause:
                for ap in q.accent_phrases:
                    ap.pause_mora = None
            if clip.stretch:
                last = q.accent_phrases[-1].moras[-1]
                last.vowel_length = clip.stretch
            data = synth.synthesis(q, ZUNDAMON)
            if clip.fmt == "wav":
                (OUT / f"{clip.name}.wav").write_bytes(data)
                print(f"\r{i}/{len(all_clips)} {clip.name}      ", end="", flush=True)
                continue
            wav = Path(tmp) / f"{clip.name}.wav"
            wav.write_bytes(data)
            subprocess.run(
                ["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav),
                 "-ac", "1", "-codec:a", "libmp3lame", "-b:a", "64k", str(OUT / f"{clip.name}.mp3")],
                check=True,
            )
            print(f"\r{i}/{len(all_clips)} {clip.name}      ", end="", flush=True)
    print(f"\n{len(all_clips)} 個の音声を {OUT} に書き出しました")


if __name__ == "__main__":
    main()
