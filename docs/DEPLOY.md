# Развёртывание
1. Установите Node.js 18 или новее.
2. Скопируйте `.env.example` в `.env`; на хостинге задайте значения в панели окружения.
3. Обязательно задайте `ADMIN_PASSWORD` (не короче 12 символов) через секреты хостинга. При `NODE_ENV=production` без него сервер не стартует. Админка будет доступна на `https://<домен>/admin`; пароль не помещайте в Git и не отправляйте в чат. За прокси задайте `TRUST_PROXY=1`.
4. Для Supabase создайте проект и выполните `migrations/001_supabase_storage.sql` в SQL Editor.
5. В Render добавьте `SUPABASE_DB_URL` как секрет из Supabase Database → Session pooler. Не используйте Transaction pooler: серверу нужен `LISTEN/NOTIFY`. При наличии переменной сервер выберет Supabase; `/api/health` покажет `"database":"supabase"`.
6. До переключения существующих данных сделайте `npm run backup`, проверьте dry run `npm run db:import`, затем выполните импорт с `--apply` и путём резервной копии. Импортёр читает локальный `DATA_DIR`; production-данные Render сначала нужно отдельно выгрузить и сверить.
7. Перед включением аккаунтов и платежей выполните `migrations/002_stripe_payments.sql` в Supabase SQL Editor. Миграция добавляет таблицы и не удаляет данные; перед применением всё равно сохраните резервную копию.
8. Добавьте `STRIPE_SECRET_KEY` (сначала `sk_test_...`), `STRIPE_WEBHOOK_SECRET`, `APP_BASE_URL=https://<домен>` и `STRIPE_CONNECT_COUNTRIES=US` как переменные сервера. Для тестового режима live-флаг оставьте `false`. В Stripe Dashboard включите Connect Express и необходимые страны; webhook направьте на `https://<домен>/api/webhooks/stripe` для `account.updated`, `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed` и `checkout.session.expired`.
9. Проверьте тестовую покупку, событие webhook и доступ к ссылке выдачи. Live-платежи сейчас намеренно заблокированы в коде до реализации email verification: один флаг `STRIPE_LIVE_PAYMENTS_ENABLED=true` их не откроет. После добавления и проверки email verification отдельно подтвердите домен/настройки Stripe и настройте live-секреты и webhook. Test/live Connect-аккаунты разделены по режиму.
10. Проверьте `GET /api/health`, затем запустите `npm start`; хостинг должен проксировать переменную `PORT`.

Без `SUPABASE_DB_URL` сервер остаётся в локальном JSON-режиме. При включённом Supabase изменения сохраняются в общей PostgreSQL-базе, PostgreSQL notifications синхронизируют экземпляры сервера, а страницы магазина получают SSE-события и обновляют каталог. Не переключайте production на пустую базу до проверки резервной копии и плана отката.

Работающий на Render сайт не зависит от включённого ноутбука. Бесплатный экземпляр может засыпать при бездействии и медленно отвечать на первое обращение. В JSON-режиме данные находятся на файловой системе экземпляра и могут потеряться при перезапуске/пересборке; настройте и проверьте Supabase до хранения важных пользовательских данных или изменений через админку.

Stripe Checkout использует hosted страницу, поэтому клиентские Stripe SDK и publishable key не нужны. Валюта сейчас только USD; налоги, возвраты, почтовая верификация и восстановление пароля не реализованы. Live-режим до внедрения email verification закрыт программно. `STRIPE_CONNECT_COUNTRIES` ограничивает страны в приложении, но не заменяет включение Connect стран в Dashboard и правила Stripe.
