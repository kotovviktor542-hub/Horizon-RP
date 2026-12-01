# Каркас приложения

Пустой сборочный каркас: веб-приложение + Android APK (Capacitor).

Содержимое VEXMORA удалено полностью. Остались только механизмы сборки,
чтобы новое приложение сразу собиралось в APK.

## Что осталось

```
www/                      приложение (пустая страница-заглушка)
  index.html
  css/style.css
  js/main.js              точка входа
tools/
  serve.js                локальный сервер для превью (0.0.0.0:3000)
  generate-icons.js       иконки из resources/icon-art.png
  patch-android.js        патч Android-проекта: иконки, ориентация, fullscreen
resources/                арт иконки и сгенерированные mipmap-наборы
android-keys/release.p12  ключ подписи APK
capacitor.config.json     appId, appName, webDir
.github/workflows/        сборка APK и публикация релиза
```

## Команды

```bash
npm install
npm start          # превью на http://0.0.0.0:3000
npm run icons      # пересобрать иконки
npx cap add android && npx cap sync android && npm run patch:android
cd android && ./gradlew assembleRelease
```

Сборка APK автоматизирована: любой push в ветку собирает, подписывает
и публикует релиз с прямой ссылкой на файл. Автотестов пока нет.

## Вернуть VEXMORA

Всё в git. Резервные теги:

- `backup-openworld-stage1` — открытый мир (мир 8×8 км, пять биомов, две камеры)
- `backup-vexmora-final` — последнее полное состояние игры (сборка 52)
- `backup-aaa-start` — состояние до графического обновления

```bash
git checkout backup-openworld-stage1 -- .
# или отдельной веткой
git switch -c restore backup-openworld-stage1
```

## Что дальше

Нужно описание приложения: что оно делает, для кого, какие экраны.
После этого соберу структуру и наполнение.
