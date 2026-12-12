# ビンゴ

会場で使うビンゴ抽選機。START を押すと数字が回りつづけ(そのあいだ音楽に合わせて「ビーンゴビンゴ！ビンゴービンゴー！」の掛け声)、STOP を押すと音楽と光で盛り上げながら 3 秒後に数字が決まり、読み上げます。

声は VOICEVOX(ずんだもん・四国めたん・玄野武宏・剣崎雌雄)で事前に作った音声ファイル(`public/voice/`)を再生します。作り方は [tools/voice/README.md](tools/voice/README.md)。

- 決まった数字は「最近の数字」と 75 個のボードに表示
- 司会用の「ビンゴ!」ボタン(みんなの「ビンゴー!」の声・ファンファーレ・紙吹雪・何人目かの表示)
- 効果音・BGM は Web Audio で合成(音声ファイルなし)、ON/OFF 可
- スペースキーでも START / STOP。進行状況はブラウザに保存され、リロードしても続きから

## 構成

- フロント: React + Vite (`src/client`)
- サーバー: Hono (`src/server`)。開発中は `@hono/vite-dev-server` で `/api/*` を処理
- 本番: Cloudflare Workers (https://bingo.ryosk7.com)。`dist/` は Workers Assets が配信し、`/api/*` だけ Hono (`src/worker.ts`) が処理。設定は `wrangler.jsonc`
- Node で動かす場合は `npm start`(`@hono/node-server` が `dist/` も配信)

## 使い方

```sh
npm install
npm run dev      # 開発サーバー http://localhost:5173
npm run build    # 型チェック + dist/ に出力
npm run deploy   # ビルドして Cloudflare にデプロイ (要 npx wrangler login)
npm start        # Node で本番ビルドを配信 http://localhost:3000 (PORT で変更可)
```

## オフラインで使う(PWA)

- Android の Chrome では、メニューの「ホーム画面に追加」か、設定画面の「ホーム画面にインストール」でアプリとして入れられる
- 設定画面の「音声をダウンロード」で音声を端末に保存すると、ネットにつながっていなくても使える
  (ずんだもんと共通の音声で約5MB。声をランダムにしているときは4人ぶんで約13MB)
- 画面のファイル(HTML・JS・CSS・フォント・アイコン)は、一度開いたときに自動で保存される
- 仕組み: ビルド時に `vite.config.ts` の offline プラグインが `dist/sw.js`(Service Worker)と
  `dist/offline.json`(保存する音声の一覧)を作る。デプロイのたびに新しい版へ入れ替わる

## フォント

画面で使う文字だけを抜き出したフォントを `public/fonts` に同梱している(オフラインで使うため)。
画面の文言を変えたら作り直すこと:

```sh
cd tools/fonts && uv run python build.py
```
