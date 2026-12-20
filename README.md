# TikTok Cloud Pipeline (GitHub Actions)

Полностью облачный авто-генератор серий **«День N из 15: Клининг с нуля»** (`1080×1920`, `30 FPS`, стиль `@y0u_alsolo`), который работает **без включённого ПК** каждый день ровно в **`13:00` по Ирландии (`Europe/Dublin`)** — учитывает и зимнее (`GMT`), и летнее (`IST`) время.

## Что происходит каждый день
1. Читает `scripts/state.json` (текущий день, дни до комиссии, рейтинг, бюджет, 3 прошлых варианта).
2. Проверяет комментарии (`COMMENTS_JSON`). **Если комментариев нет или 1 не по теме** — автоматически запускает **анимированную рулетку** на 3 варианта.
3. Собирает серию строго по структуре: **`ХУК → (выбор / РУЛЕТКА) → СЦЕНАРИЙ → КОНЕЦ (3-колоночный split-screen 1 / 2 / 3)`**.
4. Озвучивает бесплатно через **`edge-tts` (`ru-RU-DmitryNeural`)**, накладывает чёткие 1-строчные субтитры в стиле `@y0u_alsolo` через `FFmpeg (libass)` и сохраняет `MP4` (`yuv420p tv bt709`, `GOP=30`, `+faststart`, `AAC 44100 Hz` стерео).
5. Сохраняет готовый MP4 в **Artifacts** GitHub Actions и (если добавлен секрет `TIKTOK_ACCESS_TOKEN`) публикует напрямую через официальный **TikTok Content Posting API v2**.
6. Обновляет `scripts/state.json` для следующего дня.

## Запуск за 3 шага
1. Создай новый **приватный или публичный** репозиторий на GitHub и запушь туда содержимое этой папки (`tiktok-cloud-pipeline`).
2. Открой **Settings → Actions → General → Workflow permissions** и включи **`Read and write permissions`** (чтобы бот обновлял `scripts/state.json`).
3. *(Для автопубликации в TikTok)*: добавь в **Settings → Secrets and variables → Actions** секрет **`TIKTOK_ACCESS_TOKEN`** (токен TikTok Content Posting API v2). Пока секрет не добавлен, workflow всё равно каждый день генерирует готовый MP4 и кладёт его в **Actions → Artifacts**.

## Ручной тестовый запуск
Открой вкладку **Actions → Daily TikTok Episode → Run workflow**.
Можно передать комментарии вручную в поле `comments_json`, например: `[{"text":"2","likes":15}]`.
