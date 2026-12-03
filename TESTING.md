# Тестирование AutoMontage-Agent

Проверки идут слоями: быстрые тесты ловят логику, демо проверяет сборку, а контрольные
кадры и медиапроверка подтверждают, что ролик действительно можно отдавать человеку.

## 1. Быстрый обязательный уровень

```bash
npm ci
npm test
```

`npm test` использует встроенный Node test runner и запускает `tests/*.test.js`.
На машине с ограниченной памятью используйте `npm test -- --test-concurrency=2`.
CLI-фикстура явно очищает `LEAD_MAGNET_BRAND`, поэтому личный бренд-пак из окружения в тесты не
попадает. Настройки рабочего пульта и бренд-пак не меняются.

`project-clean.test.js` проверяет защиту активной нарезки с заданными часами и датами
файлов, в том числе после перепубликации нарезки и master. Так дробное время файловой
системы не подменяет проверку состояния проверкой давности проекта.

`npm test` и `npm run test:video-edit` загружают `tests/helpers/heavy-queue-isolation.cjs`:
каждый тестовый файл получает отдельный временный каталог очереди, дочерние CLI наследуют
его; каталог удаляется при выходе. Playwright использует отдельный root-bootstrap:
он принудительно создаёт свежую очередь даже при входящем `AUTOMONTAGE_HEAVY_DIR`,
а workers и их дети наследуют её. Production sentinel проверяется в
`heavy-queue-isolation.test.js`. Для отдельного теста сохраняйте preload:

```bash
node --require ./tests/helpers/heavy-queue-isolation.cjs --test tests/heavy-queue.test.js
```

Очередь и оптимизации покрывают `heavy-queue.test.js` (межпроцессное исключение,
освобождение, мёртвый PID, таймаут, sync/async, CLI `queue` и настройки). Его реальные
дешёвые child-process regressions завершают только собственный surrogate-owner по SIGTERM:
child, grandchild и detached-grandchild удерживают очередь до окончания работы для обоих
launchers. Проверяются pending intent, старый token, binary pipes, argv/env и ожидание shutdown
при abort. Это проверка изменённого lifecycle без дорогого полного медиа-рендера; прежние
замеры качества/скорости остаются историческим свидетельством обычного пути. Native Windows
и полное дерево Job Objects этой проверкой не сертифицируются.
`build-security.test.js` и `lesson-build.test.js` подменяют managedInvocation вместе с
своим spawnSync: их заглушки не запускают процессы и не должны создавать pending tickets.
Реальный lifetime проверяется только отдельными cross-process regressions выше.
`heavy-execution-timeout.test.js` запускает собственные Node-процессы, игнорирующие SIGTERM:
реальные async timeout/abort/stdout/stderr limits обязаны завершить настоящую работу задолго до
её естественного выхода через 3 секунды. Windows CI запускает эти четыре async-сценария вместе
с portable media lifecycle; их native результат появится только после выполнения hosted job.
На POSIX локально также проверяются sync timeout/maxBuffer (capture и runTool), сохранение
соседнего invocation в том же слоте и bounded rejection при отдельном потомке с открытым pipe:
очередь остаётся занята до окончания этого потомка. Эти POSIX-сценарии явно пропускаются на
Windows и не сертифицируют там termination или Job Objects. Бинарные каналы остаются под
проверкой `heavy-queue.test.js`. Тайминги этих дешёвых суррогатов не являются медиабенчмарком.
Также используются `process-security.test.js`, `review-media-process.test.js`,
`layer-render.test.js` (повторная проверка после ожидания, `--no-wait`, освобождение при ошибке,
копирование видео и fallback), `remotion-ffmpeg-override.test.js` (изолированный limited-range
override и команды mux/copy), `layer-import.test.js` и `review-media-import.test.js`
(доверенная стратегия remux, fallback, быстрый proxy, сохранение HTTP encode и полного decode).
`lesson-preview.test.js` проверяет занятую очередь, CLI-ошибку и освобождение слота preview
после публикации/ошибки; `source-edit.test.js` – слот до project lease и освобождение
при отказе encode для cuts/takes master. `media-finalization-security.test.js` проверяет
`-vn` при замере громкости. Тесты этих изменений не заменяют проверки реального видео.

Проверяются, среди прочего:

- draft/approved-гейт и неизменность source/theme/aspect;
- геометрия source/vertical/horizontal;
- рабочий master: 4K → 1080p по короткой стороне, родной размер через `--quality source`,
  поворот телефонного кадра, дубли и lanczos/setsar в одном проходе ffmpeg;
- preview и гейт просмотра используют один масштаб с длинной стороной до 1920,
  G6 отклоняет старый слой другого размера;
- нормализация и валидация lesson brief;
- глобальный таймкод видео между сценами;
- музыкальный gain, fade, стартовый фрагмент и скорость;
- создание project-папки, транслитерация, локальный транскрипт и повторное открытие;
- schema-контракт project manifest, миграция legacy `transcript`, traversal/Windows-path
  payload, dangling symlink на final/intermediate component и safe slug/id: каждый сохранённый
  или generated путь обязан остаться внутри своего workspace/outdir;
- общий lesson/Dynamic export: реальный existing/dangling final symlink и symlinked/non-directory
  parent отклоняются без изменения внешнего sentinel, а новый вложенный `--outdir` создаётся;
- единый cross-process project mutation lease для Save/approval/brief/render, сохранность
  live/foreign owner, reclaim умершего PID, persisted-snapshot CAS manifest-last и atomic
  no-replace для исторических draft/approved JSON/Markdown;
- lifecycle `started → failed/complete`, сохранность прежнего final и атомарную публикацию;
- CLI-правила `--project`, `--project-dir` и `--version-label`;
- process regression matrix: leading `-`, пробелы, кавычки, `$()`, `;`, newline и Unicode;
- Review waveform: буквальный ffmpeg argv, cache reuse/invalidation, очистка partial temp,
  отказ от regular/symlink/dangling-symlink подмен, включая замену `previews/` на runner boundary,
  и неизменность manifest/approved brief;
- Review security: random token на каждом `/api/*` и `/media/*`, same-session Origin для POST,
  read-only `405`, traversal/symlink, oversized body, unknown command, свежий disk state,
  source/asset identity expiry, secure `0600` handoff без token в CLI-логе и его cleanup при
  `SIGINT`/`SIGTERM` с восстановлением process listeners; отменённый Range-запрос к `/media/source`
  освобождает файловый дескриптор источника вместо утечки до перезапуска сервера; реальные
  subprocess-регрессии прерывают partial upload и actual ffmpeg для прямого CLI, а также import
  через публичный wrapper, проверяя exit 130/143 только после удаления lease/quarantine и
  успешный следующий запуск;
- Review edit contract: только adjacent boundary и allowlisted image/video b-roll, отсутствие
  global ripple, opaque asset handles, fit/start/audio commands, покадровый clip overrun,
  frame/word timing reasons, межпроцессный project lease, in-memory undo/redo, новая draft-пара
  на Save, manifest-last visibility и byte-identical approved;
- discovery B-roll: draft-only intent и заглушка preview, официальный Pexels photo/video contract
  через локальный mock HTTP server, HTTPS/DNS pinning/redirect SSRF, ограниченный поток/MIME,
  timeout/abort/truncation, отсутствие ключа и отсутствие его утечки в ошибках/карточках;
- candidate allowlist: session/scene/query/generation/TTL, cross-session и подменённые ID,
  preview без скачивания полного файла, загрузка только выбранной rendition, stale Save/import;
- provenance v3 с сохранением v1/v2, NFKC/UTF-8 bounds, нативный OCR изображения и трёх кадров,
  недоступный OCR, поздняя отмена, hash-bound разрешение текста и его сброс при замене;
- обязательный текущий полный preview для discovery approval, отказ excerpt/stale/tampered
  preview, явное подтверждение просмотра, OCR/intent gate и race перед публикацией;
- media import: exact-length streaming в owned quarantine, type/size/geometry/duration/disk
  limits, separate visual/audio stream timing without container fallback, even padding after
  autorotate, encoder/output/copy quotas, phase `statfs`, abort/semaphore, real ffprobe/decode,
  WebP/H.264 master + WebM proxy, UUID publication,
  отсутствие auto-select, browser path/hash privacy, общий project lease, durable owner journal,
  hard-exit recovery, late-syscall replacement/tombstone, shutdown escalation и identity-only
  immutable cleanup boundaries;
- approval/render media: descriptor probe/hash, normalized metadata/proxy, silent/audio rules,
  repeated asset/custom face dedup, authoritative faceSrc matching, одноразовый render bundle,
  trusted source-alias contract, безопасный полный rehash при File Provider `ctime`-only drift,
  same-inode source identity, owner-only isolated Remotion `--public-dir`, bounded retry при drift
  во время hash, strict whole-render callback mutation + restore, foreign-root cleanup refusal,
  fail-closed same-size/append/overwrite и `Img`/`OffthreadVideo` envelopes;
- portable opened-media probe: реальные PNG/JPEG/WebP, H.264 MP4 с `moov` в конце и WebM идут
  через opened descriptor + `pipe:0` без host path; Windows-mode filesystem отвергает POSIX
  flags/modes, но всё равно требует regular type, containment, identity и совпадающие bytes;
  отдельный behavioral test доказывает, что directory fsync управляется собственной capability,
  а не `posixPermissions`, и на Windows пропускается только неподдерживаемый directory-handle fsync;
- fail-closed ошибки ENOENT, non-zero, signal и некорректный ffprobe JSON;
- timing regression: NTSC `30000/1001` и `24000/1001` FPS не округляются, число кадров
  считается через `ceil`, а положительный целый `--frames` не превышает длину source;
- повторный ffprobe после reframe и tighten обновляет FPS, по которому строятся props;
- уникальный public media lease каждого render, его cleanup и запрет symlink-escape;
- cache identity: изменение Remotion-кода, lockfile, обычного public resource path или его bytes
  отменяет reuse; меняющийся generated source lease с теми же bytes сохраняет key также без
  расширения и с непривычным расширением;
- safe-zone длинных денежных подписей;
- анимации CTA, воронки, градиента и маркеров соцсетей;
- чистота временной папки: `tests/test-temp-hygiene.test.js` запускает тесты, которые раньше
  оставляли мусор, с отдельными `TMPDIR`/`TEMP`/`TMP` и требует, чтобы папка осталась пустой;
  файл добавляют в его список `HYGIENE_FILES`, когда чинят в нём утечку или когда он запускает
  дочерние процессы, пишущие в `os.tmpdir()`;
- палитра `--autotheme` на синтетических видео: формат токенов и brand accent, seed по известным
  цветам, смешение двух цветов по площади, приглушение серого, кадры из разных окон видео,
  а не повтор первого, и контраст текста 4.5:1; security-регрессия – нет `node-vibrant`/
  `file-type` ниже 21.3.1, быстрый отказ на испорченном ASF, не больше 20×320×320 пикселей
  и имя файла как один аргумент ffmpeg.

Любое исправление бага должно добавлять регрессионный тест его причины.

