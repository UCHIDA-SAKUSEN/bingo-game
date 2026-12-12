# 読み上げ音声の生成 (VOICEVOX)

サイトで流す声(`public/voice/*.mp3`)は、ここで VOICEVOX CORE を使って Mac 上で作ります。
サイトには出来上がった音声ファイルだけを載せ、VOICEVOX 自体は配信しません。

生成した音声を使うには **「VOICEVOX:ずんだもん、VOICEVOX:四国めたん、VOICEVOX:玄野武宏、VOICEVOX:剣崎雌雄」のクレジット表記が必要**です(掛け声は4人の合唱。ページ下部に表示済み)。
規約: https://github.com/VOICEVOX/voicevox_vvm/blob/main/README.md / https://zunko.jp/con_ongen_kiyaku.html

## 安全のための方針

- PyPI のパッケージは **Takumi Guard**(`https://pypi.flatt.tech/simple/`)経由でのみ取得する(`pyproject.toml` で固定)。
  なお 2026-12 時点で、VOICEVOX CORE の wheel は他の PyPI パッケージに依存していない。
- VOICEVOX CORE は PyPI / crates.io に無いため、**公式 GitHub リリース 0.17.1 に固定**して取得し、
  GitHub に記録された SHA-256 と照合する(`CHECKSUMS.txt`)。
- 音声モデル・辞書・ONNX Runtime は公式ダウンローダーで、公式リポジトリ(VOICEVOX/*)から取得する。
- 生成はオフラインで動き、外部にデータを送らない。

## 手順 (Apple Silicon Mac)

```sh
cd tools/voice
mkdir -p vendor && cd vendor
gh release download 0.17.1 --repo VOICEVOX/voicevox_core \
  --pattern 'download-osx-arm64' --pattern 'voicevox_core-0.17.1-cp310-abi3-macosx_11_0_arm64.whl'
chmod +x download-osx-arm64
# 規約への同意を求められる(内容を確認して y)
./download-osx-arm64 --only onnxruntime dict models --models-pattern "[04].vvm" -o ./voicevox_core
cd ..
grep -v '^#' CHECKSUMS.txt | (cd vendor && shasum -a 256 -c)   # すべて OK になること

uv sync                       # Takumi Guard 経由
uv run python generate.py     # public/voice/ に 263 個の mp3 を書き出す (約 2〜3 分)
```

ffmpeg(MP3 変換)が必要です。
