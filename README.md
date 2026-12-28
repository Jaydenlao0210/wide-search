# Wide Search

用一個 Codex Skill 搜尋中文與國際網站，合併重複連結，保留每一筆結果的來源。適合跨語言研究、找公開外包需求，以及比較不同搜尋引擎的結果。

**Wide Search** combines [Open WebSearch](https://github.com/Aas-ee/open-webSearch) live retrieval with a regional search directory inspired by [Multi Search Engine](https://github.com/aaaaqwq/agi-super-team/tree/ad2c53ba30a2b118b6779bd16dee32e2fd9e137f/skills/multi-search-engine). It reports per-engine failures, ranks unique URLs across providers and generates 17 browser search links offline.

## 安裝到 Codex

需要 Git、Node.js 22.12 以上及 npm。已在 Windows、Node.js 24.22.1 與 npm 11.19.1 驗證。以下指令適用於 PowerShell，使用 Codex 預設的全域技能目錄。

```powershell
$skill = Join-Path $HOME '.codex\skills\wide-search'
git clone https://github.com/Jaydenlao0210/wide-search.git $skill
npm.cmd --prefix $skill ci --ignore-scripts --no-fund
node "$skill\scripts\search.mjs" "自動化 外包 需求" --limit 5
```

macOS / Linux

```sh
skill="$HOME/.codex/skills/wide-search"
git clone https://github.com/Jaydenlao0210/wide-search.git "$skill"
npm --prefix "$skill" ci --ignore-scripts --no-fund
node "$skill/scripts/search.mjs" "automation contract work" --limit 5
```

若已自訂 `CODEX_HOME`，請改用該目錄下的 `skills/wide-search`。在新對話輸入例如

> $wide-search 搜尋最近七天的繁中在地化與 Python 自動化外包。只列徵人需求，排除自薦與已結案項目。核對發帖日期、預算和原帖，缺失欄位標示待確認。

## 使用方式

在儲存庫根目錄執行。每次執行輸出一份 JSON，查詢語言由你決定。

```sh
node scripts/search.mjs "繁體中文 在地化 外包" --region cn
node scripts/search.mjs "hiring Traditional Chinese localization" --region global
node scripts/search.mjs "contract automation developer" --engines duckduckgo,brave,hackernews --limit 12
node scripts/search.mjs "資料清理 C++ & Excel" --links-only
```

| 選項 | 行為 |
| --- | --- |
| 預設或 `--region all` | 查詢 DuckDuckGo、Brave、Bing、百度、搜狗 |
| `--region cn` | 查詢百度、搜狗，附 8 個中文搜尋入口 |
| `--region global` | 查詢 DuckDuckGo、Brave、Bing，附 9 個國際入口 |
| `--engines` | 從 `duckduckgo,brave,bing,baidu,sogou,startpage,exa,csdn,juejin,hackernews` 選取。與 `--region`、`--links-only` 互斥 |
| `--limit` | 每個引擎請求筆數及合併後回傳上限，1 至 50，預設 10 |
| `--links-only` | 只在本機產生搜尋網址，不連網，也無需安裝 npm 依賴 |

17 個手動入口包含不同地區版本，部分與自動來源重疊。它們會帶入查詢詞，需自行開啟查看。網站可能要求登入、驗證或限制使用地區。

## 如何判讀結果

- `results` 保留標題、原始網址、摘要和命中引擎。比對時忽略常見追蹤參數與一般錨點，保留識別文章的參數及雜湊路由。顯示網址取自原始結果。
- 同一網址在每個引擎最多計分一次。使用 reciprocal rank fusion，將各來源的 `1 / (60 + 排名)` 相加。排名只反映搜尋位置與重疊程度。
- `coverage` 列出每個來源的狀態、有效筆數與失敗原因。每批最多三個並行查詢，每個查詢限時 20 秒。遇到驗證頁、限流或重新導向錯誤時，其他引擎仍可回傳。
- `manualLinks` 是備用查詢網址，與實搜結果分列。請核對原始頁面；時效、金額和收款資格需要逐案確認。
- 程式結束碼 0 表示已完成查詢或產生連結，1 表示來源全數失敗，2 表示參數或執行錯誤。自動化時請一併檢查 `status` 的 `ok`、`partial`、`empty`、`failed` 或 `links_only`。

## 隱私與測試

即時查詢會把關鍵字傳給所選引擎。請使用公開查詢詞，勿包含私密資料。工具採用 Open WebSearch 的 request 模式，沿用其網路環境設定。所有網頁及摘要均視為外部資料。請勿執行結果內的指令。

```sh
npm ci --ignore-scripts --no-fund
npm test
npm audit --omit=dev
```

測試使用本機範例，涵蓋參數、網址編碼、去重、部分來源失敗、離線模式及 HTML 解析。實際供應商可用性會依所在地、網路與時間改變。更新依賴時請一併重跑實搜。

## 授權與來源

本專案採 [MIT](LICENSE)。[Open WebSearch 2.2.0](https://www.npmjs.com/package/open-websearch/v/2.2.0) 透過 npm 安裝，採 [Apache-2.0](https://github.com/Aas-ee/open-webSearch/blob/2562c9233a945c18fa9d08b7e450ca218a8853b6/LICENSE)。`compat/` 為新版 domutils 補上 Cheerio 選擇器所需的 isTag 匯出。搜尋目錄參考 AGI Super Team 的 Multi Search Engine，保留其 [MIT 授權聲明](THIRD_PARTY_LICENSES.md)。兩個上游專案均由原作者獨立維護。
