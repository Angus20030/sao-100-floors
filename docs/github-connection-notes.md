# 連接 GitHub 方法與第 084 層認領紀錄

整理自 ChatGPT 對話「連接GitHub方法」。這次連接 GitHub 的目標是參與既有的 SAO 100 Floors 共創專案，並在個人 fork 裡準備第 084 層的改動。

## 連接 ChatGPT 與 GitHub

1. 在 ChatGPT 開啟 **設定 → 外掛程式（Plugins）**，選擇 GitHub 或包含 GitHub 的外掛。
2. 依提示在 GitHub 安裝並授權應用程式，選擇要開放存取的儲存庫。
3. 回到 ChatGPT 或 Codex，請它讀取指定儲存庫的 README，確認帳號與儲存庫授權。若帳號已連接但找不到儲存庫，回到 GitHub 應用程式的設定檢查授權範圍。
4. 推送分支、建立 PR 和修改上游 Issue 標籤各有自己的權限。這次使用的個人 fork 已確認可寫入。相關連接步驟見 [OpenAI 說明中心](https://help.openai.com/en/articles/11145903-connecting-github-to-chatgpt)。

如果看到 **Authorize your device**，到剛才發起登入的應用程式或終端機找一次性裝置代碼。只有在自己發起登入時才輸入該代碼。GitHub Copilot 的訂閱提示屬於另一個服務，這裡的 Fork 與 PR 流程可直接在 GitHub 進行。

## 從個人 fork 參與 SAO 100 Floors

1. 在原始專案選 **Fork**，Owner 選 `Angus20030`，保留名稱 `sao-100-floors`。 [原始專案](https://github.com/waterdolphinkiller/sao-100-floors) · [個人 fork](https://github.com/Angus20030/sao-100-floors)
2. 從 fork 的 `main` 建立工作分支，將改動提交到分支。若只想先檢視內容，可將 PR 的目標設為個人 fork 的 `main`。
3. 準備好提交共創成果後，將 PR 的目標設為**原始專案**的 `main`，來源選擇個人 fork 的工作分支。 [GitHub 官方說明](https://docs.github.com/en/pull-requests/how-tos/create-pull-requests/creating-a-pull-request-from-a-fork)

## 第 084 層認領進度

第 084 層的提案名稱是**星穹鋼鐵之城（Astral Steel Citadel）**，申請人為 `Angus20030`。初步構想是以星空、鋼鐵城堡、探索與守層 Boss 戰為主題的第三人稱動作 RPG。

| 階段 | 紀錄 |
| --- | --- |
| 送出申請 | 透過上游 Issue 提出認領與初步構想。 [認領申請 #333](https://github.com/waterdolphinkiller/sao-100-floors/issues/333) |
| 審查與補件 | 維護者請補齊共創確認，並指出缺少 `floor-claim` 標籤。申請人回覆已補上共創確認，並請維護者協助加標籤。 [審查留言](https://github.com/waterdolphinkiller/sao-100-floors/issues/333#issuecomment-7740735248) · [補件回覆](https://github.com/waterdolphinkiller/sao-100-floors/issues/333#issuecomment-7760345662) |
| 維護者同意 | 維護者同意由 `Angus20030` 負責第 084 層，並請先提交 v0.1 骨架。 [同意留言](https://github.com/waterdolphinkiller/sao-100-floors/issues/333#issuecomment-7761041677) |
| 樓層總表登記 | 截至 2026 年 12 月 16 日，Issue 已關閉，`floor-claim` 標籤仍未加入，總表第 084 層仍顯示待認領。維護者表示，提交包含 `floors/INDEX.md` 的上游 PR 後會更新層主登記。 [樓層總表](https://github.com/waterdolphinkiller/sao-100-floors/blob/main/floors/INDEX.md) |

追蹤時以 Issue 的維護者留言確認審查結果，並以 `floors/INDEX.md` 確認登記結果。標籤可作為流程提示。

## 第 084 層的兩項交付

- **給上游審查的 v0.1 骨架**。準備樓層主題與世界觀、地圖概覽、Boss 概念，並將 `floors/INDEX.md` 的更新放進同一個上游 PR。
- **後續可遊玩的 v1**。對話末尾提出先依手上的《v4.0 Ultimate》規範製作並上傳 v1。對話摘要提到的技術方向包含 Three.js、WebGPU／TSL、Rapier3D、IndexedDB 與 Playwright。場景、探索、戰鬥與 Boss 戰是規劃中的玩法，60 FPS 是需要實測的效能目標。對話中提到規範附件可能尚有約 15 KB 未取得，因此這裡只紀錄對話已提到的技術方向。
