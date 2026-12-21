# Карты + заправки (PWA)

Модульное PWA для мобильных: карты Яндекса, маршруты, заправки и опрос наличия топлива.

## Структура

```
apps/pwa          — PWA-оболочка (Vite + React + vite-plugin-pwa)
packages/core     — реестр модулей, шина событий, контракты
packages/config   — настройки и feature-флаги
packages/storage  — персистентность (IndexedDB)
```

## Запуск

```bash
npm install
npm run icons      # сгенерировать placeholder-иконки
npm run dev        # http://localhost:5173
npm run build      # сборка (typecheck + vite build)
```

План работ — в [plan.md](./plan.md).
