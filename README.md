# オンラインオセロ

Cloudflare Workers + Durable Objects で動く、部屋コード式のオンライン対戦オセロ。

- `worker.js` … サーバー（WebSocket / ルール判定）
- `index.html` … 画面
- `wrangler.toml` … Cloudflare 設定

デプロイ: `npx wrangler deploy`、または Cloudflare ダッシュボードの Import a repository。
