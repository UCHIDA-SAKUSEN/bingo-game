"""ビンゴの読み上げ音声を VOICEVOX(ずんだもん)で生成し、public/voice/*.mp3 に書き出す。

使い方(tools/voice で):
    uv run python generate.py            # 全部作り直す
    uv run python generate.py bingo win-  # 名前がこれで始まるものだけ作り直す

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

# 話者(スタイル ID)。0.vvm: ずんだもん・四国めたん / 4.vvm: 玄野武宏・剣崎雌雄
ZUNDAMON = 3
METAN = 2
KURONO = 11
KENZAKI = 21
MODELS = ["0.vvm", "4.vvm"]

# みんなでの掛け声: (話者, 声の高さ, 抑揚, 遅れ ms, 左の音量, 右の音量)
# 高い声(ずんだもん)を真ん中に、中くらい(めたん)と低い声(玄野・剣崎)を左右に散らし、
# 少しずつタイミングをずらして大勢で言っている感じにする
CHORUS = [
    (ZUNDAMON, 0.04, 1.7, 12, 1.0, 1.0),
    (METAN, 0.02, 1.6, 0, 0.95, 0.45),
    (KURONO, 0.0, 1.5, 22, 0.45, 0.95),
    (KENZAKI, 0.0, 1.5, 6, 0.75, 0.65),
]

# 出た数字のまとめ読みの声。src/client/game.ts の READOUT_VOICES とそろえること
# まとめ読みの話す速さ(1.0 が標準)。聞き取りやすいよう少しゆっくりにする
READ_SPEED = 0.85
READOUT_VOICES = {"": ZUNDAMON, "metan/": METAN, "kurono/": KURONO, "kenzaki/": KENZAKI}

LETTERS = {"B": "ビー", "I": "アイ", "N": "エヌ", "G": "ジー", "O": "オー"}
MAX_WINNERS = 30
# 掛け声のテンポと、音の頭の前に置く無音(秒)。src/client/sound.ts の同名の値とそろえること
CHANT_BPM = 150
CHANT_PRE = 0.08
CHANT_BARS = 2
# 「ビーンゴビンゴ！ビンゴービンゴー！」を2小節(8分音符16個)にのせる。
# 1音ずつの長さ(8分音符いくつぶんか)。"、" は句の間の休み
CHANT_TEXT = "ビーンゴビンゴ、ビンゴービンゴー"
CHANT_RHYTHM = [
    1, 1, 1, 1, 1, 1, 1, "、",      # ビ イ ン ゴ ビ ン ゴ！ (8分休符)
    1, 1, 1, 1, 1, 1, 1, 0.75,      # ビ ン ゴ オ ビ ン ゴ オ！
]
# 「ビーンゴビンゴ！」の最後の「ゴ！」は声を張って少し上げる
CHANT_LIFT = {6: 0.25}
# 「ビンゴービンゴー」の音程。それぞれ ビ→ ン→ ゴー↘ (句のいちばん高い音からの差)
CHANT_MELODY = {
    # 下げすぎると高い声(ずんだもん・めたん)の「オー」が弱くなって欠けるので、控えめに下げる
    7: 0.0, 8: 0.0, 9: -0.05, 10: -0.18,    # ビ ン ゴ オ
    11: 0.0, 12: 0.0, 13: -0.05, 14: -0.2,  # ビ ン ゴ オ
}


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
    speaker: int = ZUNDAMON
    flat_tail: bool = False  # 最後の「ゴー」を高いままのばす(叫ぶ声用)


def clips() -> list[Clip]:
    c: list[Clip] = []
    # 抽選結果: 「ビーの12」
    for n in range(1, 76):
        c.append(Clip(f"num-{n}", f"{LETTERS[letter_of(n)]}の{n}", pitch=0.03, intonation=1.15))
    # 司会ボタン「ビンゴ!」: 4人で張り上げる「ビンゴー!」(bingo-part-* を重ねて bingo.mp3 にする)
    for i, (spk, pitch, _inton, *_rest) in enumerate(CHORUS):
        # 1音を長くのばすと声が揺れて欠けるので、「ビンゴー」と「オ」の音を足して同じ高さでのばす
        c.append(Clip(f"bingo-part-{i}", "ビンゴー", pitch=pitch + 0.03, intonation=1.6,
                      stretch=0.6, flat_tail=True, tail=0.05, fmt="part", speaker=spk))
    for k in range(1, MAX_WINNERS + 1):
        c.append(Clip(f"win-{k}", f"{k}人目", stretch=0.6))
    # 回っている間ループで流す掛け声(末尾の無音がループの間になる)
    # 回っている間、音楽(CHANT_BPM)の CHANT_BARS 小節ごとに鳴らす掛け声。
    # リズムは CHANT_RHYTHM。
    # 4人ぶん作って(chant-part-*)、あとで1つの chant.wav に重ねる
    for i, (spk, pitch, inton, *_rest) in enumerate(CHORUS):
        c.append(Clip(f"chant-part-{i}", CHANT_TEXT, pitch=pitch, intonation=inton,
                      beat_bpm=CHANT_BPM, fmt="part", speaker=spk))
    # 出た数字のまとめ読み: 「出た数字は、全部で12個です」「ビー」「3」「12」…「以上です」
    # 読み上げるたびに声をランダムに選ぶので、READOUT_VOICES の4人ぶん作る(ずんだもんは接頭辞なし)
    for prefix, spk in READOUT_VOICES.items():
        for n in range(1, 76):
            c.append(Clip(f"{prefix}total-{n}", f"出た数字は、全部で{n}個です", tail=0.35, speed=READ_SPEED, speaker=spk))
        for letter, kana in LETTERS.items():
            c.append(Clip(f"{prefix}col-{letter}", f"{kana}の列", pitch=0.03, tail=0.25, speed=READ_SPEED, speaker=spk))
        for n in range(1, 76):
            c.append(Clip(f"{prefix}n-{n}", str(n), tail=0.22, speed=READ_SPEED, speaker=spk))
        c.append(Clip(f"{prefix}end", "以上です", speed=READ_SPEED, speaker=spk))
    return c


def steady(q) -> None:
    """息が抜けて途切れないようにする。

    - 無声化される母音(「いち」の「ち」、「です」の「す」など。大文字の母音)を、声を出して読ませる
    - 句の終わりで音程が下がりすぎると、かすれて弱くなるので、低くなりすぎないようにする
    - 伸ばす音のつなぎ目で声が切れないよう、同じ母音が続くところは1つの長い音にする
    """
    # 「オー」のような伸ばす音は「オ」「オ」の2音になり、つなぎ目で声が切れて聞こえるので、1つの長い音にまとめる
    for ap in q.accent_phrases:
        merged = []
        for m in ap.moras:
            p = merged[-1] if merged else None
            if p is not None and m.consonant is None and m.vowel.lower() == p.vowel.lower() and m.vowel.lower() in "aiueo":
                p.vowel_length += m.vowel_length
                p.pitch = max(p.pitch, m.pitch)
                continue
            merged.append(m)
        if len(merged) != len(ap.moras):
            ap.moras = merged
            ap.accent = min(ap.accent, len(merged))
    moras = [m for ap in q.accent_phrases for m in ap.moras]
    voiced = [m.pitch for m in moras if m.pitch > 0]
    if not voiced:
        return
    floor = sum(voiced) / len(voiced) - 0.12
    prev = voiced[0]
    for m in moras:
        if m.vowel in ("A", "I", "U", "E", "O"):
            m.vowel = m.vowel.lower()
        if m.pitch <= 0:
            m.pitch = prev
        m.pitch = max(m.pitch, floor)
        prev = m.pitch


def fit_to_beat(q, bpm: float) -> None:
    """1音(モーラ)ずつ CHANT_RHYTHM の長さにそろえ、全体をちょうど CHANT_BARS 小節にする。"""
    eighth = 60 / bpm / 2
    q.speed_scale = 1.0
    q.pre_phoneme_length = CHANT_PRE
    rhythm = iter(CHANT_RHYTHM)
    used = 0.0
    k = 0
    for ap in q.accent_phrases:
        for m in ap.moras:
            length = eighth * next(rhythm)
            c = min(m.consonant_length or 0.0, length * 0.5) if m.consonant else 0.0
            if m.consonant:
                m.consonant_length = c
            m.vowel_length = length - c
            if m.pitch > 0:
                m.pitch += CHANT_LIFT.get(k, 0.0)
            used += length
            k += 1
        if ap.pause_mora is not None:
            assert next(rhythm) == "、"
            # このバージョンの Python バインディングでは pause_mora が dict で返ってくるので作り直す
            ap.pause_mora = Mora(text="、", consonant=None, consonant_length=None,
                                 vowel="pau", vowel_length=eighth, pitch=0.0)
            used += eighth
    assert next(rhythm, None) is None, "CHANT_RHYTHM の数が音の数と合っていない"
    moras = [m for ap in q.accent_phrases for m in ap.moras]
    top = max(moras[k].pitch for k in CHANT_MELODY)
    for k, d in CHANT_MELODY.items():
        if moras[k].pitch > 0:  # 無声化した音はそのまま
            moras[k].pitch = top + d
    q.post_phoneme_length = CHANT_BARS * 8 * eighth - used


def mix_chorus(tmp: Path, name: str, out: Path, length: float | None = None, loud: bool = False) -> None:
    """4人ぶんの声(<name>-part-*)を、遅れと左右の振り分けをつけて1つのステレオ音声に重ねる。"""
    args = ["ffmpeg", "-y", "-loglevel", "error"]
    chains = []
    for i, (_spk, _p, _int, delay, left, right) in enumerate(CHORUS):
        args += ["-i", str(tmp / f"{name}-part-{i}.wav")]
        chains.append(f"[{i}]adelay={delay}|{delay},pan=stereo|c0={left}*c0|c1={right}*c0[v{i}]")
    inputs = "".join(f"[v{i}]" for i in range(len(CHORUS)))
    graph = ";".join(chains) + f";{inputs}amix=inputs={len(CHORUS)}:normalize=0:duration=longest,volume=0.55"
    if loud:  # 効果音に負けないよう、圧縮して大きくする
        graph += ",acompressor=threshold=-18dB:ratio=4:attack=5:release=80,volume=2.2"
    graph += ",alimiter=limit=0.95"
    if length:
        graph += f",apad,atrim=0:{length:.4f}"
    codec = ["-c:a", "pcm_s16le"] if out.suffix == ".wav" else ["-codec:a", "libmp3lame", "-b:a", "96k"]
    args += ["-filter_complex", graph, *codec, str(out)]
    subprocess.run(args, check=True)


def main() -> None:
    if not VENDOR.exists():
        sys.exit("vendor/voicevox_core がありません。README.md の手順で用意してください。")
    if not shutil.which("ffmpeg"):
        sys.exit("ffmpeg が必要です(brew install ffmpeg)。")

    ort = Onnxruntime.load_once(filename=str(VENDOR / "onnxruntime/lib/libvoicevox_onnxruntime.1.17.3.dylib"))
    synth = Synthesizer(ort, OpenJtalk(str(VENDOR / "dict/open_jtalk_dic_utf_8-1.11")))
    for vvm in MODELS:
        with VoiceModelFile.open(str(VENDOR / "models/vvms" / vvm)) as model:
            synth.load_voice_model(model)

    OUT.mkdir(parents=True, exist_ok=True)
    prefixes = sys.argv[1:]
    all_clips = [c for c in clips() if not prefixes or any(c.name.startswith(p) for p in prefixes)]
    with tempfile.TemporaryDirectory() as tmp:
        for i, clip in enumerate(all_clips, 1):
            q = synth.create_audio_query(clip.text, clip.speaker)
            q.pitch_scale = clip.pitch
            q.intonation_scale = clip.intonation
            q.speed_scale = clip.speed
            q.volume_scale = 1.15
            q.pre_phoneme_length = 0.05
            q.post_phoneme_length = clip.tail
            if clip.beat_bpm:
                fit_to_beat(q, clip.beat_bpm)
            elif clip.fmt == "mp3":
                steady(q)
            if clip.no_pause:
                for ap in q.accent_phrases:
                    ap.pause_mora = None
            if clip.stretch:
                last = q.accent_phrases[-1].moras[-1]
                last.vowel_length = clip.stretch
                if clip.flat_tail:
                    # 「ゴー」をいちばん高い音の近くでのばす(低いと低い声が弱くなって欠ける)
                    ms = q.accent_phrases[-1].moras
                    top = max(m.pitch for m in ms)
                    ms[-2].pitch = ms[-1].pitch = top - 0.05
            data = synth.synthesis(q, clip.speaker)
            if clip.fmt == "part":  # 重ねる前の素材。一時フォルダに置くだけ
                (Path(tmp) / f"{clip.name}.wav").write_bytes(data)
                continue
            if clip.fmt == "wav":
                (OUT / f"{clip.name}.wav").write_bytes(data)
                print(f"\r{i}/{len(all_clips)} {clip.name}      ", end="", flush=True)
                continue
            wav = Path(tmp) / f"{clip.name.replace('/', '_')}.wav"
            wav.write_bytes(data)
            (OUT / f"{clip.name}.mp3").parent.mkdir(parents=True, exist_ok=True)
            subprocess.run(
                ["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav),
                 # 弱いところ(語尾や「オー」)が埋もれないよう軽く圧縮し、どの音声も同じくらいの大きさにそろえる
                 "-af", "acompressor=threshold=-24dB:ratio=3:attack=5:release=120,loudnorm=I=-16:TP=-1.5:LRA=7",
                 "-ar", "24000", "-ac", "1", "-codec:a", "libmp3lame", "-b:a", "64k", str(OUT / f"{clip.name}.mp3")],
                check=True,
            )
            print(f"\r{i}/{len(all_clips)} {clip.name}      ", end="", flush=True)
        if any(c.name.startswith("chant-part-") for c in all_clips):
            # CHANT_BARS 小節 + 頭の無音ちょうどの長さにそろえる
            mix_chorus(Path(tmp), "chant", OUT / "chant.wav",
                       length=60 / CHANT_BPM * 4 * CHANT_BARS + CHANT_PRE)
        if any(c.name.startswith("bingo-part-") for c in all_clips):
            mix_chorus(Path(tmp), "bingo", OUT / "bingo.mp3", loud=True)
    print(f"\n{len(all_clips)} 個の音声を {OUT} に書き出しました")


if __name__ == "__main__":
    main()
