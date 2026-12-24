# u2netp.onnx

Модель U²-Net (малая) для отделения человека от фона, 4,6 МБ. Используется в `lib/cutout.worker.ts` прямо на
устройстве родителя (docs/PLAYER_PHOTO_ACCEPTANCE.md, Ф3), фото на сторонние серверы не уходит.

- Источник: https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx
- Авторы: Xuebin Qin и др., https://github.com/xuebinqin/U-2-Net, лицензия Apache-2.0.
- Запускает ее `onnxruntime-web` (Microsoft, лицензия MIT).
