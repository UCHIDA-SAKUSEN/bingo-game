# ビンゴ

会場で使うビンゴ抽選機。START を押すと数字が回りはじめ、音楽と光で盛り上がりながら 7 秒後に数字が決まり、読み上げます。

- 決まった数字は「最近の数字」と 75 個のボードに表示
- 司会用の「リーチ!」「ビンゴ!」ボタン(サイレン / ファンファーレ・紙吹雪・何人目かの表示)
- 効果音・BGM は Web Audio で合成(音声ファイルなし)、ON/OFF 可
- スペースキーでも START。進行状況はブラウザに保存され、リロードしても続きから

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
