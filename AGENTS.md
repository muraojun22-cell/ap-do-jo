# AGENTS.md

プロジェクトのルール・ファイル構成・検証手順は `GEMINI.md` を参照してください。

## クイックチェックリスト
- UI・機能変更は基本的に `pm_dojo.html` のみ編集する（`pm_questions.js` の 425 問データは明示的指示がない限り変更しない）。
- `localStorage` キー（`pm_am2_history_v1`, `pm_am2_settings_v2`）の後方互換を維持する。
- 変更後は必ず以下を実行して全テストが PASS することを確認する：
  ```bash
  node tests/verify_pm_dojo.mjs
  ```
