<div align="center">
  <img src="public/logo.png" alt="ForceOpti" width="84" />
  <h1>ForceOpti</h1>
  <p>
    Нативный оптимизатор Windows 10/11 на базе <b>Rust + Tauri</b>.<br />
    Открытый исходный код, без скрытых <code>.bat</code>-скриптов и драйверов уровня ядра (Ring 0).
  </p>

  <p>
    <a href="https://github.com/forceopti/ForceOpti/releases/latest">
      <img src="https://img.shields.io/github/v/release/forceopti/ForceOpti?style=flat-square&label=release&color=6366f1" alt="Latest release" />
    </a>
    <a href="LICENSE">
      <img src="https://img.shields.io/github/license/forceopti/ForceOpti?style=flat-square&color=22c55e" alt="MIT License" />
    </a>
    <img src="https://img.shields.io/badge/Windows-10%20%2F%2011-0078d4?style=flat-square" alt="Windows 10/11" />
    <a href="https://t.me/forceopti">
      <img src="https://img.shields.io/badge/Telegram-@forceopti-26A5E4?style=flat-square&logo=telegram&logoColor=white" alt="Telegram" />
    </a>
    <a href="https://forceopti.github.io">
      <img src="https://img.shields.io/badge/Сайт-forceopti.github.io-334155?style=flat-square" alt="Website" />
    </a>
  </p>

  <p>
    <strong><a href="https://github.com/forceopti/ForceOpti/releases/latest">Скачать последний релиз</a></strong>
    &nbsp;·&nbsp;
    <a href="https://forceopti.github.io/#guides">Сайт и гайды</a>
    &nbsp;·&nbsp;
    <a href="https://t.me/forceopti">Telegram-канал</a>
    &nbsp;·&nbsp;
    <a href="https://t.me/Crystif">Баги и идеи</a>
  </p>
</div>

---

## Интерфейс

<img width="1174" height="758" alt="Снимок экрана 2026-12-30 211749" src="https://github.com/user-attachments/assets/d6c9f56d-8e27-41a6-a260-c37783683cf4" />
<img width="1169" height="755" alt="Снимок экрана 2026-12-30 211757" src="https://github.com/user-attachments/assets/5d6171c3-c429-4243-9d8e-94cc58073443" />

<details>
  <summary>Ещё скриншоты</summary>
  <br />
  <img width="1173" height="749" alt="Снимок экрана 2026-12-30 211908" src="https://github.com/user-attachments/assets/0bb3ccd7-826a-4cd3-a2b9-27c04ddac3fa" />
  <img width="1176" height="752" alt="Снимок экрана 2026-12-30 211914" src="https://github.com/user-attachments/assets/1ecac49f-ff53-46ae-a789-d341493233fd" />
  <img width="1166" height="747" alt="Снимок экрана 2026-12-30 211921" src="https://github.com/user-attachments/assets/e01c622c-268c-421e-ab4a-0748cd49aaf7" />
</details>

## Что умеет ForceOpti

| Раздел | Описание |
| :--- | :--- |
| **Deck и телеметрия** | Мониторинг CPU, RAM, активных процессов и индекса оптимизации в реальном времени |
| **Твики Windows** | Категории `Power`, `System`, `Gaming`, `Network`, `Cleanup` с метками риска (`SAFE` / `MODERATE`), предпросмотром команд (`Preview`) и применением `Safe`-пресета в 1 клик |
| **Network** | Отдельная вкладка для сетевых параметров системы |
| **Безопасный откат** | Автоматический снимок в `baseline.json` с откатом изменений в один клик и кнопка создания точки восстановления Windows |
| **NVIDIA DRS** | Прямая настройка профилей видеокарты через официальный `nvapi64.dll` |
| **Clean** | Точечное завершение фоновой нагрузки по `PID` с защитой системных служб |
| **Live Log** | Живой журнал всех выполняемых команд без «чёрного ящика» |
| **Настройки и туториал** | Тёмная/светлая тема, `glass`-режим, снег, настройка API, быстрое открытие папки данных и переход к гайдам |

> [!TIP]
> Базовые гайды собраны на сайте: [Secure Boot](https://forceopti.github.io/#secure-boot) · [TPM 2.0](https://forceopti.github.io/#tpm) · [XMP / EXPO](https://forceopti.github.io/#xmp) · [SmartScreen](https://forceopti.github.io/#smartscreen) · [Герцовка монитора](https://forceopti.github.io/#hz)

## Безопасность и проверка файла

| Параметр | Значение |
| :--- | :--- |
| **Файл** | `forceopti.exe` (`13.51 MB`) |
| **VirusTotal** | [Открыть отчёт v1.0.1](https://www.virustotal.com/gui/file/809402f5afc91b64e45145c12ab89d0913d81edfc1e16a7febf5b158dad20e03) (`55/56` чистые — 1 ML-срабатывание: `Trapmine: Suspicious.low.ml.score`, Microsoft Defender чист) |
| **Античиты** | Не использует драйверы уровня ядра (Ring 0) |

**SHA256:**
```text
809402F5AFC91B64E45145C12AB89D0913D81EDFC1E16A7FEBF5B158DAD20E03
```

> [!NOTE]
> **SmartScreen и ML-срабатывание.**
> Единственная пометка на VirusTotal (`Trapmine: Suspicious.low.ml.score`) — эвристика машинного обучения, которая часто срабатывает на новые неподписанные `.exe` без платного EV/OV-сертификата и накопленной репутации (Windows Defender и остальные антивирусы определяют файл как чистый). Если скачали релиз с официального GitHub и сверили SHA256, в окне SmartScreen нажмите **«Подробнее» → «Выполнить в любом случае»**. При желании программу можно собрать из открытых исходников ниже.

## Сборка из исходников

<details>
  <summary>Показать команды</summary>

Требования: **Node.js**, **Rust**, **MSVC Build Tools** (Windows) и **WebView2**.

```powershell
git clone [https://github.com/forceopti/ForceOpti.git](https://github.com/forceopti/ForceOpti.git)
cd ForceOpti
npm install
npm run tauri build
```

</details>

## Лицензия

Проект распространяется под лицензией [MIT](LICENSE).