### Пропорциональная проверка монтажа

Для изменения cut-list, brief или draft-preview сначала запускай только быстрый контур:

```bash
npm run test:video-edit
npm run qa:preview -- --project-dir <project>
```

Focused engine tests нужны при изменении общего `scripts/`, `src/` или `schema/`. Полный
`npm test` запускается один раз после завершения согласованного этапа, а `check:release` и
`smoke:release` - только перед выпуском или merge. Brief-only правка клиентского ролика не должна
сама по себе запускать весь repository gate.

Для waveform и защищённого process boundary отдельно можно запустить:

```bash
node --test tests/review-waveform.test.js tests/process-security.test.js
node --test tests/project-mutation-transaction.test.js
node --test tests/filesystem-capabilities.test.js tests/opened-media-probe.test.js \
  tests/project-workspace.test.js \
  tests/review-draft-save.test.js
node --test tests/review-import-ownership.test.js tests/review-media-import.test.js \
  tests/review-imported-assets.test.js tests/review-server-security.test.js
npm run test:review-ui
```

Project transaction suite запускает независимые Node-процессы для Save против approval и
approval против render writer, убивает владельца после lease/Markdown/JSON/manifest boundaries
и проверяет, что currentBrief всегда указывает на существующий JSON. Отдельно фиксируются
foreign destination collision, stale snapshot conflict и сохранность live/foreign owner bytes.
Также проверяются два initial-draft publisher процесса, обязательный expected snapshot для raw
manifest update и ошибки `readFileSync`/`lstatSync` сразу после manifest rename.

Chromium suite поднимает настоящий loopback-сервер и проверяет read-only/edit DOM, token/origin,
waveform fallback, word-snap drag, накопительное frame-only Arrow movement, Home/End и достижимые
frame-inset slider limits после validate/Undo/Redo, реальные
JPEG/MP4/MOV/M4V/WebM uploads, authenticated proxy playback, отсутствие auto-select, русские
fit/start/audio controls, сохранение preview playhead, derived used interval, silent-video
ограничения, keyboard Tab-order без скрытого file input, реальные Enter/Space file chooser
imports, точную `aria-invalid` boundary-подсветку, pending `aria-busy`, 360px media scroll,
undo/redo, save confirmation, committed-201 refresh failure и внешний `409` с настоящей
перезагрузкой/блокировкой мутаций. Browser DOM дополнительно проверяется на отсутствие project
path, canonical media reference и SHA-256.
Она не заменяет `npm test`: browser и Node suites обязательны отдельно.

Для золотого пути свежего клона отдельно проверь:

```bash
git clone https://github.com/mcdenil-skills/AutoMontage-Agent.git
cd AutoMontage-Agent
npm ci
npm run doctor
npm run demo
```

Одна папка checkout допускает только одну активную сборку: lesson media изолированы в owner-only
`os.tmpdir()` и передаются Remotion абсолютным `--public-dir`, но `tmp/` и legacy-пути остаются
общими. Параллельные проверки запускай в отдельных clone/worktree. Unit и integration tests также
проверяют, что leases не пересекаются, cleanup идемпотентен и удаляет источник после успеха или
ошибки рендера.

Для host filesystem path тест проверяет абсолютный отдельный argv. Ссылки Remotion/public
остаются web-relative и не преобразуются в host path. Capture разрешён только для коротких
ffprobe/JSON-результатов с явным `maxBuffer`.

Job `portable-media-windows` на настоящем `windows-latest` дополнительно запускает переносимые
owner-файлы probe/filesystem/render bundle и точные Windows/real-media подмножества import,
recovery, handoff, final publication и безопасного логирования. Отдельные шаги сохраняют
переносимые подмножества duration/geometry, project transaction и import ownership. POSIX-only
mode/umask, signal/hard-exit границы и rename открытого файла намеренно не выдаются за
Windows-проверку. Import ownership отдельно воспроизводит временные `EPERM`/`EBUSY`/`ENOTEMPTY`:
повтор разрешён только для identity-проверенных пустых tombstone и quarantine root, а чужой или
недоказанный остаток должен сохраниться. Отдельная матрица использует NTFS-подобные inode выше
`2^53`: собственные setup entries очищаются по точному BigInt id, а соседние округляемые id
сохраняются. Отдельный шаг там же запускает каждый файл `tests/pult-*.test.js` – это все
unit-файлы пульта, а не все их случаи: случаи только для POSIX внутри них (симлинки, chmod,
SIGTERM, `/dev/fd`) пропускаются сами через `process.platform === 'win32'`. Node 20 не раскрывает
маску `--test` сам (это появилось только в Node 21), а pwsh не раскрывает маску для внешней
команды – список файлов собирает `(Get-ChildItem tests/pult-*.test.js).FullName` без пайпа:
`scripts/check-release.js` (правило `motion-ci`) отдельно требует, чтобы каждый шаг с
`node --test` на Windows был одной строкой без `;`, `&`, `|` и обратных кавычек, иначе
PowerShell может скрыть код выхода нативной команды за пайпом. Браузерный `pult-ui.spec.js`
в этот шаг не входит и остаётся в `review-ui`. Ещё один шаг запускает настоящие тесты склейки
дублей (`tests/trim-media-real.test.js`, `tests/takes-master-media.test.js`,
`tests/take-pauses.test.js`, `tests/project-takes.test.js`) и черновой нарезки
(`tests/rough-cut-media.test.js`) после проверки кодера `libx264`.
Локально проверяются команды и YAML; hosted Windows run остаётся обязательным pre-merge gate.

