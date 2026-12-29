# Wide Search

讓代理程式開啟指定網站，由你在官網登入。需要跨平台研究時，也能搜尋中文與國際網站、合併重複連結並保留來源。

**Wide Search** opens a site's sign-in page through your agent's browser. You sign in on the site. No npm install or browser extension is required for the skill's sign-in instructions. Public multi-engine search is a separate feature.

## 先試登入

將完整的 `wide-search` 資料夾放到專案的 `.agents/skills/` 或使用者的 `~/.agents/skills/`，在新對話輸入下列任一句。若已有舊版，先備份並更新原目錄，避免同名技能重複載入。詳見 [Codex 技能說明](https://developers.openai.com/codex/skills/)。

> $wide-search 幫我登入 IG。讓我自己操作，確認成功後就停。

> $wide-search 開啟小紅書，停在掃碼畫面。

> $wide-search Open github.com and let me sign in. Tell me when you can confirm it.

| 指定方式 | 行為 |
| --- | --- |
| IG、FB、X、B站、淘寶 | 開啟官方登入入口。部分版面需再點「登入」。 |
| 抖音、小紅書 | 從站內登入按鈕進入。小紅書可能依地區轉到 `www.rednote.com`。 |
| 其他公開網域，例如 `github.com` | 從該網域的 HTTPS 首頁找登入入口。支援國際化網域。 |
| 沒有互動瀏覽器 | 提供可點的網址，無法代為確認登入狀態。 |

由你在官網完成密碼、掃碼、單一登入或雙重驗證。代理程式接回原分頁後，會確認已回到目標網站，並檢查該站的帳號選單或登出按鈕。若仍停在第三方驗證頁，登入狀態會標示為未確認。網站若限制地區、僅支援 App 或要求額外驗證，請依站方提示操作。造訪可能留下網站或瀏覽器紀錄。技能不匯出 Cookie、不儲存密碼，也不更改代理伺服器或瀏覽器設定。

### 在 AGENTS.md 選用

可將以下一行加入希望啟用它的專案 [AGENTS.md](https://developers.openai.com/codex/guides/agents-md/)。技能不會自行修改這個檔案。

```md
只有使用者明確要求登入網站、開啟登入頁或跨引擎搜尋時才使用 $wide-search。登入直接前往指定官網，驗證由使用者完成。一般搜尋遇到登入牆時先回報限制。
```

### 離線查詢登入入口

有 Node.js 22.12 以上即可執行。無需 npm 套件。也可直接讀取[網站與別名清單](scripts/sites.json)。

```sh
node scripts/search.mjs --login ig
node scripts/search.mjs --login github.com
```

```json
{
  "status": "browser_required",
  "url": "https://www.instagram.com/accounts/login/",
  "home": "https://www.instagram.com/"
}
```

指令只解析目的地，結束碼 0 表示已取得網址。開頁、交接和確認登入由具備瀏覽器能力的代理程式負責。請只傳別名或公開網域。其他 HTTPS 網址僅保留首頁，含帳密、查詢參數或片段的網址會被拒絕。離線解析不驗證網站真偽或可用性，輸入資料前請核對網域。

## 啟用公開搜尋（選用）

在技能資料夾內執行以下指令。即時搜尋需要 Node.js 22.12 以上與 npm。只用登入功能或產生離線連結可跳過此步。

```powershell
npm.cmd ci --ignore-scripts --no-fund
node scripts/search.mjs "自動化 外包 需求" --limit 5
```

macOS / Linux

```sh
npm ci --ignore-scripts --no-fund
node scripts/search.mjs "automation contract work" --limit 5
```

也可以直接在對話中提出搜尋條件。

> $wide-search 搜尋最近七天的繁中在地化與 Python 自動化外包。只列徵人需求，排除自薦與已結案項目。核對發帖日期、預算和原帖，缺失欄位標示待確認。

## 公開搜尋選項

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

只測登入入口時執行 `node --test test/login.test.mjs`，無需安裝套件或登入真實帳號。完整測試另涵蓋參數、網址編碼、去重、部分來源失敗、離線模式及 HTML 解析。網站可用性會依所在地、網路與時間改變。

## 授權與來源

登入流程設計參考 [Playwright 的分頁授權](https://github.com/microsoft/playwright/blob/main/packages/extension/README.md)、[OpenCLI 的站點與通用瀏覽器操作](https://github.com/jackwener/OpenCLI) 和 [Agent Reach 的能力分流](https://github.com/Panniantong/Agent-Reach)。這些專案無須安裝。公開搜尋整合 [Open WebSearch](https://github.com/Aas-ee/open-webSearch) 與 [Multi Search Engine](https://github.com/aaaaqwq/agi-super-team/tree/ad2c53ba30a2b118b6779bd16dee32e2fd9e137f/skills/multi-search-engine) 的搜尋目錄設計。

本專案採 [MIT](LICENSE)。[Open WebSearch 2.2.0](https://www.npmjs.com/package/open-websearch/v/2.2.0) 透過 npm 安裝，採 [Apache-2.0](https://github.com/Aas-ee/open-webSearch/blob/2562c9233a945c18fa9d08b7e450ca218a8853b6/LICENSE)。`compat/` 為新版 domutils 補上 Cheerio 選擇器所需的 isTag 匯出。搜尋目錄參考 AGI Super Team 的 Multi Search Engine，保留其 [MIT 授權聲明](THIRD_PARTY_LICENSES.md)。兩個上游專案均由原作者獨立維護。
