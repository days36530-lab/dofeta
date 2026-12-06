# API
- `GET /api/health` — статус сервера и версия.
- `GET /api/settings` — текущая комиссия.
- `GET /api/me` — доступные действия текущего браузерного пользователя.
- `GET /api/me/items` — собственные товары и проекты.
- `GET /api/projects` — каталог проектов редактора.
- `POST /api/projects/:id` — создать/обновить собственный проект.
- `DELETE /api/projects/:id` — удалить собственный проект.
- `GET /api/projects/:id/demo` — запуск проекта в браузере: только html/css/js и ресурсы, лимит 60 в минуту.
- `GET /api/products` — магазин: товары плюс проекты из редактора. Query-параметры: `q`, `category`, `minPrice`, `maxPrice`, `sort` (`newest`, `price-asc`, `price-desc`, `name-asc`), `page`, `limit` (1–50), `ids` (не более 100 id для локального избранного). Ответ содержит `projects`, `pagination`, `categories`.
- `POST /api/products/:id` — создать/обновить товар.
- `DELETE /api/products/:id` — удалить собственный товар.
- `POST /api/reports` — отправить жалобу.
- `/api/admin/*` — закрытые административные методы.

Для гостевой идентификации используется `X-User-Id` и cookie `uid`. Это не полноценная регистрация и не защита от подмены личности.
