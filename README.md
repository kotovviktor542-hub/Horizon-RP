# Каркас проекта

Пустой сборочный каркас: веб-приложение + Android APK (Capacitor).

Содержимое VEXMORA удалено. Здесь остались только механизмы сборки и запуска,
чтобы новая игра сразу собиралась в APK.

## Что осталось

```
www/                          веб-приложение (пока пустая страница-заглушка)
  index.html
  css/style.css
  js/main.js                  точка входа
tools/
  serve.js                    локальный сервер для превью (0.0.0.0:3000)
  generate-icons.js           иконки приложения из resources/icon-art.png
  patch-android.js            патч Android-проекта: иконки, ориентация, fullscreen
resources/                    арт иконки, сгенерированные mipmap-наборы
android-keys/release.p12      ключ подписи APK
capacitor.config.json         appId, appName, webDir
.github/workflows/            сборка APK и публикация релиза
```

## Команды

```bash
npm install
npm start          # превью на http://0.0.0.0:3000
npm run icons      # пересобрать иконки
npx cap add android && npx cap sync android && npm run patch:android
cd android && ./gradlew assembleRelease
```

Сборка APK автоматизирована в `.github/workflows/build-apk.yml`: любой push в
ветку собирает APK, подписывает его и публикует релиз с прямой ссылкой на файл.
Автотестов в каркасе нет — они появятся вместе с игровым кодом.

## Как вернуть VEXMORA

Всё сохранено в git. Два тега-резерва:

- `backup-vexmora-final` — последнее состояние VEXMORA (сборка 52)
- `backup-aaa-start` — состояние до графического обновления

```bash
git checkout backup-vexmora-final -- .   # вернуть файлы в рабочую копию
# или
git switch -c restore-vexmora backup-vexmora-final
```

## Что дальше

Нужна концепция: название, жанр, сеттинг, ключевые механики, ориентация экрана
(портрет/ландшафт), нужен ли 3D. По описанию соберу структуру и наполнение.
