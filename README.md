# Synthetic Reader static runtime fixture

合成feedだけを表示する公開ランタイムの開発候補です。実ニュース・本番サイト・本番データではありません。

このランタイムの作業は、現行の `main` と下記の合成fixture・ブラウザー試験から始めます。

## Local use

Run `python3 -m http.server 8000` from this directory and open `http://127.0.0.1:8000/`. The feed and site settings are local JSON. The fixture settings include three original synthetic avatar SVGs, an original synthetic SVG illustration, and a one-second synthetic WebM clip; it makes no asset or feed requests outside this directory.

## Browser regression

Run `node tests/browser-runtime.cjs` with Playwright 1.56.1 and its Chromium
installed, as in the fixture workflow. The test starts its own HTTP server on
a temporary port bound to 127.0.0.1, serves only allowlisted fixture files, and
blocks and fails on unexpected requests. Set `RUNTIME_SCREENSHOT_DIR` to keep
screenshots at a specific path. The server closes with the test.

## Scope

This snapshot has no deployment workflow, CMS connection, credentials, article ledger, real contact address, project logo, portrait, or third-party media. The demo illustration and video are generated synthetic assets. It has no software license. Public visibility and an open-source license are separate decisions; this candidate does not grant reuse permission.

This is a development fixture, not a production release. Do not deploy it.

## LAB-010-K.4｜読者面のみの修正候補（未統合）

基点は runtime main 393e5b5a10d4f66304949ca1e8d182532cf6de17。旧候補501a24fecca5d04f07641e11a744ccf6c2b188aaの画像差分だけを重ねた。設計は横顔13a16b02f9cca623edf19b637097f56ee1ade3c4、反証は0a2b8ec6e2783999e8159ee5d57eb71982e7a1ed。既存の4段階文字サイズ・記事・検索・保存・拡大・動画と両画面幅の操作試験を残す。通常素材は5面で全体・提供者・出典を表示し、本文限定は本文以外で画像を組み立てない。記事画像の取得失敗時は背景へ戻し単独の出典表示を残さない。従来記事の描画互換は新たな掲載許可ではない。

### 配布契約 v2（CMS側の後続必須作業）

配布世代は生成後のHTMLが固定する4つの内容識別子の組。版名や日時だけを信頼しない。ハッシュは各ファイルの実バイト（HTTPの転送圧縮を除く、改行・空白を含む）。互換feedにHTMLのハッシュを埋め戻さず、循環させない。

1. 編集正本から表示先指定と証拠の一致を検査。本文限定があれば data/feed-image-scope-v1.json に元の全記事を入れる。そのSHA-256を小文字16進64桁で互換版 data/feed.json のトップレベル image_scope_sha256 に入れる。本文限定行は media を null にし media_credit / media_source / media_rights を除去、その他のデータは同一とする。本文限定がない場合（最後の限定画像の撤去を含む）は互換版からこのキーを除き、限定版は参照しない。互換版は台帳の正本にしない。
2. HTMLのmeta[name=yokogao-runtime-image-scope]を1個だけ置く。content=v2、data-feed は互換版SHA-256、data-scoped は限定版SHA-256、参照なしは明示的に none。撤去で互換側の本文が同一でも、限定版の差が結び付く。限定版の取得不能、組合せ不一致、互換版の旧応答、版指定不明なら新読者は写真を除いた記事を表示。本文データ自体を読めなければ従来の再試行。通常画像だけの場合に限定版は要求しない。
3. CMSの共有リンク変換等を**完了した後**のJSとCSSに対し、それぞれ sha256- とSHA-256のBase64を連結した integrity をHTMLに設定。サイトの全入口で同じ契約を適用。CSSは --image-scope-runtime:v2、JSはv2の照合を行う。SRI・Web Cryptoが使用できるHTTPS環境で配布する。同じURLで旧CSSが返っても新HTMLは適用せず素材を要求しない（体裁は保証外）。JSの不一致・欠落では旧コードを実行せず静的な再読込案内を残す。スクリプト自体の不在時に対話機能を保証しない。
4. 版付き資材を先置きし、HTMLを最後に切替える。互換版と限定版は同時切替え・再検証・撤去時の古い応答の無効化を行う。版の移行中は旧読者でも利用できる画像だけを互換版へ渡す。旧表示で許諾条件を守れない通常画像は旧読者向けに別の画像なし投影を用意するか、旧経路の停止が確認できるまで掲載自体を保留する。旧URLから取得済みのコピーや完全な旧世代一式（旧HTMLを含む）の回収・最新性は保証しない。旧限定版のURLも撤去時に無効化する。全出力についてHTTPS読戻し、receipt・台帳、障害時の一貫した復旧、SNS転用防止を別途確認する。正式配送未対応時の拒否を解除しない。元の指定が生成前に失われた場合の検出は入稿・生成側に必要。

### 検証の境界

既存16ファイルの検査対象を増減せず、tests/browser-runtime.cjs に幅390/1365で通常・限定・撤去・旧限定応答・旧互換応答・限定取得失敗・不正指定・旧CSS・旧JS・旧HTML印・素材404の検査を追加。通常回帰では追加コラムを入れた合成feedに合わせテストHTML側のダイジェストだけを更新する。テストの画像は自作の縦長SVG。候補の配布サンプルは通常のみ、限定版は試験で合成する。ローカルで両系統の回帰と候補22条件を確認。実際のCMS生成・CDN・実配備・実記事での許諾確認はここでは行わない。
