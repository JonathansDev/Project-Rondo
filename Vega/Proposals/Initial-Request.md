# Initial request

The request Jonathan brought on 12-04, as Claude in Claude Chat wrote it up from his spoken words. It is material, not decisions (Rules.md rule 33): each item it settles on its own is confirmed with him before it goes into a spec. Closed once the outline spec takes over its content. Belongs with [[../Now|Now]] and [[../Todo|Todo]] (RD-01).

```
# 背景說明（由 Claude 代為整理）

這份提示詞由 Claude（Claude Sonnet 5.5，在 Claude Chat 中）根據 Jonathan 的口述需求整理而成。
Jonathan 是需求提出者，也是最終決策者。以下凡是標示「需 Jonathan 確認」的事項，
請先停下來向他提問，不要自行決定。

# 專案：園遊會訂餐系統 MVP

## 目的與情境
為一次性的高中園遊會開發。重點是現場流程順暢、避免人工遺忘、方便對帳，
並能輸入餐點金額以產出最終報表。

## 介面與平台（皆為網頁）
- 客戶端：手機
- 櫃檯端：手機、電腦
- 廚房端 A / B：手機、平板

## 核心業務流程
1. 客戶掃 QR Code 進入並下單，櫃檯收到訂單（此時廚房看不到）。
2. 客戶到櫃檯付現。櫃檯確認收款後：
   - 客戶畫面跳轉為「正在準備中」
   - 訂單依品項設定自動分派給 A 或 B 廚房
3. 廚房完成後按「已完成」，移交櫃檯：
   - 客戶畫面變為「您的訂單即將完成，請前往現場取餐」
   - 若技術可行，加上推播通知；不可行則用頁面內提示 + 震動/音效
4. 櫃檯有一個專屬區域，顯示「廚房已完成、櫃檯尚未確認」的訂單，櫃檯按下確認。
5. 客戶來取餐，櫃檯核對取餐號碼、交餐，並在系統按「結束訂單」。

## 不做
- 不做線上付款
- 不做客戶帳號登入。以取餐碼識別；首次進入時發一組系統內部辨識碼，
  一裝置一個，之後在同裝置開新單可被識別。

## 必須驗證與保證
- 核心業務流程（含訂單狀態機）正確
- 品項、單價、最終總額零誤差
- 可在營業前輸入「初始收銀台金額」，結束後輸出資料供核對現金
  （期望現金 = 初始金額 + 已收款總額）
- 餐點成本不外露、內部資料不顯示：成本與內部欄位只存在於管理/報表端，
  絕不出現在客戶、廚房 API 回應中，並請以測試證明

## 技術棧
- 部署：Cloudflare Workers（雲端）
- 前端：Next.js
- 核心邏輯：以 Lean 4 驗證，範圍涵蓋「全部核心邏輯」，含狀態機、價格計算、現金核對報表
- 後端語言：Jonathan 希望是「由 Lean 4 得到 Rust」。
  注意：Lean 4 官方只能編譯成 C，沒有成熟的 Lean→Rust 編譯器。

### 第一步任務（先做，不要直接寫程式）
請調查並回報下列可行路線的優缺點、風險與工作量，向 Jonathan 提出建議並等他選擇：
- A. Lean 4 → C → WASM，在 Workers 上執行
- B. 手寫 Rust（workers-rs / WASM），再用 Aeneas 等工具把 Rust 翻成 Lean 做驗證
- C. Lean 4 寫規格與證明，Rust 實作，並以差異測試（differential testing）對照
- D. 你認為更合適的其他路線
請誠實說明各路線的「已驗證」範圍到底涵蓋到哪一層，不要誇大。

## 前端與外部元件規則
- 可使用高品質、廣受檢驗的 Apple / Anthropic / Google 風格按鈕或 Liquid Glass 實作。
- 任何需要下載的外部程式碼或資源，必須先與 Jonathan 討論。
- 一律在沙盒中下載與檢查，確認無病毒或有害程式碼（含依賴套件、安裝腳本）後，
  才可放進正式專案資料夾，之後才開始微調。

## 即時同步（需你提出方案）
客戶、櫃檯、廚房需要即時更新。請評估 Cloudflare Durable Objects + WebSocket
等方案，並說明斷線重連與重複點擊時如何保證訂單不重複、不遺失。

## 開工前請向 Jonathan 確認
- 菜單與品項、價格、A/B 廚房對應如何建立與修改？
- 推播通知是否接受「需加到主畫面」才有效（iOS 的限制），或只用頁面內提示？
- 報表要輸出的格式（CSV、畫面或列印）與要包含哪些欄位？
- 是否需要退款、取消或改單？（MVP 預設不做，請確認）

## 工作方式
- 以 Lean 的精神做：先寫規格與性質，再實作。
- 先出計畫與可行性報告，經 Jonathan 同意後再動工。
- 每個階段說明「哪些已被證明、哪些只是測試過」。
```