Статический guard для `scripts/build.js` запрещает `execSync` и `shell: true`. Опции
`--frames`, `--max`, `--beatSec`, `--brandLock` и `--reframe` проверяются до ffprobe.
Та же граница действует для `finish.js`, `mix-music.js` и `pack-tg.js`: filter values,
FPS, bitrate и resolution имеют конечные диапазоны, а пути остаются отдельными argv.
`tighten.js` и `cut-pauses.js` дополнительно валидируют word/keep intervals; временный
ffmpeg filter script удаляется через `finally` и при успешном, и при аварийном завершении.
`trim-media.js` выбирает форму filter script по версии FFmpeg: `-/filter_complex` для 7+ и
неизвестных git-сборок, `-filter_complex_script` для 6.x.
`tests/trim-media-real.test.js` и `tests/takes-master-media.test.js` запускают настоящий FFmpeg
на сгенерированных роликах и пропускаются без `ffmpeg`, `ffprobe` или `libx264`; настоящие
проверки уровней в `tests/take-pauses.test.js` пропускаются без `ffmpeg` или `libx264`. Перед
изменением склейки прогони их с FFmpeg 7 и FFmpeg 9 в `PATH`; Linux CI добавляет FFmpeg 6.x, а
Windows CI прогоняет их вместе с `tests/project-takes.test.js` на FFmpeg 7.1 и падает, если у
FFmpeg нет `libx264`, чтобы тесты не пропустились молча. Контракт дублей закрывают
`tests/takes-edit.test.js`, `tests/take-pauses.test.js`, `tests/takes-master.test.js`,
`tests/project-takes.test.js` и `tests/takes-pack.test.js`; они входят в `npm run test:video-edit`.
Черновую нарезку (`automontage roughcut`) закрывают два файла, тоже входящие в
`npm run test:video-edit`. `tests/rough-cut.test.js` на фейках ffmpeg/ffprobe проверяет аргументы
`encoder: 'proxy'`, граф склейки как у master, размер 720p (и у повёрнутой телефонной записи –
портрет, а копия в чужом размере отвергается), слот очереди до блокировки проекта и его возврат при
ошибке, отказы без записи в паспорт (имя, ревизия, уже готовая копия, FPS), абсолютный `--edit`,
запись `roughCut` без новой ревизии, `confirm` (`ROUGH_CUT_MISSING`, `ROUGH_CUT_CHANGED` при
подменённой копии, изменённом списке или чужом `expectedSha256`), разбор опций и склонение
«месте/местах». `tests/rough-cut-media.test.js` на настоящем FFmpeg собирает копию из прямого и
повёрнутого на 90° исходника 540×960: `h264`, `yuv420p`, 4 ± 0,08 с, тот же 540×960 без увеличения
и атом `moov` перед `mdat`; Windows CI запускает его в шаге склейки дублей.
`tests/take-pauses.test.js` закрывает уровни, порог паузы, выбор точки разреза, запрет перехода
через другое слово, общие стыки и чтение звука на оси `trim` (в том числе MPEG-TS с поздним звуком);
`tests/takes-master-media.test.js` проверяет на настоящем FFmpeg, что граница внутри звучания
уходит в паузу и окно стыка тихое.
`tests/trim-media-real.test.js` также проверяет дубль с неровными таймстемпами (целое число
кадров после склейки), а `tests/takes-master-media.test.js` проверяет дубль, у которого видео
начинается позже звука, и дубль, взятый назад во времени; оба файла проверены на FFmpeg 6.1,
7.1 и 9.0.
`tests/qa-final.test.js` закрывает финальный QA с заглушками Whisper и ffmpeg: отчёт
`qa/final-*.json|txt` с F1–F5, пропуск F2/F3 без активной расшифровки и F5 с музыкой, звук между
словами, сбой раннера (лог `final QA не выполнен`, отчёт с `error`, код 0 в режиме сборки),
`automontage qa-final` без папки (код 2), вызов из `build.js` для lesson и Dynamic (композиция,
props и public рендера в `--render-json`, строка «финал собран, идёт проверка») и с `--no-final-qa`,
предел времени дочернего процесса (`finalQaTimeoutMs`) и остановку зависшей проверки по таймауту.
Чистый preview и финал из него (#110, D-051):

- `tests/clean-preview.test.js` – полный preview в масштабе 1 без `--crf` и без `draftPreview`,
  `quality: "final"`; фрагмент и 4K – `--crf=28`, надпись вшита, `quality: "draft"`; props чистого
  preview побитно равны props финала;
- `tests/promote-preview.test.js` – продвижение: sha256 финала равен preview, render
  `source: "preview"`, карточка «Готов»; повтор идемпотентен; отказ для черновика, preview до #110,
  фрагмента, половинного размера, другого исходника, подменённых байтов и старого черновика; сбой
  копирования не оставляет полуфинала и сохраняет прежний финал, а при неудачном возврате резервная
  копия прежнего финала остаётся; preview, отличный от показанного при утверждении, не продвигается;
- `tests/final-qa-job.test.js` – фоновый final QA: отсоединённый процесс, тяжёлый слот без lease
  проекта (lease берётся из теста во время проверки), сторож только после слота, `superseded` при
  замене финала, задача прежнего финала не затирает новую, `failed` с освобождением слота, ошибка
  отчёта не выглядит как «предупреждения», состояние для входящих и `--ack-final-qa`;
- `tests/layer-fast-preview.test.js` – условия быстрого пути слоя kit и выбор пути в `runPreview`
  (без Remotion, `--audio-advance-ms 0`; при отказе – обычный рендер);
- `tests/layer-fast-preview-equivalence.test.js` – тяжёлый: настоящий Remotion `ReelScenes` против
  быстрого пути на 3-секундном слое на кадр длиннее ролика (путь перекодирования) – SSIM кадров ≥ 0,97
  с приведением обоих кадров к одному диапазону (Remotion на macOS пишет полный диапазон), включая
  последний кадр; громкость ±0,5 LU; огибающие голоса (220 Гц) и звука слоя (880 Гц) по 20 мс с
  медианой ≤ 1,5 дБ; синхрон по прерывистому голосу – сдвиг не больше окна; длина звука каждого пути в
  пределах 0,1 с от видео. Проверен на ffmpeg 6 (Linux) и ffmpeg 9 (macOS). В `npm test`
  пропускается, запускается в CI-шаге настоящих preview и вручную:
  `node --test --test-concurrency=1 tests/layer-fast-preview-equivalence.test.js`;
- `tests/pult-server.test.js`, `tests/pult-ui.spec.js`, `tests/review-ui.spec.js`,
  `tests/broll-preview-approval.test.js` – «Утверждаю» на чистом preview сразу даёт финал без строки
  «Утверждено», половинный preview остаётся на пути рендера, оверлей «ЧЕРНОВИК» есть до утверждения
  и пропадает после, Review вызывает то же продвижение.

Остальные тесты финального QA и справочника движения:

- `tests/qa-final-transcript-gates.test.js` – чистые гейты F1–F5: нормализация слов, выравнивание
  Майерса (6000 × 6000 слов быстрее 2 с), пороги дублей, пропавших слов, пауз и звука без слов,
  короткая note F3 (первые 8 слов и «… (+N)»), не больше 10 spans;
- `tests/qa-cover-frame-gate.test.js` – G13 «Обложка – кадр 0»: чёрный, однотонный и обычный кадр,
  сбой замера даёт warn; замер `frameStats` на настоящем ffmpeg, если он есть;
- `tests/qa-text-layout-gates.test.js` – G14 (warn за безопасной зоной или при обрезке, стороны и
  пиксели в note, 16:9) и G15 (наложение больше 4 %, подпись и подложка – одна группа);
- `tests/qa-text-boxes.test.js` – выбор кадров, сбор рамок с заглушками Chrome, разметка
  `data-qa-text` в блоках движка, `--render-json`; кейс с настоящим Chrome – только по флагу
  `AUTOMONTAGE_TEST_MOTION_RENDER=1` (см. ниже);
- `tests/motion-craft-instructions.test.js` – справочник `motion-craft.md`: разделы, числа против
  кода `src/motion-kit/` (вход маской 8 кадров, пружины `fly` и `pop`), версия Remotion, ссылки из
  motion-скиллов и `AGENTS.md`, копии `motion-reel`, без длинного тире и личных путей.
`tests/project-clean.test.js` закрывает `automontage clean`: правила уровней `renders` и
`archive`, сохранение финала, оригинала и активной ревизии, прокси b-roll и материалов текущего ТЗ,
копий спикера без исходника рядом, ревизий legacy-проекта, текущего preview и видео карточек пульта;
пропуск проектов, не готовых в пульте, свежих, заблокированных, нечитаемых и с нечитаемой папкой;
симлинки при планировании и удалении, файлы, появившиеся после отчёта, ошибку удаления одного
файла, отчёт без `--yes` и вызов через `automontage clean`. Чистка одного ролика (#113):
`--project` удаляет только файлы этой папки (и в форме `projects/<папка>`), свежий финал
чистится через `--project`, а общий запуск пропускает его как «менялся 0 дн. назад»; явный
`--min-age-days` действует; lock и открытые правки пульта по-прежнему блокируют; на уровне archive
остаются финал, текущее ТЗ, слой текущего ТЗ и исходники; имена вне `projects/` отклоняются.
Подсказка `cleanupHint`/`printCleanupHint` даёт строку с размером и точной командой, молчит при
0 байт, неготовом ролике и сбое подсчёта, появляется сразу после продвижения preview в финал;
`scripts/build.js`, `scripts/motion/build.js` и `approve-brief.js` печатают её после финала.
`tests/pult-agent-rules.test.js` проверяет правило в `AGENTS.md` и навыках: после финала и QA
агент всегда предлагает чистку этого ролика и удаляет только после явного «да».
Chunk-render проверяет positive integer `totalFrames/--chunk`, рендерит part во временный
соседний MP4 и публикует его rename только после успешного Remotion exit.
Resume cache v2 адресуется SHA-256 от composition, канонизированных props, source/audio
identities, диапазонов, Remotion options, всего `src/`, `package.json` и `package-lock.json`.
Тесты меняют JSX byte, referenced b-roll и package metadata, проверяют, что каждый случай
инвалидирует key, а неиспользуемый `public/` файл – нет. Для public media фиксируются только
contained regular files, отсортированные по JSON pointer; traversal не читается, symlink в
`src/` или на любом сегменте public media отклоняется. Descriptor сохраняет порядок ключей,
который получает Remotion, поэтому перестановка props тоже меняет key. Одинаковые bytes в разных
generated `.automontage/<lease>/source.<ext>` дают одинаковый resume key, но byte-identical
обычные b-roll A и B сохраняют разную наблюдаемую path identity.
Manifest разрешает reuse только при совпадении range/hash/size/frames.

## 2. Проверка окружения

```bash
npm run doctor
```

Команда проверяет Node.js 20+, Python 3, ffmpeg и установленные зависимости. Связку
faster-whisper + PyAV она проверяет настоящим декодированием короткого WAV из памяти: импорт
проходит и при несовместимой PyAV 19, а транскрипция падает (#98). Для Review import
она отдельно ищет `libwebp`, `libx264`, `libvpx`, `libopus` и AAC. Если системная сборка не
содержит нужный encoder, базовые поддерживаемые операции остаются доступны, но полный acceptance
запускать нельзя. На macOS полную сборку можно выбрать без удаления системной:

```bash
brew install ffmpeg-full
AUTOMONTAGE_FFMPEG_DIR="$(brew --prefix ffmpeg-full)/bin" npm run doctor
```

Chromium нужен только для browser tests и пересборки PNG через Playwright, не для обычного
рендера.

## 3. Воспроизводимый демо-рендер

```bash
npm run demo
```

Демо пишет MP4, transcript и captions только в игнорируемый `out/`. После прогона
`git status --short` не должен показывать новые изменения в `src/data/`.

Демо использует небольшие файлы из `examples/`, не требует API-ключей и не скачивает
Whisper-модель. Проверить, что созданный MP4 открывается и содержит звук.

## 4. Проверка монтажных листов

Для Dynamic до Remotion:

```bash
node scripts/validate.js path/to/scenario.json
node scripts/quality-gate.js path/to/scenario.json
node scripts/dynamic-gate.js path/to/scenario.json path/to/transcript.json
```

В обычном `scripts/build.js` эти гейты вызываются автоматически. Ошибку схемы или
качества нужно исправлять до полного рендера.

## 5. Проверка lesson-процесса

Пользовательский маршрут по Review Workbench и финальному MP4 описан в
[docs/REVIEW-WORKBENCH.md](docs/REVIEW-WORKBENCH.md); ниже - техническая проверка того же контура.

1. Запустить `--template lesson --project "Test lesson"` без `--brief`.
2. Убедиться, что созданы project-папка, локальный транскрипт, Markdown и JSON со статусом
   `draft`, а Remotion не стартовал.
3. Проверить исправления распознавания, сцены, тексты, таймкоды и кадрирование.
4. Собрать настоящий draft-preview командой `automontage preview`, проверить H.264/AAC,
   геометрию (1080p – полный размер без вшитой метки, 4K – половинную с меткой «ЧЕРНОВИК»),
   точный FPS, полный decode и full/excerpt range.
   Искусственный сбой Remotion/finish/music обязан сохранить прежний `current-preview.mp4`.
5. В Review проверить отдельные плееры **«ИСХОДНИК»** и **«СМОНТИРОВАННЫЙ ПРЕДПРОСМОТР»**;
   `/media/current-preview` требует token, поддерживает Range и отклоняет hash/symlink replacement.
6. Только после явного утверждения создать approved-копию через
   `scripts/project/approve-brief.js`.
7. Рендерить локальным исходником через `--project-dir`, `--brief` и `--version-label`.
8. Отдельно проверить, что draft, другой source, тема или аспект блокируются финальным render.

Для реальной проверки Review используй только копию fixture/project workspace. До запуска сними
SHA-256 `project.json`, всех brief и approved-файлов. Read-only сессию закрой и подтверди те же
bytes. В `--edit` перенеси одну общую границу, загрузи image, silent video и audio video, проверь,
что upload ничего не выбрал сам, назначь четыре b-roll сцены (`image`, `mute`, `mix`, повторный
`replace`) и Save; должны появиться одна новая draft Markdown/JSON-пара и одна manifest entry,
а approved hash остаться прежним.
Утверждай новую draft отдельным явным действием в Review либо через `approve-brief.js`, затем
рендери `--brief` и выполни полный decode, ffprobe и визуальную проверку контрольных кадров.
Для discovery нужен текущий полный preview и подтверждение просмотра. Поиск, импорт и Save
никогда не запускают approval или final render.
7. Убедиться, что повторный рендер создаёт новый `renders/vNN-<label>/`, не стирая прошлый.
8. Убедиться, что `final/<slug>.mp4` совпадает с последним успешным рендером.
9. При искусственном сбое render/finish/music/publish проверить статус `failed`, прежние
   `latestRender` и canonical final.

Полные команды – в `docs/TEMPLATES.md`.

### Фокусная матрица video b-roll

```bash
node --test \
  tests/media-duration-geometry.test.js \
  tests/media-probe.test.js \
  tests/review-media-import.test.js \
  tests/review-media-process.test.js \
  tests/review-commands.test.js \
  tests/review-draft-save.test.js \
  tests/lesson-brief.test.js \
  tests/render-media-bundle.test.js \
  tests/scene-broll-media.test.js \
  tests/scene-broll-overlay.test.js \
  tests/scene-media-sync.test.js

npm run test:review-ui -- --grep \
  "preview position|used interval|boundary slider|committed import|large media|pending validation|m4v|failed media import"
node --test tests/video-broll-e2e.test.js
AUTOMONTAGE_FFMPEG_DIR=/opt/homebrew/opt/ffmpeg-full/bin \
  node --test tests/custom-face-media-real.test.js
```

`custom-face-media-real.test.js` создаёт main video с тоном 440 Hz и двухцветный custom video
с собственным тоном 880 Hz. Три последовательных двухсценовых CLI/Remotion render на реальном
File Provider обязаны показать вторую половину custom video по глобальному таймкоду, сохранить
440 Hz через обе сцены, не добавить 880 Hz и удалить каждый одноразовый bundle. В обычном
`npm test` этот тяжёлый acceptance честно skipped; перед завершением изменения его запускают
отдельной командой без skip.

`media-duration-geometry.test.js` создаёт настоящие пары video 1 s/audio 3 s и video 3 s/audio
1 s, нечётные landscape/portrait и rotation fixture. Проверка требует visual `durationSec`,
отдельный `audioDurationSec`, trim длинного audio, сохранение короткого audio и even geometry
без crop/distortion. Она также доказывает, что короткий audio отклоняет только overrun
`replace` до новой revision/render, а допустимый interval проходит Save → approval → короткий
Remotion render. Тест использует `AUTOMONTAGE_FFMPEG_DIR`, ffmpeg-full на macOS или системные
ffmpeg/ffprobe и пропускается только если этих бинарников действительно нет.

Реальные importer-регрессии генерируют JPEG и VP8/Opus WebM локально в временной папке,
проверяют полный decode нормализованных master/proxy и SHA-256. Настоящий WebM, переименованный
в JPEG, отклоняется по содержимому. Нужна полная сборка FFmpeg с `libwebp`, `libx264`, `libvpx`
и `libopus`: урезанный бинарник FFmpeg внутри Remotion не заменяет зависимость для импорта.

`review-media-import.test.js` отдельно проходит каждую границу свободного места: initial,
master, proxy, preview publication и canonical publication. Для каждой ожидаются один `507`,
owned cleanup и успешный retry; exact quota boundary проходит, превышение после close даёт
`MEDIA_IMPORT_OUTPUT_QUOTA_EXCEEDED`, а опасная арифметика отклоняется до запуска encoder.

Последняя команда — обязательный локальный acceptance без mock ffmpeg, Remotion, Review server,
Save, approval или render bundle. Она сама создаёт маленькие JPEG/silent/audio fixtures и
временный project под `tmp/video-broll-acceptance/`, проходит настоящий браузерный upload,
Save → Approve → Render, полностью декодирует итог, делает ffprobe, измеряет тоны до/внутри/после
`replace`, сверяет старые bytes/manifest entries и пишет `evidence/contact-sheet.png` +
`evidence/result.json`. Успешный dedicated run обязан показать `1 pass, 0 fail, 0 skip`; отсутствие
`libwebp` является ошибкой окружения, а не основанием пропустить acceptance.

Тяжёлый E2E-файл намеренно отмечается skipped только внутри общего `npm test`, чтобы обычный
Node CI не требовал Chromium/Remotion render и Homebrew-сборку ffmpeg. Это не completion gate:
перед завершением feature его всегда запускают отдельной командой выше.

## 6. Визуальная и медиапроверка финала

Для заметного изменения сцен или пайплайна:

- сделать still/короткий рендер до полного;
- посмотреть начало, каждую смену сцены, середину и финал;
- проверить обе ориентации, если менялась адаптивная раскладка;
- убедиться, что лицо, текст и маркеры соцсетей внутри safe-zone;
- сравнить A/V-синхрон в начале, середине и конце;
- декодировать итог целиком через ffmpeg и проверить параметры через ffprobe;
- проверить громкость и отсутствие обрыва музыки/голоса.

`pack-tg.js` требует video и audio stream с конечными start/duration. Разница start или
duration в 80 мс и больше является ошибкой с ненулевым exit code; 79 мс ещё проходит.

Готовность означает не только зелёные тесты: итоговый MP4 должен открываться, полностью
декодироваться и визуально соответствовать утверждённому монтажному листу.
Для chunk-render отдельно сверяется `nb_read_frames`: он должен точно равняться запрошенному
`totalFrames`, включая последний неполный chunk.

Для локальной миграции существующего ролика дополнительно проверяется наличие исходника,
истории brief, всех перенесённых версий рендера, превью и принятого финала в одной игнорируемой
project-папке. Старые артефакты в `out/` при миграции не удаляются.

### Preview/final equivalence и benchmark

```bash
npm run test:video-edit
node --test tests/preview-final-equivalence.test.js
node scripts/benchmark-preview.js \
  --fixture 'horizontal-60s::/absolute/horizontal.props.json::/absolute/horizontal/public' \
  --fixture 'vertical-60s::/absolute/vertical.props.json::/absolute/vertical/public' \
  --output /tmp/automontage-preview-benchmark.json
```

Каждый benchmark выполняет cold preview, второй warm preview и final через одну композицию
`ReelScenes` и одинаковый `finish.js`; в preview меняются только утверждённые scale 0.5, CRF 28
и watermark (черновой preview 4K; чистый полный 1080p preview с финалом совпадает по props и
после утверждения продвигается в финал без рендера, D-051). Поля времени измеряют wall clock именно Remotion render-фазы: общий finishing всё
равно выполняется и его результат участвует в equivalence, но почти постоянная аудиообработка не
выдаётся за ускорение графического рендера. `previewToFinalRatio` равен
`previewWarmMs / finalMs`, поэтому критерий «не менее чем вдвое быстрее» означает значение
`<= 0.5` отдельно для horizontal и vertical 60-second fixture. JSON с машинными временами
остаётся локальным и не коммитится.

Для трёх контрольных таймкодов preview масштабируется до final geometry алгоритмом Lanczos.
На обоих кадрах чёрным закрывается только документированная верхняя правая зона watermark:
30% ширины × 16% высоты; всё остальное сравнивается через FFmpeg SSIM. Порог `0.965` учитывает
половинный raster и H.264, но достаточно строг, чтобы падать при другой раскладке, тексте,
шрифте, b-roll frame или цветах темы. Любой один кадр ниже порога делает gate красным.

## 7. CI

`.github/workflows/ci.yml` сохраняет обычный Node 20 job с `npm ci`, `npm run check:privacy`,
установкой Playwright Chromium, `npm test` и `npm run check:release` на pull request и push в `main`.
Chromium нужен тестам лид-магнитов, входящим в `npm test`. Отдельный browser job выполняет
`npm ci --no-audit --no-fund`, устанавливает Playwright Chromium и запускает
`npm run test:review-ui`. Оба Linux job явно устанавливают системный FFmpeg, проверяют
`ffmpeg`, `ffprobe`, `libwebp`, `libx264`, `libvpx`, `libopus` и AAC до тестов: отсутствие
реального media toolchain является ошибкой окружения, а не скрытым skip. Поэтому browser setup
не может скрыть обычную Node-регрессию. Windows job ставит фиксированный FFmpeg 7.1.1 с
обязательной проверкой checksum и запускает только переносимые probe/import/recovery/Save/
approval/final-publication tests и сборку motion-слоя с границей `plan.js`; полный POSIX-контракт
остаётся в Linux `npm test`.
Release-checker проверяет committed current tree без base и работает с shallow checkout.
Отдельный job устанавливает закреплённый Gitleaks CLI и сканирует полную Git-историю на секреты
без отдельной лицензии GitHub App для организации.
CI запускает синтетические Review acceptance и полный 30-секундный motion-demo без API-ключей.
Клиентские рендеры с исходниками и приватными темами проверяются локально.

## 8. Release candidate

```bash
npm run check:release
npm run check:release -- --tree HEAD --base origin/main
npm run check:release -- --release
npm run smoke:release
npm run test:review-ui
npm pack --dry-run
```

Перед commit можно проверить именно staged candidate, а не рабочую папку:

```bash
CANDIDATE_TREE="$(git write-tree)"
node scripts/check-release.js --tree "$CANDIDATE_TREE" --base <release-base>
# Для публикации добавь --release и заранее опустоши [Unreleased].
```

`check:release` читает файлы через `git ls-tree`/`git show`, поэтому проверяет точный
Git-объект и игнорирует незакоммиченные пользовательские файлы. Обычный development-check
разрешает pending notes в `[Unreleased]`; флаг `--release` включает строгую проверку кандидата.
С версии 1.7.0 gate также требует motion schema, зарегистрированную MotionReel-композицию,
CLI, публичный навык, валидный neutral draft demo со всеми восемью сценами и CI-покрытие:
Windows audio probe/workspace плюс Linux motion smoke без secrets. Каждый Windows Node suite
выполняется отдельным run-step: последующая успешная native-команда не может скрыть ранний отказ. Эти проверки читают
кандидат как данные; реальные CLI help и renderer проверяет отдельный smoke.
Current-tree правила
сверяют версию, Node engines, env-декларации, локальные Markdown-ссылки во всех живых
руководствах и навыках, приватные id,
версионные release notes и полный бинарный инвентарь `ASSETS.md`. Для release candidate
`CHANGELOG.md` обязан содержать ровно одну dated-секцию текущей версии вида
`## [X.Y.Z] - YYYY-MM-DD` с реальной UTC-календарной датой; `[Unreleased]` в этот момент полностью пуст.
В version section нужны хотя бы один `###` подраздел и bullet, а для patch-версии – `### Исправлено`.
Каждый tracked public binary (изображение, видео, аудио или шрифт) требует полную строку с repo-relative
путём в `ASSETS.md`.
Исторические `HANDOFF.md`, `PLAN.md`, `docs/STEP-*`, `docs/PHASE4-adaptive.md`,
`docs/UPGRADES.md`, датированные `docs/research/` и `docs/superpowers/{plans,specs}/` остаются
снимками своего времени: release-check не требует чинить их старые относительные ссылки.
При наличии `--base` добавляется diff-проверка
публичной пунктуации; если history/ref недоступен, ошибка содержит команду fetch.

`smoke:release` передаёт дочерним процессам только системное окружение и optional FFmpeg path;
provider keys, voice ID, `THEMES_EXT` и `NODE_OPTIONS` не наследуются, включая probe/decode.
Регрессия запускает реальные дочерние tool-fixtures и проверяет отсутствие закрытого sentinel
при сохранении выбранного PATH. Он рендерит 75 кадров
`examples/lesson-neutral-approved.json`, затем через project API создаёт отдельный Dynamic
workspace и рендерит его через `--project-dir`. Для обоих финалов обязательны video/audio,
A/V drift меньше 80 мс, ровно 75 кадров и полный decode. У project-финала SHA-256 должен
совпасть с `renders[]`-версией, выбранной `latestRender`. Скрипт оставляет артефакты для
осмотра, печатает пути финалов и подтверждает неизменность защищённых
`src/data/captions.js` и `src/data/transcript.json`.

Третий путь вызывает реальный `automontage demo --motion`, полный preview, preview QA,
отдельное approval синтетического fixture и approved-only final. Финальный MP4 обязан содержать
ровно один H.264 video и один AAC audio stream, 1080×1920, 30 FPS, 900 кадров и 30 секунд.
Проверяются полный decode и hash выбранного render; кадры всех восьми сцен и metadata остаются
в `out/release-smoke/`. CLI help проверяется запуском установленного CLI. `tests/env.test.js` проверяет nested/hoisted
npm layout, ожидаемую package identity и запрет bin symlink за пределы dependency.
`tests/remotion-package.test.js` выполняет настоящий Webpack bundle JSX под `node_modules` и
проверяет, что исключение ограничено только собственным `src`, без соседних пакетов.
`npm run smoke:release -- --motion-only` запускает только этот путь, включая Linux CI.
Это автоматическое approval только нового синтетического демо; команда не принимает клиентский
workspace. Обычное пользовательское approval по-прежнему требует явного согласия владельца.

### Чистый клон кандидата

Финальная проверка выполняется не в рабочей папке, а из нового локального clone без hardlinks:

```bash
RELEASE_CHECK_DIR="$(mktemp -d)"
git clone --local --no-hardlinks . "$RELEASE_CHECK_DIR/AutoMontage-Agent"
cd "$RELEASE_CHECK_DIR/AutoMontage-Agent"
npm ci --no-audit --no-fund
npm run doctor
npm run check:privacy
npm run check:release
npm audit --audit-level=high
npm test
npm run demo
npm run smoke:release
npm pack --dry-run
```

Для проверки именно поставляемого npm-пакета создай tarball через `npm pack`, установи его
в пустой каталог (`npm install <tarball> --no-audit --no-fund`) и выполни там
`node node_modules/automontage-agent/scripts/smoke-release.js --motion-only`.
Не копируй `.env`, provider keys и приватную тему. Зависимости и Remotion browser предварительно
устанавливаются с доступом к сети; само демо использует только локальные синтетические ресурсы.

`tests/package-privacy.test.js` отдельно читает реальный npm packlist: публичные CLI, batch-guide,
skill и `.env.example` обязаны присутствовать, а `docs/superpowers/`, project workspace, рендеры
и локальная память обязаны отсутствовать. Это закрывает файлы, которые не отслеживаются Git, но
физически лежат рядом с checkout и без `.npmignore` могли бы попасть в архив.

Проверь начало, середину и конец neutral demo: в кадре и звуке не должно быть человека,
клиентского скриншота, частной темы или логотипа без строки в `ASSETS.md`. В отчёт релиза
попадают только общие результаты команд; локальные каталоги, имена исходников и hashes клиентов
не копируются.

## 9. Проверка секретов и зависимостей

```bash
npm run check:privacy                         # всё отслеживаемое публичное дерево
node scripts/check-public-privacy.js --staged # точные bytes будущего коммита
gitleaks git --staged --redact=100      # что готовится в ближайший коммит
gitleaks git . --log-opts=--all --redact=100  # вся история и все локальные ветки
npm audit                               # известные проблемы зависимостей
```

`check:privacy` блокирует клиентские project/output/memory-файлы, приватные `.env`, абсолютные
локальные пути и бинарные медиа без полной шестиколоночной записи в `ASSETS.md`. Режим
`--staged` читает содержимое прямо из Git index, поэтому безопасная незакоммиченная копия файла
не может скрыть утечку в staged blob. Gitleaks решает другую задачу: ищет API-ключи, токены и
пароли. Перед публичным коммитом обязательны обе независимые проверки.

Перед публикацией npm-архива дополнительно запускай `npm pack --dry-run` и
`node --test tests/package-privacy.test.js`: Git privacy gate проверяет репозиторий, но не является
списком содержимого package tarball.

Локальный `.githooks/pre-commit` сначала выполняет staged privacy-check, затем Gitleaks.
Активировать hook один раз: `git config core.hooksPath .githooks`. Реальное совпадение нельзя добавлять в
allowlist: сначала удалить секрет из staged-файлов и немедленно перевыпустить ключ, если
он уже успел попасть в коммит или удалённый репозиторий.

CI блокирует high/critical уязвимости командой `npm audit --audit-level=high`.
Dependabot еженедельно проверяет npm-пакеты и используемые GitHub Actions. Все actions в
workflow закреплены по неизменяемому commit SHA, чтобы плавающий тег нельзя было незаметно
подменить.

Полный `npm audit` сейчас должен быть без находок. `tests/palette-security.test.js` не даёт
вернуть в `package-lock.json` цепочку `node-vibrant` и `file-type` ниже 21.3.1: проверка сама
сверена на вредном и легитимном lock-файле.


## 10. B-roll Discovery: локальный acceptance

Все быстрые контракты работают без ключа Pexels. HTTP fixtures проверяют официальный формат
ответа через явно внедрённый тестовый transport; production host/DNS admission остаётся включён.
В CI нет live-поиска, ключей и платных вызовов.

```bash
node --test tests/broll-intent.test.js
node --test tests/broll-remote.test.js tests/broll-pexels.test.js tests/broll-candidates.test.js tests/broll-config.test.js
node --test tests/broll-provenance.test.js tests/broll-text-scan.test.js tests/review-imported-assets.test.js tests/review-media-import.test.js tests/review-media-process.test.js
node --test tests/broll-discovery.test.js tests/broll-review-security.test.js tests/broll-approval.test.js
node --test tests/broll-preview-approval.test.js
node --test tests/broll-render-env-security.test.js tests/env.test.js
npm run test:review-ui
npx remotion browser ensure
node --test --test-concurrency=1 tests/broll-preview-e2e.test.js tests/video-broll-e2e.test.js tests/custom-face-media-real.test.js tests/layer-fast-preview-equivalence.test.js
node scripts/broll/live-acceptance.js
```

`npx remotion browser ensure` заранее скачивает браузер Remotion. Без него на свежей установке
первый настоящий preview качает браузер внутри ожидания теста, и скорость сети решает исход теста.
`tests/broll-preview-e2e.test.js` ждёт само preview-задание, а не галочку в интерфейсе: сбой
preview сразу роняет тест с кодом ошибки и хвостом вывода `preview.js`.

Нужна полная сборка FFmpeg с WebP/H.264/VP8/Opus/AAC, а для нативного OCR - Tesseract с локальным
`eng` language pack. На Ubuntu CI устанавливает `ffmpeg tesseract-ocr tesseract-ocr-eng`.
Отсутствующий OCR не препятствует поиску/Save/preview, но даёт `unavailable` и требует явного
разрешения после просмотра перед approval. Проверка отсутствующего инструмента выполняется
отдельным тестом всегда; пропуск нативного OCR-теста должен быть явно отражён в отчёте.

`npm run test:review-ui` включает прежний ручной импорт и новую полку. Настоящий E2E отдельно
проверяет выбранный локальный asset, сохранение draft, excerpt/full Remotion, явный approval,
final render и полный decode. Такие рендеры запускаются последовательно, чтобы не делить legacy
render временные файлы. Успех mock-плеера не засчитывается как Remotion acceptance.

Live-команда без ключа печатает ровно `SKIPPED: PEXELS_API_KEY is not configured`.
Это единственный пропуск внешнего acceptance; локальные unit, HTTP contract и браузерные проверки
продолжаются. При ключе команда выполняет бесплатный поиск фото/видео и ограниченный preview.
Полную rendition она импортирует только при явном `--select image:<id>` или `--select video:<id>`
и `--project-dir <fixture-project>`. Она не утверждает brief и не рендерит финал.

Для необязательного semantic reranker есть отдельный [воспроизводимый эксперимент](docs/research/2026-09-08-broll-reranking-benchmark.md).
Его Python/model dependencies не входят в основной монтаж или CI; текущий default - релевантность
провайдера. Openverse-эксперимент не заменяет live acceptance Pexels.

## MotionReel: сцены, тайминг и кириллица

Быстрые проверки без браузера:

```bash
node --test tests/motion-brief.test.js tests/motion-timing.test.js tests/motion-render.test.js
```

Проверяются metadata из narration props, единственный root Audio, глобальные Sequence,
локальная последовательность node → connector → node, точное завершение счётчика,
однокадровые сцены, семь контрактов на максимальной длине кириллицы, caption opt-in,
watermark и media trim/mute/replace.

Обязательная при изменении motion-layout проверка настоящим Remotion/Chromium:

```bash
AUTOMONTAGE_TEST_MOTION_RENDER=1 \
AUTOMONTAGE_MOTION_FRAMES_DIR="$PWD/out/motion-frames" \
node --test tests/motion-render.test.js
```

На macOS перед запуском использовать полный FFmpeg:
`PATH=/opt/homebrew/opt/ffmpeg-full/bin:$PATH` и
`AUTOMONTAGE_FFMPEG_DIR=/opt/homebrew/opt/ffmpeg-full/bin`.
Тест генерирует локальные PNG/WAV fixtures без ключей, получает реальную metadata MotionReel,
рендерит все восемь сцен с максимальным текстом и ещё раз с длинными непрерывными `Щ` и
явной подписью. Проверяет DOM-границы текста, caption и safe-zone, а также одну строку
для числа. Дополнительные кадры показывают ранний hook, шаги/connector, середину счётчика
и вход CTA. PNG и `layout-measurements.json` остаются в указанной игнорируемой папке;
без неё артефакты временные. Проверка отключена в обычном Node suite, чтобы тот не требовал
Chromium и полного FFmpeg; перед завершением renderer-задачи её запускают отдельно.

Горизонтальная раскладка 16:9 проверяется так же, отдельным тестом:
`tests/motion-horizontal-scenes.test.js` (без браузера: вертикальная разметка всех сцен
совпадает с прежней по SHA-256, в 1920×1080 у каждой сцены своя раскладка, медиа-карточка
вписывает видео) и тяжёлый `tests/motion-render-horizontal.test.js` под тем же
`AUTOMONTAGE_TEST_MOTION_RENDER=1`: рендер MotionReel 1920×1080, все восемь сцен с максимальным
текстом и непрерывными `Щ`, каждый текст и вся раскладка внутри safe-зоны 16:9
(x=80…1840, y=60…1020), без вертикального переполнения, портретная картинка в медиа-карточке
вписана. Тяжёлые рендер-тесты запускают по одному, не параллельно.


## Motion workflow: audio → preview → approval → final

```bash
node --test tests/motion-workflow.test.js tests/review-compatibility.test.js tests/qa-preview.test.js tests/cli.test.js
node --test tests/qa-motion-preview-gates.test.js tests/music-ducking.test.js tests/qa-mix-gates.test.js
node --test tests/motion-workspace-privacy.test.js tests/motion-media-preflight.test.js
AUTOMONTAGE_TEST_MOTION_WORKFLOW=1 node --test tests/motion-workflow-media.test.js
```

На macOS media-проверки запускаются с FFmpeg, содержащим нужные codecs:
`PATH=/opt/homebrew/opt/ffmpeg-full/bin:$PATH` и
`AUTOMONTAGE_FFMPEG_DIR=/opt/homebrew/opt/ffmpeg-full/bin`.

Быстрые проверки покрывают CLI, local transcription scaffold, draft watermark, stored-kind
маршрутизацию, обязательный полный просмотр, hashes narration/draft/preview, byte-immutable
approved JSON, labels/history, rollback, stale QA/Review, media symlink/hash и защищённую музыку.
Изолированный Git consumer проверяет игнорирование narration/transcript/draft/manifest при
default/explicit пути, сохранение прежних ignore-правил, отказ root/tracked/symlink путей и
отсутствие частичных файлов при сбое fsync/подмене ignore. Реальные короткие MP4 проверяют
отказ silent `mix`/`replace`, выход trim за конец видео/replace audio, повторный scene с другим
trim и допустимые video modes до renderer, публикации preview и QA.
Schema-valid сцены без `audioMode`/`trimStartSec` проходят как `mute`/`0`, сохраняя bytes/SHA
approved brief; короткие клипы и явные silent `mix`/`replace` продолжают отклоняться.
Регрессии гонок проверяют narration A→B→A при копировании preview и поздние правки approved/draft
во время последнего narration hash, fsync MP4, rename MP4 и fsync manifest. При отказе сохраняются
прежний final и `latestRender`, а созданные staging/backup-файлы удаляются.
Барьер motion-preview (D-049) проверяют `qa-motion-preview-gates.test.js` – парсеры настоящего
stderr ffmpeg (`blackdetect`, итог `ebur128`) и JSON ffprobe, вердикт каждой проверки, хвостовое
затемнение как исключение, `skipped` громкости у фрагмента, запись `qa/motion-preview-<label>.json`,
`qa/` как ссылка и настоящий ffmpeg на синтетическом ролике с чёрной дырой и звуком 44,1 кГц – и
`motion-workflow.test.js`: чистый preview публикуется и пишет отчёт, чёрная дыра, громкость вне
−14 ± 1 LUFS и 44 100 Гц останавливают публикацию и оставляют прошлый preview, фрагмент
пропускает громкость. `music-ducking.test.js` и `qa-mix-gates.test.js` закрепляют, что
`mix-music.js` после микса повторяет `loudnorm` финиша и пишет 48 кГц (настоящий микс громкой
музыки остаётся в −14 ± 1 LUFS).
Motion Review дополнительно проверяется через настоящий HTTP server: audio MIME, безопасный
state и отказ от неподдержанных edit-команд. Legacy lesson tests остаются обязательными.

Opt-in media regression создаёт WAV и MP4 локально, вызывает настоящие CLI preview/approval/final
и проверяет все семь типов сцен, 1080×1920/30 FPS/9 sec, полное декодирование и narration audio.
Цвета пикселей доказывают default trim `0` и explicit `trimStartSec=1`; спектр 440/880 Hz проверяет mute/mix/replace и возврат
озвучки после replace. Mute использует настоящий silent MP4 и сохраняет narration.
Девять контрольных кадров и draft watermark сохраняются при заданном
`AUTOMONTAGE_MOTION_E2E_DIR` (каталог должен существовать); без него временные файлы удаляются.
Никаких provider calls, ключей или личных медиа этот тест не требует.

## Ролик без речи: `--music-only` и навык ai-promo

```bash
node --test tests/motion-music-only.test.js tests/ai-promo-skill.test.js
```

`motion-music-only.test.js` проверяет, что `--music-only` не запускает Whisper, пишет
`words.json` равным `[]` и scaffold с `audioRole: "music"`, отклоняет несовместимые флаги
и повторы, запрещает `brief.music` при `audioRole: "music"`, продолжает созданную папку через
`--project-dir` и печатает точную команду продолжения при пустой расшифровке речевого маршрута.
Старые brief без `audioRole` проходят без изменений. `ai-promo-skill.test.js` проверяет навык:
frontmatter, adapters в `.agents/`, `.claude/`, `.codex/`, ссылки на references и шаблон,
правила бюджета кредитов, согласия на внешность и отсутствие токенов, личных путей и CDN-ссылок.

Project-local пакет такого ролика подключается одной `media`-сценой с `frame: "full"`.
Гейты L и G8 к preview ролика без речи не применяются, но его, как любой motion-reel preview,
перед публикацией меряет автоматический барьер motion-preview (см. `docs/MOTION-KIT.md`, D-049):

```bash
ffprobe -v error -show_entries stream=codec_type,width,height,avg_frame_rate,r_frame_rate,sample_rate,duration:format=duration -of json <preview>
ffmpeg -hide_banner -nostats -v info -i <preview> -map 0:v:0 -vf blackdetect=d=0.1:pix_th=0.10:pic_th=0.999 -map 0:a:0 -af ebur128=peak=true:framelog=verbose -f null -
```

Порог: геометрия и FPS preview, ровно один аудиопоток 48000 Гц; нет полностью чёрных кадров, кроме
появления из темноты до 1 с в начале и затемнения до 1,5 с в самом конце; Integrated −14 ± 1 LUFS, True Peak ≤ −1,5 dBTP (только на
полном preview). Любой ❌ – preview не опубликован, отчёт в `qa/motion-preview-full.json`.
Вручную по [чек-листу ai-promo](skills/ai-promo/references/qa-checklist.md) остаются final
(те же ffprobe, `blackdetect=d=0.1:pix_th=0.10:pic_th=0.999` и `ebur128`) и всё, что видно только глазами. Контактный
лист (кадр в секунду: `-vf fps=1,scale=216:-1,tile=6x5` покрывает 30 с) просматривается целиком:
текст в safe-zone, нет артефактов генерации и чужих логотипов. Final после утверждения
проверяется так же. Строка `soundtrack mean <x> dB` из `node scripts/qa-preview.js` – это
`mean_volume` источника в dBFS, а не LUFS: громкость сверяется только по `ebur128`.

## Необязательная ElevenLabs-озвучка

```bash
node --test tests/elevenlabs-voice.test.js tests/public-privacy.test.js tests/broll-render-env-security.test.js tests/cli.test.js
```

Тесты ElevenLabs обращаются только к локальному mock HTTP server: проверяются официальный путь
и request shape, base64, кириллица/Unicode, canonical word timing, ключ кэша, отсутствие повторного
запроса при cache hit, явное согласие на расходы, timeout до headers/во время body, HTTP/network
ошибки без секретов, redirects и конкурирующие запросы. Готовый кэш проверяет hashes аудио/слов;
испорченный или незавершённый кэш останавливает работу. Подмена workspace и удаление `.gitignore`
во время ответа не позволяют опубликовать provider output. Privacy tests читают staged bytes,
ловят непустые настройки в env/JSON и оставляют пустые примеры рабочими. Реальный Remotion env
loader проверяет отсутствие ElevenLabs key/voice ID в браузере. Live API и оплаченных тестов нет.

Cache security-регрессии подменяют cache directory на symlink перед temp open, удаляют ignore
при записи аудио, при публикации receipt и последнем directory fsync. Отказ не оставляет
provider outputs снаружи или незавершённые опубликованные файлы внутри. Instrumented filesystem
проверяет fsync полной новой цепочки, parent entries, ignore и attempt до fetch и каталога кэша
после final links (directory fsync применяется на POSIX). Отдельная подмена кэшированного аудио
на первом probe не допускает words/draft с чужой записью. Staged privacy проверяет многострочные
YAML values и TOML triple-quoted strings рядом с пустыми значениями и placeholders.

## Офлайн motion-reel demo и публичный навык

```bash
node --test tests/motion-demo.test.js tests/neutral-fixtures.test.js tests/public-privacy.test.js
automontage demo --motion
automontage preview --project-dir projects/motion-demo --brief brief/v01-draft.motion.json
node scripts/qa-preview.js --project-dir projects/motion-demo
```

Демо генерирует 30 секунд mono PCM WAV (тестовые тоны, не речь), нейтральную PNG и
иллюстративные таймкоды. JSON проходит настоящую motion schema; порядок содержит ровно
`kinetic-title`, `card`, `steps`, `list`, `counter`, `media`, `cta`, `chart`. Команда создаёт только
audio-only draft, без Whisper, API, approval и final. Существующий workspace не изменяется;
для нового прогона передай `--project-dir projects/motion-demo-2`.

Регрессии проверяют, что копируемая подсказка для POSIX shell сохраняет обычные имена, пробелы,
апострофы, буквальные `$()`, backticks и `$VARIABLE` как один аргумент. Строка не исполняется
внутри движка или тестов: реальная CLI получает argv. Отдельный тест использует настоящие
renderer-функции и требует минимум 0,75 секунды полной видимости всех nodes/connectors/items
перед концом демо-сцен `steps` (5 секунд) и `list` (7 секунд).

Тесты также проверяют hash сгенерированного media, детерминизм текстовых/binary fixtures,
одинаковые SKILL.md/reference в `skills/`, `.agents/skills/`, `.codex/skills/`, раннюю маршрутизацию
из `reel-turnkey` и ссылки на команды/сцены в документации. Медиа не добавляются в Git.

Проверка реального публичного CLI от demo до final (только нейтральные fixtures; тест сам
выполняет отдельный approval как тестовый сценарий):

```bash
AUTOMONTAGE_TEST_MOTION_DEMO=1 node --test tests/motion-demo.test.js
```

В обычной работе после просмотра полного preview требуется явное утверждение пользователя:

```bash
node scripts/project/approve-brief.js projects/motion-demo brief/v01-draft.motion.json --confirm-preview-viewed
automontage motion --project-dir projects/motion-demo --brief brief/v01-approved.motion.json --version-label reviewed
ffprobe -v error -show_streams -show_format -of json projects/motion-demo/final/neutral-motion-demo.mp4
ffmpeg -v error -i projects/motion-demo/final/neutral-motion-demo.mp4 -f null -
```

Ожидание: H.264/AAC, 1080×1920, 30 FPS, 30 секунд и ровно один аудиопоток; полный decode без
ошибок. Проверь кадры каждой сцены, чтение кириллицы, постепенные steps, точный counter и CTA,
watermark только в preview. Синтетические тоны проверяют целостность аудиопути; они не доказывают
качество реальной речи. Клиентский final нужно дополнительно смотреть/слушать целиком.
Для сохранения артефактов E2E установи `AUTOMONTAGE_MOTION_DEMO_DIR` в существующий локальный
игнорируемый каталог; без переменной временные файлы очищаются.

Node packages, FFmpeg и Remotion browser должны быть установлены заранее. Первая загрузка
browser может требовать интернет; после подготовки тест/демо не обращаются к провайдерам,
не используют `.env` и не скачивают Whisper. На Windows переменные opt-in задаются обычным
синтаксисом PowerShell (`$env:AUTOMONTAGE_TEST_MOTION_DEMO = '1'`). Расписание и автопубликация
не тестируются: это будущий отдельный слой за пределами движка.

## 11. Пульт роликов

```bash
node --test tests/pult-*.test.js
npm run test:review-ui   # включает tests/pult-ui.spec.js
```

Unit-тесты входят в обычный `npm test` и работают с временными папками `projects/`, собранными
через API движка; настоящие ролики они не читают. Браузерный `tests/pult-ui.spec.js` создаёт
настоящие маленькие JPEG и видео, поэтому ему нужен `ffmpeg` на `PATH` (в CI его ставит browser
job). Прогон занимает до полуминуты.

Проверяется: вычисление статусов по `project.json`, включая «Выберите B-roll в проверке
монтажа» для черновика с невыбранным B-roll; группировка вариантов, `pult-card.json` и общее
правило имён папок (NFD-кириллица, скобки, `#`, симлинки); правки и архив; API с токеном,
`Host`/`Origin`, отсутствие путей и хешей в ответах браузеру; метка версии `&v=` в адресах
медиа; Range-видео и закрытие дескриптора при отмене; утверждение только того preview, который
видела страница, со сверкой его байтов и кодами `PREVIEW_CHANGED`, `PREVIEW_DAMAGED`,
`APPROVAL_BLOCKED`, `PROJECT_BUSY`; один Review на проект, его закрытие вместе с пультом и
учёт его запросов как активности; `instance.json` и состояния `ok`/`busy`/`absent`, замок
`starting.lock` при двух одновременных запусках, `serve.log`; `timeout` для ffprobe/ffmpeg;
входящие агента; «Финал не нужен» (`finalDeclined` в `state.json`, статус «Готов», нет строки
во входящих, возврат после нового утверждения, `inbox --decline-final`/`--restore-final` и их
отказы, маршрут `/api/final-declined` с билетом и кодами `BRIEF_CHANGED`, `FINAL_NOT_WAITING`,
`FINAL_NOT_DECLINED` плюс вредные тела запросов; запись `state.json` из нескольких настоящих
процессов без потерь, замок живого и умершего владельца, отказ писать поверх нечитаемого
файла – `PULT_STATE_UNREADABLE`/`PULT_STATE_BUSY`); команды окна и значка для macOS/Windows без
shell. Браузерный тест проверяет
разделы и поиск (включая NFD), варианты, правку на секунде плеера, утверждение с подтверждением
просмотра, историю без правок и утверждения, подпись неподдерживаемого формата, обновление
карточки при новом preview, кнопку «Финал не нужен» с подтверждением (и в архиве), «Вернуть:
собрать финал» и копирование фразы для агента.

Ручная проверка перед релизом:

1. `automontage pult --install-shortcut`, запуск значком из Dock (macOS) и с рабочего стола
   (Windows): окно без адресной строки, у карточек есть обложки (значит, `ffmpeg` найден).
   На Windows отдельно проверить: ярлык создаётся PowerShell-скриптом (в CI он не выполняется),
   нет ли мелькающего окна консоли, «Показать в папке» для пути с запятой, запуск без Edge и
   Chrome.
2. Отключить сеть – пульт работает.
3. Повторный запуск значка, в том числе двойной клик подряд, открывает тот же пульт, а не второй
   сервер.
4. Через 30 минут без открытого окна процесс пульта завершается, `projects/.pult/instance.json`
   удалён.
5. Человек без опыта без подсказок находит финал, оставляет правку и копирует фразу для агента.

### Ручная проверка этапа черновой нарезки

Автотесты (`tests/rough-cut*.test.js`, `tests/pult-*.test.js`, `tests/layer-*.test.js` и блок
«Черновая нарезка до слоя» в браузерном `pult-ui.spec.js`) кнопку «Нарезка готова» нажимают сами. Перед выпуском
этого этапа один раз проходят путь целиком на копии настоящего ролика, а кнопку нажимает человек:

1. Стенд. В `tmp/accept-roughcut/projects/<папка>/` положить паспорт `project.json` ревизии 1 без
   brief (через `createOrOpenProject` из `scripts/project/workspace.js`) и клонировать `cp -c` из
   законченного ролика с исходником 1080p/50 или 4K: `input/source.mp4`, `transcript/words.json`,
   а его `edit/v02-source.json` – как `edit/roughcut-v01.json`. `createOrOpenProject` копирует
   исходник обычным способом, поэтому клон кладут поверх после создания паспорта. `tmp/`
   игнорируется Git, настоящий `projects/` не трогать.
2. `time node scripts/cli.js roughcut --project-dir tmp/accept-roughcut/projects/<папка> --edit
   edit/roughcut-v01.json`: итог `✅ черновая нарезка…`, у ролика 100–120 с при свободной очереди
   не дольше 40 с. `ffprobe previews/roughcut-v01.mp4`: `yuv420p`, 720 по короткой стороне, FPS и
   длительность как у списка кусков; в `project.json.roughCut` `status: review`, `sha256` совпадает
   с файлом.
3. Пульт, проверяет человек: `node scripts/cli.js pult --projects-dir tmp/accept-roughcut/projects`.
   Карточка «Черновая нарезка – посмотрите и отметьте оговорки»: видео играет, список вырезов
   совпадает со списком кусков. Оставить правку на секунде, нажать «Нарезка готова». Агент и
   автотест эту кнопку и `/api/*` не вызывают: утверждение – решение автора.
4. `node scripts/cli.js inbox --projects-dir tmp/accept-roughcut/projects`: строка «Нарезка
   подтверждена» и строка правки с двумя секундами – на копии и в исходнике. Вторую сверить с
   списком: для секунды `t` внутри куска `i` она равна `keep[i].start` плюс `t` минус сумма
   длин предыдущих кусков; на слух – `ffplay -ss <секунда> input/source.mp4`.
5. `node scripts/cli.js layer new --project-dir tmp/accept-roughcut/projects/<папка>` до master
   отказывает: «нарезка подтверждена, но master по ней ещё не собран…», папка `motion-vNN` не
   создана.
6. Правка автора вносится в копию списка: `edit/v02-source.json` из `edit/roughcut-v01.json`
   (`roughcut-v01.json` не меняется), затем `time node scripts/cli.js master --project-dir
   tmp/accept-roughcut/projects/<папка> --edit edit/v02-source.json` – ревизия исходника 2.
7. `layer new` теперь создаёт `motion-v01`, во входящих нет строки «Нарезка подтверждена», а
   `inbox --accept <папка> <id>` закрывает правку, и входящие по стенду пусты.

Папку `tmp/accept-roughcut/` удаляют только после проверки и с согласия владельца.

## 12. Лид-магниты: данные и проверка

```bash
node --test tests/lead-magnet-*.test.js
npx playwright install chromium  # один раз, если локального браузера Playwright ещё нет
node scripts/cli.js lead-magnet --help
```

Тесты используют временные проекты и проверяют обещания, решения, общую библиотеку,
ревизии, бренд-пак, входящие, маршрут навыка и запрет команды утверждения в CLI.
`lead-magnet-scaffold.test.js` проверяет заготовку, шрифты, логотип и UTM;
`lead-magnet-scaffold-check.test.js` – запрет публикации незаполненных `data-lm-todo`;
`lead-magnet-pdf.test.js` – локальную печать и защиту выходного пути;
`lead-magnet-reference-tools.test.js` – импорт и снимки URL/HTML, запрет скриптов,
нулевое число запросов к локальному HTTP-серверу из HTML-референса и блокировка
подмены родительского каталога во время запуска браузера рядом с успешной съёмкой;
`lead-magnet-skill.test.js` – наличие навыка в трёх местах и ключевые шаги маршрута.
`lead-magnet-scaffold-check`, `lead-magnet-pdf` и `lead-magnet-reference-tools` запускают
настоящий Chromium. `lead-magnet-check` тоже запускает
настоящий Chromium: снимает страницу на 1280 и 390 px, проверяет ширину и обрезку текста,
дословную цитату, обещанные единицы, блок CTA, кнопки копирования, логотип, внешние запросы,
лимиты текстов и статусы фактов. Регрессии покрывают symlink в qa/page/facts/texts и подмену
каталога во время запуска Chromium без записи наружу, устаревшие тексты/обещание/единицы при
approval, перенос количества и типа из offer через CLI в новую проверку, красный отчёт при
отсутствующих/повреждённых фактах и восстановление после исправления. Отсутствующий Chromium
устанавливается командой выше. Тесты комментариев дополнительно проверяют откат PNG при
ошибке записи JSON, очистку временной ссылки после сбоя отката и сохранение чужой замены
даже при повторном использовании inode в Linux. Подмена каталога при очистке не должна
удалять файл за пределами проекта и не должна возвращать успех для непригодного снимка.
Сервер части 1B-1 проверяют `tests/lead-magnet-readiness.test.js` (единое правило
готовности), `tests/pult-lead-magnet-view.test.js` (сводка и раздел карточки) и
`tests/pult-lead-magnet-server.test.js` (маршруты, пропуски, изоляция страницы, референсы,
правки и утверждение). Запуск вместе с прежними тестами:

```bash
npm test
node scripts/check-public-privacy.js --tracked
```

Браузерные экраны части 1B-2 проверяет `tests/pult-lead-magnet-ui.spec.js` в составе
`npm run test:review-ui`: плашка, окно параметров, вкладка, изолированная страница,
правки, утверждение и изменившееся обещание. Подробный путь:
[docs/LEAD-MAGNET.md](docs/LEAD-MAGNET.md).

## 13. Motion-kit и гейты

Как собирать слой и что значит каждый гейт – [docs/MOTION-KIT.md](docs/MOTION-KIT.md); почему
гейты устроены так – D-034…D-040 в [DECISIONS.md](DECISIONS.md).

```bash
node --test tests/motion-kit-*.test.js tests/qa-*.test.js tests/layer-*.test.js
node --test tests/lesson-preview.test.js tests/motion-workflow.test.js   # барьер внутри preview
```

Все эти файлы входят в обычный `npm test`. Тесты команд `layer` и гейтов по звуку и видео
собирают маленькие проекты во временной папке и генерируют медиа через ffmpeg lavfi; без
`ffmpeg` на `PATH` они пропускаются (в Linux CI он обязателен). Настоящие ролики, звуки
библиотеки и ключи не читаются: библиотека звуков в тестах – пустая папка `no-library`,
Pexels подменён. `tests/qa-preview.test.js` в той же маске – прежний QA preview, не motion-kit.

Что проверяется:

- kit (`motion-kit-*`): время и кадры, слова и написание, safe-зона, камера и пресеты, входы и
  габариты элементов, вставки и возврат спикера, звуки и прореживание, субтитры, сборка
  `compilePlan` и форма манифеста; React-компоненты – через рендер в разметку; alias
  `@automontage/motion-kit` для Node и Remotion; `motion-kit-node.test.js` – сборка слоя esbuild,
  понятные ошибки сломанного слоя и граница `plan.js` (в том числе пути Windows);
  `motion-transitions-docs.test.js` – раздел «Переходы» справочника, `origin`, `pushes` и G16 в
  `docs/MOTION-KIT.md`, поле `transition` в reference, синхрон копий навыков;
  `motion-kit-docs.test.js` – что `docs/MOTION-KIT.md` называет G1–G12, все команды `layer` и
  `@automontage/motion-kit/core` и не содержит личных путей и папок роликов, README показывает
  `automontage layer new --project-dir`, а `.env.example` и `ASSETS.md` называют
  `AUTOMONTAGE_SFX_DIR`;
- гейты (`qa-*`): форма отчёта и коды выхода, G1–G5 и G9–G11 по манифесту, G6 и G7 по настоящему
  звуку и видео, замер G8 в LU (логика G8 – на явном тестовом коридоре; отдельный тест закрепляет
  откалиброванный коридор `avatar` 3/35/38/41/46 LU и то, что разрыв эталона 37,95 LU в нём
  проходит; обе дорожки замера ровно длины preview и на ffmpeg 6.1 из apt в CI, где `-shortest`
  обрезает сам файл микса на ~6 мс раньше; результат между версиями ffmpeg совпадает до сотых LU;
  окна речи после конца голоса дают «голос не звучит», а не пропуск G8), G12 по доле контуров, барьер preview (строгий только для слоя из реестра, справочный
  G8 для прочих, отчёт `qa/preview-*`, сбой записи);
- команды (`layer-*`): `new`, `words`, `check`, `render` (с подменой Remotion), `import`, `brief`,
  `stock`, `sheet`, очередь и `--no-wait` в `layer-render.test.js`, шаблон слоя
  `layer-template.test.js` и маршрутизация CLI, строгие флаги и коды выхода `layer-cli.test.js`.

Плохие случаи, которые обязаны остановить работу (`BAD CASE` в имени теста):

- `qa-timeline-gates.test.js`: статичный план спикера 5 с; cover-вставка с 0 с прячет спикера,
  даже пока камера ещё гаснет (G4); текст на x=40 и влёт элемента из-за края (G5, весь отрезок
  нарушения); перелёт `pop` на пике, а не на первом кадре;
- `qa-media-gates.test.js`: слой на 0,2 с длиннее исходника (G6, один кадр разницы проходит);
  голос аватара в звуке слоя (G7, редкие эффекты проходят);
- `qa-mix-gates.test.js`: музыка на уровне голоса останавливает preview, разрыв 12 LU проходит;
- `layer-check.test.js`: один статичный план на весь слой (код 1) и сломанный план (код 2);
  неверный `sfxMasterDb`; `plan.js`, импортирующий `node:fs`; исходник проекта сменился после
  `layer new`;
- `layer-render.test.js`: видео короче композиции при дополненном до полной длины звуке (G6);
  слой длиннее исходника (G6); голос аватара в звуке слоя через настоящую цепочку рендера (G7);
- `layer-template.test.js`: stock-вставка с `cover: false` не проходит мимо G4 – слой не собирается;
- `layer-sheet.test.js`: кадр, который ffmpeg не отдал, останавливает команду честной ошибкой, а не
  «ролик короче» (кадр без посчитанной доли контуров G12 считает пустым);
- `layer-stock.test.js`: неизвестный `--insert`, неверные `--sec` и `--pick`, повторная загрузка
  не перезаписывает файл, скачанное не mp4, небезопасный id или ссылка, пустой поиск,
  `public/stock` – ссылка наружу, гонка файла с тем же id.

Барьер preview без пометки `BAD CASE` проверяют `qa-preview-gates.test.js` (слой с музыкой на
уровне голоса, проваленный или правленный руками отчёт рендера, слой для другого исходника,
битый реестр, `qa/` как ссылка, один плохой слой из двух) и `lesson-preview.test.js` (стоп
оставляет прошлый preview, незаписанный отчёт останавливает только preview слоя kit).
`motion-workflow.test.js` закрепляет, что motion-reel не вызывает этот барьер lesson, а проходит
свой барьер motion-preview (D-049) до полного decode и публикации.

Настоящий Remotion-рендер kit и кадры шаблона – по флагу и **только из корня движка**
(Remotion ищет скачанный браузер в `node_modules/.remotion` рядом с ближайшим `package.json` выше
текущей папки; из другой папки он начинает скачивать Chrome):

```bash
AUTOMONTAGE_TEST_MOTION_RENDER=1 node --test tests/motion-kit-render.test.js tests/layer-render-still.test.js tests/qa-text-boxes.test.js tests/qa-moment-stills.test.js
```

GPU-рендер слоя на Apple Silicon сверяется с CPU отдельным opt-in тестом (только Mac с Apple
Silicon, около 20 с):

```bash
AUTOMONTAGE_TEST_MOTION_RENDER=1 node --test tests/layer-gpu-equivalence.test.js
```

Он рендерит 50 кадров слоя с `--gl=angle` и на CPU и требует SSIM каждого кадра не ниже 0,99
(на M1 Pro проходит за 17 с). На других платформах тест пропускается.

3D-сцена слоя (#150, D-053) проверяется настоящим рендером на любой платформе:

```bash
AUTOMONTAGE_TEST_MOTION_RENDER=1 node --test tests/layer-3d-render.test.js
```

Тест рендерит кадр крошечной сцены `tests/fixtures/three-scene` с тем же `--gl`, что выбрал бы
`layer render` (`angle` на Apple Silicon, иначе `swangle`), дважды: кадр не пустой (куб занимает
больше 5 % кадра) и совпадает байт в байт. Выбор `--gl` и поиск 3D-импорта в коде слоя покрыты
быстрыми тестами `tests/gpu.test.js` и `tests/layer-render.test.js`.

`motion-kit-render.test.js` проверяет, что кегль субтитров одинаков на каждом кадре и текст не
обрезается, а `FontLoader` рядом с субтитрами, а не вокруг слоя, роняет рендер.
`layer-render-still.test.js` снимает кадры 15, 40, 90 и 160 шаблона и требует на них ожидаемые
тексты kit внутри safe-зоны.
`qa-text-boxes.test.js` в этом режиме рендерит в Chrome кадр Dynamic с `LabelTop` выше
безопасной зоны и ждёт G14 warn с id `label-top`.
`qa-moment-stills.test.js` в этом режиме создаёт слой из шаблона 1080×1920, проходит `layer check`
и рисует два кадра критика из композиции; оба кадра должны быть 405×720.
Прогон занимает несколько минут и в CI не входит.

В CI Windows-джоб выполняет отдельный шаг «Проверить сборку motion-слоя и границу plan.js»
(`node --test tests/motion-kit-node.test.js`): пути и metafile esbuild на Windows другие.
Первый настоящий прогон этого шага на Windows будет в CI после push или PR ветки.

Ручная проверка слоя перед показом владельцу:

1. `automontage layer check` и `automontage layer render` без ❌; предупреждения прочитаны.
2. `automontage preview` опубликован, отчёт `qa/preview-*.txt` без стопа; с утверждённым рецептом
   музыки аватар-роликов G8 около 38 LU (коридор 35–41 LU).
3. `automontage layer sheet --project-dir projects/<ролик>`: на контакт-листе `qa/sheet-*.jpg`
   текст внутри рамки safe-зоны, нет пустых кадров (G12), графика не выпала.
4. Глазами в preview – кадры входов и выходов карточек и вставок, первые 3 с (спикер виден),
   стыки вставок (спикер резкий до закрытия вставки), громкость эффектов и музыки под речью.
5. После правок пульта – полоски `qa/sheet-<…>-comment-<id>.jpg` вокруг каждой правки.
6. Цикл критика идёт до рендера preview и слоя: `automontage layer check` без ❌ → `automontage
   layer sheet --mode moments --project-dir projects/<ролик>` (по умолчанию `--source stills`)
   рисует кадры из композиции последнего слоя или черновика ТЗ motion-reel: кадры
   `qa/moments-stills-<sha8>/`, лист и телефонный лист `qa/moments-stills-<sha8>*.jpg` и индекс
   `qa/moments-stills-<sha8>.json`. Без пройденного `layer check` к текущему манифесту, у урока и
   при `--layer` у motion-reel команда отвечает кодом 2. Для ТЗ с одной длинной сценой к событиям
   добавляются равномерные кадры. Затем критик, его отчёт проверяет `automontage critic
   --project-dir projects/<ролик> --report <файл.json>`, правки трёх худших сцен и снова
   `layer check` → кадры → критик, не больше трёх кругов. Видео внутри цикла не рендерится:
   `layer render`, `layer import`, `layer brief` и `automontage preview` – один раз после решения
   «остановиться». `critic` отвечает кодом 2 для отчёта к другому preview, к устаревшим кадрам
   stills (не последний `qa/moments-stills-*.json`, кадры не последнего слоя или после правки
   `src/` либо ТЗ), к уже оценённому предмету и для отчёта с ошибкой оценок; при успехе печатает
   решение «исправлять» или «остановиться» и пишет `qa/critic-NN.json|txt`. Кадры готового preview
   (`--source preview`, файлы `qa/moments-<sha8>*`) – отдельная цепочка кругов со своим счётом.

Автотесты цикла критика (без Remotion):

- `tests/qa-key-moments.test.js` – моменты из манифеста и ТЗ, отрывок, слияние, предел 48,
  равномерные кадры для длинной сцены, ссылка элемента без `id`, прореживание по приоритету
  (сначала равномерные кадры, затем удержания, события последними; внутри типа равномерно по
  времени);
- `tests/qa-moment-stills.test.js` – кадры из композиции на заглушках Remotion: один бандл и один
  браузер, jpeg 85 и 720 px, уборка при сбое, отпечаток `inputsSha256` (план, props, исходник,
  `srcSha256` всей `src/` слоя, медиа сцен motion-reel), отказы с кодом 2 (урок, нет манифеста,
  устаревший манифест, `layer check` не пройден или к другому манифесту, `--layer` у motion-reel),
  устаревание индекса после правки `src/` и при новом слое;
- `tests/layer-sheet-moments.test.js` – `layer sheet --mode moments` на настоящем ffmpeg: размеры
  кадров, лист 4 колонки, телефонный лист 360 px, индекс с `previewSha256`;
- `tests/qa-critic.test.js` – проверка отчёта, оценки, решение и правила остановки, цепочка
  кругов, повторный отчёт к тому же preview, предмет `stills` или `preview` с отдельными цепочками
  кругов, отчёт к устаревшим кадрам stills;
- `tests/render-media-bundle.test.js` – lease медиа черновика motion-reel, через который рисуются
  кадры stills, держится до завершения операции и убирается и при успехе, и при сбое;
- `tests/motion-critic-instructions.test.js` – задание критика, определение субагента (только
  чтение) и копии motion-reel в `.agents/` и `.codex/`.

`tests/transcript-words.test.js` проверяет сохранение нулевых слов без мутации входа и строгий
отказ для повреждённых времён. `source-edit`, `takes-master` и `lesson-build` проверяют старые
неизменяемые транскрипты и нормализацию свежей расшифровки перед планированием.

`source-edit.test.js` проверяет остаточные повороты 90/270/180°, отсутствие лишнего remux
при 0° и rollback при ошибках remux, повторного probe и decode с сохранением чужих файлов.

`source-master-media.test.js` и матрица `takes-master-media.test.js` проверяют настоящий
encode/probe/decode для 0/90/270/180°, синхронность A/V ≤0,03 с и неизменность оригинала.
Отдельные случаи искусственно оставляют метку после настоящего encode, чтобы FFmpeg 9 тоже
проверял remux. Windows CI запускает их на закреплённом FFmpeg 7.1.1; локальная имитация не
заменяет нативную Windows-приёмку. В CI отсутствие инструментария – ошибка, а не skip.
`CI` задаёт сам runner; локально оставьте её пустой (см. `.env.example`).
При расхождении длительностей тест выводит оба значения и сведения о видеопакетах.
Эта матрица воспроизводит и отсутствие длительностей пакетов обычного master на FFmpeg 7:
без сетки FPS звук 1,60 с сопровождается видеопотоком 1,56 с, и проверка A/V падает.

`pult-offer-playback.test.js` проверяет секунды/диапазоны, целостность copy/edit/transcript и
непередачу локальных путей. Chromium проверяет обе кнопки на настоящем MP4: 8 с исходника →
5 с нарезки, удалённую цитату, ошибки play, обновление цели и Историю. Открытый до новой
нарезки мастер не воспроизводит удалённый плеер и сохраняет введённые пожелания.
