# 第 084 層模型

## star-rivet-swordsman.glb：星鉚巡劍士（玩家角色）

- 角色：第 084 層原創玩家角色，設定與生成提示詞由 Claude 撰寫，未取材自任何既有作品角色。
- 製作流程：
  1. 層主 @Angus20030 以 Tripo（H3.5、高精度模型、T 字站姿）生成造型，未付費匯出。
  2. 以 Tripo 預覽截圖作為輸入，在 Hugging Face 上的 TRELLIS 線上試用頁（圖片生成 3D）
     產生無骨架 GLB 網格（glTF 產生器欄位為 trimesh）。TRELLIS 程式碼為 MIT 授權。
- 本層處理：貼圖由 PNG 重新壓縮為 JPEG（1024×1024，品質 88），其餘網格不變。
  約 11,180 個三角面、單一材質；原檔 1.62 MB → 0.47 MB。
- 遊戲內：`src/hero-avatar.ts` 於載入時自動綁定 5 根骨骼（軀幹、雙臂、雙腿），
  沿用 `animateRig` 的走路、揮劍與格擋動作；模型載入失敗時退回零件版玩家。
- 授權：**待核對**。MIT 只涵蓋 TRELLIS 程式碼，不等於輸出模型的授權。輸入圖片來自 Tripo，
  仍須依 Tripo 使用條款，以及 TRELLIS 模型權重與試用頁的條款，確認可否在本專案公開散布；
  Tripo 上模型可見性為「公開」。未確認前不得標示為已授權。
- human_reviewed: false
