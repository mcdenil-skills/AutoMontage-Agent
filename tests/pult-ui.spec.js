const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { test, expect } = require('playwright/test');

const { acceptComment, readComments } = require('../scripts/pult/comments');
const { startPultServer } = require('../scripts/pult/server');
const { readPultState, setFinalDeclined } = require('../scripts/pult/state');
const { confirmRoughCut } = require('../scripts/project/rough-cut');
const { readProjectManifest } = require('../scripts/project/workspace');
// addSecondRevision публикует второй черновик и preview поверх утверждённого и
// отрендеренного проекта: рендер v01 остаётся в Истории как прошлая версия.
const {
  addDraftProject, addLegacyFolder, addRoughCutProject, addSecondRevision, approveDraft, makePultRoot,
  publishDraftWithoutPreview, republishRoughCut,
} = require('./helpers/pult-projects');

let session;
let calls;
let projectsDir;
const cleanups = [];
const registrar = { after: (fn) => cleanups.push(fn) };

// Настоящий маленький вертикальный JPEG (не 3 байта текста «jpg»): у него есть
// собственные ширина/высота, и только с ними браузер способен воспроизвести баг A1
// (растянутая карточка) и проверить его исправление.
let verticalThumbBytes;
// Настоящий 15-секундный ролик (VP8, как в review-ui.spec.js): его можно перемотать на
// 12-ю секунду и проверить, на какой секунде сохранилась правка.
let playableVideoBytes;

test.beforeAll(() => {
  const tmp = path.join(os.tmpdir(), `pult-ui-thumb-${process.pid}.jpg`);
  execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=gray:s=180x320', '-frames:v', '1', tmp], { stdio: 'ignore' });
  verticalThumbBytes = fs.readFileSync(tmp);
  fs.rmSync(tmp, { force: true });
  const clip = path.join(os.tmpdir(), `pult-ui-clip-${process.pid}.webm`);
  execFileSync('ffmpeg', [
    '-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=160x90:r=5:d=15',
    '-c:v', 'libvpx', '-b:v', '30k', '-an', clip,
  ], { stdio: 'ignore' });
  playableVideoBytes = fs.readFileSync(clip);
  fs.rmSync(clip, { force: true });
});

function fakeCapture(command, args) {
  if (command === 'ffprobe') {
    return {
      stdout: JSON.stringify({
        streams: [{ codec_type: 'video', width: 1080, height: 1920, r_frame_rate: '25/1' }],
        format: { duration: '118.7' },
      }),
    };
  }
  fs.writeFileSync(args.at(-1), verticalThumbBytes);
  return { stdout: '' };
}

// Запускает свежий пульт поверх новой временной projects/ и заменяет им общий session –
// нужен новым тестам (leadKey, NFD-поиск, legacy .mkv), у которых фикстуры отличаются от
// общего набора beforeEach и не должны на него влиять.
async function restartWith(fixtures, captureImpl = fakeCapture, overrides = {}) {
  await session.close();
  ({ projectsDir } = makePultRoot(registrar));
  fixtures(projectsDir);
  calls = { reveal: [], windows: [] };
  session = await startPultServer({
    projectsDir,
    idleMs: 0,
    captureImpl,
    revealImpl: async (target) => { calls.reveal.push(target); },
    openWindowImpl: async (url) => { calls.windows.push(url); },
    ...overrides,
  });
}

test.beforeEach(async () => {
  ({ projectsDir } = makePultRoot(registrar));
  addDraftProject(projectsDir, { folder: 'waiting-clip', name: 'Перфекционизм – тормоз' });
  addDraftProject(projectsDir, { folder: 'ready-clip', name: 'Готовый ролик', approve: true, final: true });
  addLegacyFolder(projectsDir, 'hooks-series', {
    files: { 'out/a.mp4': 'a', 'out/b.mp4': 'b' },
    card: {
      version: 1,
      title: 'Серия хуков',
      legacy: {
        status: 'ready',
        variants: [
          { label: 'Хук 1', video: 'out/a.mp4', final: true },
          { label: 'Хук 2', video: 'out/b.mp4', final: true },
        ],
      },
    },
  });
  addLegacyFolder(projectsDir, 'research', { files: { 'notes.md': '#' } });
  calls = { reveal: [], windows: [] };
  session = await startPultServer({
    projectsDir,
    idleMs: 0,
    captureImpl: fakeCapture,
    revealImpl: async (target) => { calls.reveal.push(target); },
    openWindowImpl: async (url) => { calls.windows.push(url); },
  });
});

test.afterEach(async () => {
  await session.close();
  while (cleanups.length) cleanups.pop()();
});

async function openCard(page, title) {
  await page.goto(session.url);
  await page.locator('.card', { hasText: title }).click();
  await expect(page.locator('[data-view="detail"]')).toBeVisible();
}

test('sections put what waits for the author first', async ({ page }) => {
  await page.goto(session.url);
  await expect(page.locator('[data-section]').first()).toHaveAttribute('data-section', 'waiting');
  await expect(page.locator('[data-section="waiting"]')).toContainText('Перфекционизм – тормоз');
  await expect(page.locator('[data-section="waiting"]')).toContainText('Посмотрите preview и утвердите');
  await expect(page.locator('[data-section="waiting"]')).toContainText('9:16 · 1:59');
  await expect(page.locator('[data-section="ready"]')).toContainText('Готовый ролик');
  await expect(page.locator('[data-section="ready"]')).toContainText('Серия хуков');
  await expect(page.locator('[data-tab="unregistered"]')).toBeVisible();
  await expect(page.locator('[data-count="unregistered"]')).toHaveText('1');
});

test('search narrows the list', async ({ page }) => {
  await page.goto(session.url);
  await page.fill('[data-search]', 'хук');
  await expect(page.locator('.card')).toHaveCount(1);
  await expect(page.locator('.card')).toContainText('Серия хуков');
  await page.fill('[data-search]', 'нет такого');
  await expect(page.locator('.empty')).toHaveText('Ничего не найдено.');
});

test('a card with variants switches between hooks', async ({ page }) => {
  await openCard(page, 'Серия хуков');
  await expect(page.locator('.variant-tab')).toHaveCount(2);
  await page.locator('.variant-tab', { hasText: 'Хук 2' }).click();
  await expect(page.locator('[data-player]')).toHaveAttribute('src', /key=hooks-series%231/);
});

test('an edit is saved at the current second and hands the video to the agent', async ({ page }) => {
  await openCard(page, 'Перфекционизм');
  await page.fill('[data-comment-text]', 'Текст залезает на лицо');
  await page.locator('button', { hasText: 'Добавить правку' }).click();
  await expect(page.locator('[data-comment-list]')).toContainText('Текст залезает на лицо');
  await expect(page.locator('[data-comment-list]')).toContainText('ждёт агента');
  await expect(page.locator('[data-variant-next]')).toHaveText('Ждёт агента: 1 правка');
});

test('approval needs the full-view confirmation', async ({ page }) => {
  await openCard(page, 'Перфекционизм');
  const approve = page.locator('button', { hasText: 'Утверждаю' });
  await expect(approve).toBeDisabled();
  await page.check('[data-viewed]');
  await approve.click();
  await expect(page.locator('[data-notice]')).toContainText('Утверждено');
  await expect(page.locator('[data-variant-next]')).toHaveText('Утверждено – агент собирает финал');
});

test('archive hides a card without deleting it', async ({ page }) => {
  await openCard(page, 'Готовый ролик');
  await page.locator('button', { hasText: 'В архив' }).click();
  await expect(page.locator('[data-section="ready"]')).not.toContainText('Готовый ролик');
  await page.click('[data-tab="archive"]');
  await expect(page.locator('[data-section="archive"]')).toContainText('Готовый ролик');
  expect(fs.existsSync(`${projectsDir}/ready-clip/project.json`)).toBe(true);
});

// Регрессия: syncArchiveTab (переключение вкладки на «Ролики») должна срабатывать только
// после успешного /api/approve, а не из общего refresh() – иначе обычная кнопка «Вернуть из
// архива», нажатая на вкладке «Архив», незаметно перекидывала бы человека на «Ролики».
test('returning a card from the archive via its own button stays on the archive tab', async ({ page }) => {
  await openCard(page, 'Готовый ролик');
  await page.locator('button', { hasText: 'В архив' }).click();
  await page.click('[data-tab="archive"]');
  await page.locator('.card', { hasText: 'Готовый ролик' }).click();
  await expect(page.locator('[data-view="detail"]')).toBeVisible();
  await page.locator('button', { hasText: 'Вернуть из архива' }).click();
  await expect(page.locator('[data-notice]')).toContainText('Ролик вернулся из архива.');
  await expect(page.locator('[data-tab="archive"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.empty')).toHaveText('Архив пуст.');
});

test('the agent phrase names the video folder and "Показать в папке" goes through the server', async ({ page }) => {
  await openCard(page, 'Перфекционизм');
  await expect(page.locator('[data-agent-phrase]')).toHaveValue(
    'Продолжи ролик «Перфекционизм – тормоз» в projects/waiting-clip: выполни automontage inbox и обработай входящие.',
  );
  await page.locator('button', { hasText: 'Показать в папке' }).click();
  await expect.poll(() => calls.reveal.length).toBe(1);
});

test('no absolute paths or hashes reach the page', async ({ page }) => {
  const bodies = [];
  page.on('response', async (response) => {
    if (response.url().includes('/api/')) bodies.push(await response.text());
  });
  // toBeVisible() смотрит только на разметку – <ul data-comment-list> уже в DOM до того,
  // как ответ /api/comments придёт, поэтому раньше проверка тела ответов могла случиться
  // до его загрузки. Дожидаемся самого GET-запроса правок, чтобы тело точно попало в bodies.
  const commentsLoaded = page.waitForResponse((response) => response.url().includes('/api/comments')
    && response.request().method() === 'GET');
  await page.goto(session.url);
  await page.locator('.card', { hasText: 'Перфекционизм' }).click();
  await expect(page.locator('[data-view="detail"]')).toBeVisible();
  await commentsLoaded;
  await expect(page.locator('[data-comment-list]')).toContainText('Правок пока нет.');
  const text = bodies.join('\n');
  expect(text).not.toContain(projectsDir);
  expect(text).not.toMatch(/[a-f0-9]{64}/);
});

// --- Task 15, три согласованных изменения поверх плана ---

test('a group card shows the most urgent variant\'s facts and opens on it', async ({ page }) => {
  const group = { id: 'street-report', title: 'Отчёт с улицы' };
  await restartWith((dir) => {
    // Папка готового варианта идёт первой по алфавиту (a-...), а ждущего – второй
    // (b-...): card.variants сохраняет этот порядок, а card.leadKey должен всё равно
    // указывать на вариант, за которым сейчас очередь человека.
    addDraftProject(dir, {
      folder: 'a-ready-report',
      name: 'Отчёт с улицы',
      approve: true,
      final: true,
      card: { version: 1, group, variantLabel: 'Итог' },
    });
    addDraftProject(dir, {
      folder: 'b-waiting-report',
      name: 'Отчёт с улицы',
      card: { version: 1, group, variantLabel: 'Черновик' },
    });
  }, (command, args) => {
    if (command === 'ffprobe') {
      const target = String(args.at(-1));
      const isReadyVariant = target.includes('a-ready-report');
      return {
        stdout: JSON.stringify({
          streams: [{
            codec_type: 'video',
            width: isReadyVariant ? 1920 : 1080,
            height: isReadyVariant ? 1080 : 1920,
            r_frame_rate: '25/1',
          }],
          format: { duration: isReadyVariant ? '30' : '118.7' },
        }),
      };
    }
    fs.writeFileSync(args.at(-1), 'jpg');
    return { stdout: '' };
  });
  await page.goto(session.url);
  const card = page.locator('.card', { hasText: 'Отчёт с улицы' });
  await expect(card).toContainText('9:16 · 1:59');
  await expect(card).not.toContainText('16:9');
  await card.click();
  await expect(page.locator('[data-view="detail"]')).toBeVisible();
  await expect(page.locator('.variant-tab', { hasText: 'Черновик' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.variant-tab', { hasText: 'Итог' })).toHaveAttribute('aria-pressed', 'false');
});

test('search matches an NFC title from an NFD query', async ({ page }) => {
  await restartWith((dir) => {
    addDraftProject(dir, { folder: 'nfd-clip', name: 'Ёлки в лесу' });
  });
  await page.goto(session.url);
  await page.fill('[data-search]', 'Ёлки'.normalize('NFD'));
  await expect(page.locator('.card')).toHaveCount(1);
  await expect(page.locator('.card')).toContainText('Ёлки в лесу');
});

test('a legacy .mkv variant shows the unsupported-format label', async ({ page }) => {
  await restartWith((dir) => {
    addLegacyFolder(dir, 'old-format', {
      files: { 'out/clip.mkv': 'mkv-bytes' },
      card: {
        version: 1,
        title: 'Старый формат',
        legacy: {
          status: 'ready',
          variants: [{ label: 'Единственный', video: 'out/clip.mkv', final: true }],
        },
      },
    });
  });
  await page.goto(session.url);
  await page.locator('.card', { hasText: 'Старый формат' }).click();
  await expect(page.locator('[data-view="detail"]')).toBeVisible();
  await expect(page.locator('.player__label')).toHaveText('Этот формат не проигрывается в пульте – откройте в папке');
  // Мёртвый <video> без источника выглядел рабочим плеером, но ничего не проигрывал –
  // вместо него теперь пустая заглушка, а не элемент [data-player].
  await expect(page.locator('[data-player]')).toHaveCount(0);
  await expect(page.locator('.player--empty')).toBeVisible();
  // Подпись живёт внутри пустой заглушки, а не висит под чёрным прямоугольником.
  await expect(page.locator('.player--empty .player__label')).toHaveText(
    'Этот формат не проигрывается в пульте – откройте в папке',
  );
  await expect(page.locator('button', { hasText: 'Показать в папке' })).toBeVisible();
  await expect(page.locator('.comments')).toContainText(
    'Этот формат не проигрывается в пульте – правку можно описать словами агенту.',
  );
});

// --- Commit A: список читаем, утверждение честное ---

test('a vertical thumbnail is letterboxed and never stretches the card row', async ({ page }) => {
  await page.goto(session.url);
  const box = await page.locator('.card', { hasText: 'Перфекционизм' }).locator('.card__thumb').boundingBox();
  expect(box.height).toBeLessThanOrEqual(200);
});

test('the approve block for a ready card is fully hidden, not an empty bordered box', async ({ page }) => {
  await openCard(page, 'Готовый ролик');
  await expect(page.locator('.approve')).toBeHidden();
});

test('adding an edit hides the approve block; deleting it brings the block back', async ({ page }) => {
  await openCard(page, 'Перфекционизм');
  await expect(page.locator('.approve')).toBeVisible();
  await page.fill('[data-comment-text]', 'Текст залезает на лицо');
  await page.locator('button', { hasText: 'Добавить правку' }).click();
  await expect(page.locator('[data-comment-list]')).toContainText('Текст залезает на лицо');
  await expect(page.locator('.approve')).toBeHidden();
  await page.locator('[data-comment-list] button', { hasText: 'Удалить' }).click();
  await expect(page.locator('[data-comment-list]')).toContainText('Правок пока нет.');
  await expect(page.locator('.approve')).toBeVisible();
});

test('watching a past render disables edits and approval until returning to the current version', async ({ page }) => {
  await restartWith((dir) => {
    const built = addDraftProject(dir, { folder: 'history-then-waiting', name: 'Снова на проверке', approve: true, final: true });
    addSecondRevision(built.projectDir, 'Снова на проверке');
  });
  await openCard(page, 'Снова на проверке');
  await expect(page.locator('[data-variant-status]')).toHaveText('Ждёт меня');
  await page.locator('button', { hasText: 'История' }).click();
  await page.locator('.history button').first().click();
  await expect(page.locator('.history-bar')).toBeVisible();
  await expect(page.locator('.history-bar')).toContainText('Вы смотрите прежнюю версию');
  await expect(page.locator('button', { hasText: 'Добавить правку' })).toBeDisabled();
  await expect(page.locator('button', { hasText: 'Утверждаю' })).toBeDisabled();
  await page.locator('button', { hasText: 'Вернуться к текущей' }).click();
  await expect(page.locator('.history-bar')).toBeHidden();
  await expect(page.locator('button', { hasText: 'Добавить правку' })).toBeEnabled();
  await expect(page.locator('button', { hasText: 'Утверждаю' })).toBeDisabled();
  await page.check('[data-viewed]');
  await expect(page.locator('button', { hasText: 'Утверждаю' })).toBeEnabled();
});

test('a dead server shows a Russian message, never the raw fetch error', async ({ page }) => {
  await page.goto(session.url);
  // page.goto() ждёт загрузку документа, но не фоновый init() -> refresh(). Если закрыть
  // сервер раньше, тот первый успешный refresh может завершиться после проверяемого отказа
  // и очистить сообщение как будто связь восстановилась.
  await expect(page.locator('.card', { hasText: 'Перфекционизм – тормоз' })).toBeVisible();
  await session.close();
  await page.evaluate(() => refresh());
  await expect(page.locator('[data-notice]')).toHaveText(
    'Пульт не отвечает – откройте его снова значком «Пульт роликов».',
  );
});

// --- Commit B: полировка интерфейса ---

test('copy for agent puts the phrase on the real clipboard', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openCard(page, 'Перфекционизм');
  await page.locator('button', { hasText: 'Скопировать для агента' }).click();
  await expect(page.locator('[data-copy-status]')).toHaveText('Скопировано – вставьте в чат с агентом');
  const clipboardText = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboardText).toBe(
    'Продолжи ролик «Перфекционизм – тормоз» в projects/waiting-clip: выполни automontage inbox и обработай входящие.',
  );
});

test('the agent handoff box holds only the phrase, not the plain actions', async ({ page }) => {
  await openCard(page, 'Перфекционизм');
  const handoff = page.locator('.agent-handoff', { has: page.locator('h3', { hasText: 'Передать агенту' }) });
  await expect(handoff.locator('[data-agent-phrase]')).toBeVisible();
  await expect(handoff.locator('button', { hasText: 'В архив' })).toHaveCount(0);
  await expect(handoff.locator('button', { hasText: 'Показать в папке' })).toHaveCount(0);
  const actions = page.locator('.actions', { has: page.locator('h3', { hasText: 'Действия' }) });
  await expect(actions.locator('button', { hasText: 'Показать в папке' })).toBeVisible();
  await expect(actions.locator('button', { hasText: 'В архив' })).toBeVisible();
});

test('archiving keeps the success notice visible after closing the card', async ({ page }) => {
  await openCard(page, 'Готовый ролик');
  await page.locator('button', { hasText: 'В архив' }).click();
  await expect(page.locator('[data-notice]')).toContainText('Папка не тронута');
});

// DECISIONS.md D-030: нажатие «Утверждаю» на архивной карточке само возвращает её из
// архива, поэтому не должно оставлять человека на пустеющей вкладке «Архив» – «← Все ролики»
// обязана вести туда, где карточка теперь показана.
test('approving an archived card returns it from the archive to the main list', async ({ page }) => {
  await openCard(page, 'Перфекционизм');
  await page.locator('button', { hasText: 'В архив' }).click();
  await page.click('[data-tab="archive"]');
  await expect(page.locator('[data-count="archive"]')).toHaveText('1');
  await page.locator('.card', { hasText: 'Перфекционизм' }).click();
  await expect(page.locator('[data-view="detail"]')).toBeVisible();
  await page.check('[data-viewed]');
  await page.locator('button', { hasText: 'Утверждаю' }).click();
  await expect(page.locator('[data-variant-next]')).toHaveText('Утверждено – агент собирает финал');
  await expect(page.locator('.player__label')).toHaveText('Утверждённый preview – агент собирает финал');
  await expect(page.locator('[data-count="archive"]')).toHaveText('0');
  await page.locator('button', { hasText: '← Все ролики' }).click();
  await expect(page.locator('[data-section="working"]')).toContainText('Перфекционизм');
});

// Обратный порядок действий (DECISIONS.md D-030): утвердили, потом убрали в архив. Next step
// и подпись плеера должны честно сказать, что финал ждёт отдельной просьбы, а не то, что
// агент уже занят им. Убрать поле archivedNeedsFinal из browserVariant (server.js) или ветку
// videoLabelFor, которая его читает (app.js), и этот тест перестанет проходить.
test('an approved card archived afterwards shows the honest archived texts', async ({ page }) => {
  await openCard(page, 'Перфекционизм');
  await page.check('[data-viewed]');
  await page.locator('button', { hasText: 'Утверждаю' }).click();
  await expect(page.locator('[data-variant-next]')).toHaveText('Утверждено – агент собирает финал');
  await page.locator('button', { hasText: 'В архив' }).click();
  await page.click('[data-tab="archive"]');
  await page.locator('.card', { hasText: 'Перфекционизм' }).click();
  await expect(page.locator('[data-view="detail"]')).toBeVisible();
  await expect(page.locator('[data-variant-next]')).toHaveText('Утверждено, в архиве – агент соберёт финал по вашей просьбе');
  await expect(page.locator('.player__label')).toHaveText(
    'Утверждённый preview – в архиве, агент соберёт финал по вашей просьбе',
  );
});

// «Финал не нужен» (#104, DECISIONS.md D-050): тихая вторичная кнопка с подтверждением у
// утверждённой версии без финала; после отказа – «Вернуть: собрать финал».
test('an approved video can be marked «Финал не нужен» after a confirmation and brought back', async ({ page }) => {
  await restartWith((dir) => {
    addDraftProject(dir, { folder: 'approved-clip', name: 'Утверждён без финала', approve: true });
    addDraftProject(dir, { folder: 'ready-clip', name: 'Готовый ролик', approve: true, final: true });
  });
  await openCard(page, 'Готовый ролик');
  await expect(page.getByRole('button', { name: 'Финал не нужен', exact: true })).toHaveCount(0);
  await page.locator('button', { hasText: '← Все ролики' }).click();
  await page.locator('.card', { hasText: 'Утверждён без финала' }).click();
  const decline = page.getByRole('button', { name: 'Финал не нужен', exact: true });
  await expect(decline).toHaveClass(/secondary/);
  await decline.click();
  const confirm = page.locator('[data-final-confirm]');
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('Агент не будет собирать финал этой версии');
  await confirm.locator('button', { hasText: 'Отмена' }).click();
  await expect(confirm).toBeHidden();
  expect(readPultState(projectsDir).finalDeclined).toEqual([]);

  await decline.click();
  await page.locator('button', { hasText: 'Да, финал не нужен' }).click();
  await expect(page.locator('[data-notice]')).toContainText('финал не нужен');
  await expect(page.locator('[data-variant-next]')).toHaveText('Финал не нужен');
  await expect(page.locator('[data-variant-status]')).toHaveText('Готов');
  await expect(page.locator('.player__label')).toHaveText('Утверждённый preview – финал не нужен');
  await expect(page.locator('button', { hasText: 'Да, финал не нужен' })).toHaveCount(0);
  expect(readPultState(projectsDir).finalDeclined.map((item) => item.folder)).toEqual(['approved-clip']);

  await page.locator('button', { hasText: 'Вернуть: собрать финал' }).click();
  await expect(page.locator('[data-variant-next]')).toHaveText('Утверждено – агент собирает финал');
  await expect(page.locator('.player__label')).toHaveText('Утверждённый preview – агент собирает финал');
  await expect(page.getByRole('button', { name: 'Финал не нужен', exact: true })).toBeVisible();
  expect(readPultState(projectsDir).finalDeclined).toEqual([]);
});

test('«Финал не нужен» on an archived approval keeps the card in the archive tab', async ({ page }) => {
  await openCard(page, 'Перфекционизм');
  await page.check('[data-viewed]');
  await page.locator('button', { hasText: 'Утверждаю' }).click();
  await expect(page.locator('[data-variant-next]')).toHaveText('Утверждено – агент собирает финал');
  await page.locator('button', { hasText: 'В архив' }).click();
  await page.click('[data-tab="archive"]');
  await page.locator('.card', { hasText: 'Перфекционизм' }).click();
  await expect(page.locator('[data-variant-next]')).toHaveText('Утверждено, в архиве – агент соберёт финал по вашей просьбе');
  await page.getByRole('button', { name: 'Финал не нужен', exact: true }).click();
  await page.locator('button', { hasText: 'Да, финал не нужен' }).click();
  await expect(page.locator('[data-variant-next]')).toHaveText('Финал не нужен');
  await expect(page.locator('.player__label')).toHaveText('Утверждённый preview – финал не нужен');
  await expect(page.locator('[data-tab="archive"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('button', { hasText: '← Все ролики' }).click();
  await expect(page.locator('[data-section="archive"]')).toContainText('Финал не нужен');
});

test('a final declined outside the open card swaps the button on the next refresh', async ({ page }) => {
  await restartWith((dir) => {
    addDraftProject(dir, { folder: 'approved-clip', name: 'Утверждён без финала', approve: true });
  });
  await openCard(page, 'Утверждён без финала');
  await expect(page.getByRole('button', { name: 'Финал не нужен', exact: true })).toBeVisible();
  const briefPath = readProjectManifest(path.join(projectsDir, 'approved-clip')).currentBrief;
  setFinalDeclined(projectsDir, { folder: 'approved-clip', briefPath }, true);
  await page.evaluate(() => refresh({ keepDetail: true }));
  await expect(page.locator('button', { hasText: 'Вернуть: собрать финал' })).toBeVisible();
  await expect(page.locator('[data-variant-next]')).toHaveText('Финал не нужен');
});

// --- Карточка остаётся в синхроне с агентом ---

// Фоновое обновление – ровно тот вызов, который пульт делает по 20-секундному таймеру.
// page.evaluate дожидается его конца, поэтому проверки «ничего не изменилось» не гадают
// по времени. Там, где важен сам таймер, тест крутит его через page.clock.
const backgroundRefresh = (page) => page.evaluate(() => refresh({ keepDetail: true }));

async function waitForPlayerMetadata(page) {
  await page.locator('[data-player]').evaluate((video) => new Promise((resolve) => {
    if (video.readyState >= 1) {
      resolve();
      return;
    }
    video.addEventListener('loadedmetadata', () => resolve(), { once: true });
  }));
}

async function seekPlayer(page, seconds) {
  await page.locator('[data-player]').evaluate((video, time) => new Promise((resolve) => {
    video.addEventListener('seeked', () => resolve(), { once: true });
    video.currentTime = time;
  }), seconds);
}

async function addEdit(page, text) {
  await page.fill('[data-comment-text]', text);
  await page.locator('button', { hasText: 'Добавить правку' }).click();
  await expect(page.locator('[data-comment-list]')).toContainText(text);
}

function historyFixture(folder, name, previewBytes) {
  return (dir) => {
    const built = addDraftProject(dir, { folder, name, approve: true, final: true });
    addSecondRevision(built.projectDir, name, previewBytes);
  };
}

test('after returning from History an edit is saved at the second on screen', async ({ page }) => {
  await restartWith(historyFixture('history-seek', 'Правка после старой версии', playableVideoBytes));
  await openCard(page, 'Правка после старой версии');
  const player = page.locator('[data-player]');
  await waitForPlayerMetadata(page);
  await seekPlayer(page, 5);
  await player.evaluate((video) => { video.pultMarker = 'first'; });
  await page.locator('button', { hasText: 'История' }).click();
  await page.locator('.history button').first().click();
  await expect(page.locator('.history-bar')).toBeVisible();
  await page.locator('button', { hasText: 'Вернуться к текущей' }).click();
  await expect(page.locator('.history-bar')).toBeHidden();
  // Один <video> на всю карточку: правки, переходы к таймкоду и пауза при вводе
  // привязаны к нему, поэтому История меняет только src, а не сам элемент.
  await expect(player).toHaveCount(1);
  expect(await player.evaluate((video) => video.pultMarker)).toBe('first');
  await waitForPlayerMetadata(page);
  await seekPlayer(page, 12.3);
  await expect(page.locator('.comment-time')).toHaveText('на 0:12');
  await addEdit(page, 'Титр на двенадцатой секунде');
  await expect(page.locator('[data-comment-list] .comment').first().locator('button').first()).toHaveText('0:12');
  const saved = await page.evaluate(() => api('/api/comments?key=history-seek')
    .then((body) => body.comments.map((comment) => comment.timeSec)));
  expect(saved).toHaveLength(1);
  expect(saved[0]).toBeCloseTo(12.3, 0);
});

test('a new preview after the agent takes an edit reloads the player and says so', async ({ page }) => {
  const projectDir = path.join(projectsDir, 'waiting-clip');
  await page.clock.install();
  await openCard(page, 'Перфекционизм');
  const player = page.locator('[data-player]');
  const oldSrc = await player.getAttribute('src');
  await addEdit(page, 'Сделай титр крупнее');
  await expect(page.locator('.approve')).toBeHidden();
  await page.fill('[data-comment-text]', 'ещё пишу…');
  await player.evaluate((video) => { video.pultMarker = 'old'; });
  // Пока на сервере ничего не менялось, фоновое обновление не трогает ни плеер, ни черновик.
  await backgroundRefresh(page);
  expect(await player.evaluate((video) => video.pultMarker)).toBe('old');
  await expect(page.locator('[data-comment-text]')).toHaveValue('ещё пишу…');

  // Агент принял правку и опубликовал новый preview.
  for (const comment of readComments(projectDir)) acceptComment(projectDir, comment.id);
  addSecondRevision(projectDir, 'Перфекционизм – тормоз');
  // Срабатывает настоящий 20-секундный таймер пульта, а не прямой вызов refresh.
  await page.clock.fastForward(20_000);

  await expect(page.locator('[data-notice]')).toHaveText('Появилась новая версия видео – посмотрите её перед утверждением.');
  const freshUrl = await page.evaluate(() => api('/api/cards').then((cards) => [...cards.waiting, ...cards.working]
    .flatMap((card) => card.variants)
    .find((variant) => variant.key === 'waiting-clip').video.url));
  const freshVersion = new URL(freshUrl, 'http://127.0.0.1').searchParams.get('v');
  expect(freshVersion).toMatch(/^[A-Za-z0-9_-]{16}$/);
  await expect(player).toHaveAttribute('src', new RegExp(`[?&]v=${freshVersion}(&|$)`));
  expect(await player.getAttribute('src')).not.toBe(oldSrc);
  await expect(page.locator('[data-comment-text]')).toHaveValue('ещё пишу…');
  await expect(page.locator('[data-variant-status]')).toHaveText('Ждёт меня');
  await expect(page.locator('.approve')).toBeVisible();
  await expect(page.locator('[data-viewed]')).not.toBeChecked();
  await expect(page.locator('button', { hasText: 'Утверждаю' })).toBeDisabled();
});

test('a card drawn without an approval ticket announces when one appears', async ({ page }) => {
  const projectDir = path.join(projectsDir, 'waiting-clip');
  await openCard(page, 'Перфекционизм');
  await addEdit(page, 'Правка до повторного открытия');
  // Открываем карточку заново: теперь она нарисована, пока утверждать было нельзя.
  await page.locator('button', { hasText: '← Все ролики' }).click();
  await page.locator('.card', { hasText: 'Перфекционизм' }).click();
  await expect(page.locator('[data-variant-next]')).toHaveText('Ждёт агента: 1 правка');
  await expect(page.locator('.approve')).toBeHidden();
  // Агент принял правку, не пересобирая preview: тот же файл снова можно утвердить –
  // но блок не должен появиться молча.
  for (const comment of readComments(projectDir)) acceptComment(projectDir, comment.id);
  await backgroundRefresh(page);
  await expect(page.locator('[data-notice]')).toHaveText('Preview теперь можно утвердить – посмотрите его целиком перед утверждением.');
  await expect(page.locator('[data-variant-status]')).toHaveText('Ждёт меня');
  await expect(page.locator('.approve')).toBeVisible();
  await expect(page.locator('[data-viewed]')).not.toBeChecked();
});

// A3: ролик утвердили вне пульта (агент через CLI, движком approveBrief), пока карточка
// открыта, – подпись под плеером должна догнать статус без полной перерисовки.
test('the player label follows an approval made outside the pult, without resetting the player', async ({ page }) => {
  let built;
  await restartWith((dir) => {
    built = addDraftProject(dir, {
      folder: 'approve-outside',
      name: 'Утверждаем в фоне',
      previewBytes: playableVideoBytes,
    });
  });
  await openCard(page, 'Утверждаем в фоне');
  await expect(page.locator('.player__label')).toHaveText('Preview на проверку');
  const player = page.locator('[data-player]');
  await waitForPlayerMetadata(page);
  await seekPlayer(page, 1);
  await player.evaluate((video) => { video.pultMarker = 'kept'; });

  // Утверждаем той же функцией, что фикстура addDraftProject({ approve: true }) – но
  // напрямую, минуя пульт: агент утверждает ролики и через CLI.
  approveDraft(built.projectDir, built.draft.jsonPath);
  await backgroundRefresh(page);

  await expect(page.locator('.player__label')).toHaveText('Утверждённый preview – агент собирает финал');
  await expect(page.locator('[data-variant-next]')).toHaveText('Утверждено – агент собирает финал');
  // Плеер остался тем же элементом (маркер не потерялся), и позицию не сбросило.
  await expect(player).toHaveCount(1);
  expect(await player.evaluate((video) => video.pultMarker)).toBe('kept');
  const currentTime = await player.evaluate((video) => video.currentTime);
  expect(currentTime).toBeCloseTo(1, 0);
});

// A3, второй сценарий: пока человек смотрит старую версию из Истории, подпись под плеером
// описывает именно её – фоновое обновление не должно её подменить свежей. Вернувшись к
// текущей версии, человек должен увидеть уже свежую подпись, а не ту, что была при открытии.
test('a background approval does not change the label while watching History, but the fresh one shows after returning', async ({ page }) => {
  let secondDraft;
  await restartWith((dir) => {
    const built = addDraftProject(dir, {
      folder: 'history-then-approve', name: 'Утверждаем поверх Истории', approve: true, final: true,
    });
    ({ draft: secondDraft } = addSecondRevision(built.projectDir, 'Утверждаем поверх Истории'));
  });
  await openCard(page, 'Утверждаем поверх Истории');
  await page.locator('button', { hasText: 'История' }).click();
  const historyButton = page.locator('.history button').first();
  const historyLabel = await historyButton.textContent();
  await historyButton.click();
  await expect(page.locator('.history-bar')).toBeVisible();
  await expect(page.locator('.player__label')).toHaveText(historyLabel);

  const projectDir = path.join(projectsDir, 'history-then-approve');
  approveDraft(projectDir, secondDraft.jsonPath);
  await backgroundRefresh(page);
  // Всё ещё смотрим старую версию – фон не тронул её подпись.
  await expect(page.locator('.player__label')).toHaveText(historyLabel);

  await page.locator('button', { hasText: 'Вернуться к текущей' }).click();
  await expect(page.locator('.history-bar')).toBeHidden();
  await expect(page.locator('.player__label')).toHaveText('Утверждённый preview – агент собирает финал');
});

// A3, третий сценарий из формулировки задачи: агент опубликовал новую ревизию brief, но ещё
// не собрал под неё preview – старый файл на диске больше не относится к текущему brief.
test('a brief revision published without a new preview marks the label stale', async ({ page }) => {
  let built;
  await restartWith((dir) => {
    built = addDraftProject(dir, {
      folder: 'stale-preview', name: 'Ждём новый preview', previewBytes: playableVideoBytes,
    });
  });
  await openCard(page, 'Ждём новый preview');
  await expect(page.locator('.player__label')).toHaveText('Preview на проверку');
  const player = page.locator('[data-player]');
  await waitForPlayerMetadata(page);
  await player.evaluate((video) => { video.pultMarker = 'kept'; });

  publishDraftWithoutPreview(built.projectDir, 'Ждём новый preview');
  await backgroundRefresh(page);

  await expect(page.locator('.player__label')).toHaveText('Preview устарел – агент готовит новый');
  // Файл на диске не менялся – плеер остался тем же элементом.
  await expect(player).toHaveCount(1);
  expect(await player.evaluate((video) => video.pultMarker)).toBe('kept');
});

test('deleting an edit while watching History keeps approval locked', async ({ page }) => {
  await restartWith(historyFixture('history-delete', 'Удаляю правку в Истории'));
  await openCard(page, 'Удаляю правку в Истории');
  await addEdit(page, 'Правка при просмотре старой версии');
  await expect(page.locator('.approve')).toBeHidden();
  await page.locator('button', { hasText: 'История' }).click();
  await page.locator('.history button').first().click();
  await expect(page.locator('.history-bar')).toBeVisible();
  await page.locator('[data-comment-list] button', { hasText: 'Удалить' }).click();
  await expect(page.locator('[data-comment-list]')).toContainText('Правок пока нет.');
  // Блок утверждения вернулся – но человек всё ещё смотрит старую версию.
  await expect(page.locator('.approve')).toBeVisible();
  await page.check('[data-viewed]');
  await expect(page.locator('.history-bar')).toBeVisible();
  await expect(page.locator('button', { hasText: 'Утверждаю' })).toBeDisabled();
  await expect(page.locator('button', { hasText: 'Добавить правку' })).toBeDisabled();
  await page.locator('button', { hasText: 'Вернуться к текущей' }).click();
  await expect(page.locator('button', { hasText: 'Утверждаю' })).toBeEnabled();
  await expect(page.locator('button', { hasText: 'Добавить правку' })).toBeEnabled();
});

test('the list redraws when the server returns to an earlier state', async ({ page }) => {
  const projectDir = path.join(projectsDir, 'waiting-clip');
  await openCard(page, 'Перфекционизм');
  await addEdit(page, 'Правка для списка');
  await expect(page.locator('[data-variant-next]')).toHaveText('Ждёт агента: 1 правка');
  await page.locator('button', { hasText: '← Все ролики' }).click();
  const card = page.locator('.card', { hasText: 'Перфекционизм' });
  await expect(card.locator('.card__next')).toHaveText('Ждёт агента: 1 правка');
  // Агент принял правку, не пересобирая preview: данные сервера снова те же, что при
  // первой отрисовке списка, – но на экране сейчас другой список, и его нужно обновить.
  for (const comment of readComments(projectDir)) acceptComment(projectDir, comment.id);
  await backgroundRefresh(page);
  await expect(card.locator('.card__next')).toHaveText('Посмотрите preview и утвердите');
});

test('a background refresh clears only its own error, never the author\'s', async ({ page }) => {
  await openCard(page, 'Перфекционизм');
  const notice = page.locator('[data-notice]');
  await page.route('**/api/cards', (route) => route.abort());
  await backgroundRefresh(page);
  await expect(notice).toHaveText('Пульт не отвечает – откройте его снова значком «Пульт роликов».');
  await page.unroute('**/api/cards');
  await backgroundRefresh(page);
  await expect(notice).toBeHidden();
  await page.locator('button', { hasText: 'Добавить правку' }).click();
  await expect(notice).toHaveText('Напишите, что поправить.');
  await backgroundRefresh(page);
  await expect(notice).toHaveText('Напишите, что поправить.');
});

test('an approved preview keeps its label even while an edit waits for the agent', async ({ page }) => {
  await openCard(page, 'Перфекционизм');
  await page.check('[data-viewed]');
  await page.locator('button', { hasText: 'Утверждаю' }).click();
  await expect(page.locator('[data-variant-next]')).toHaveText('Утверждено – агент собирает финал');
  await expect(page.locator('.player__label')).toHaveText('Утверждённый preview – агент собирает финал');
  await addEdit(page, 'Ещё одна мысль после утверждения');
  await page.locator('button', { hasText: '← Все ролики' }).click();
  await page.locator('.card', { hasText: 'Перфекционизм' }).click();
  await expect(page.locator('[data-variant-next]')).toHaveText('Ждёт агента: 1 правка');
  await expect(page.locator('.player__label')).toHaveText('Утверждённый preview – агент собирает финал');
});

// Второй круг: финал v1 на диске, утверждён v2. На экране – утверждённый preview v2 с
// честной подписью, а не прежний финал под видом «Финальная версия».
test('after a second approval the approved preview is shown instead of the previous final', async ({ page }) => {
  await restartWith((dir) => {
    const built = addDraftProject(dir, { folder: 'second-round', name: 'Второй круг', approve: true, final: true });
    addSecondRevision(built.projectDir, 'Второй круг');
  });
  await openCard(page, 'Второй круг');
  await page.check('[data-viewed]');
  await page.locator('button', { hasText: 'Утверждаю' }).click();
  await expect(page.locator('[data-variant-next]')).toHaveText('Утверждено – агент собирает финал');
  await expect(page.locator('.player__label')).toHaveText('Утверждённый preview – агент собирает финал');
});

test('a video that is not there yet is announced inside the empty player', async ({ page }) => {
  await restartWith((dir) => {
    addDraftProject(dir, { folder: 'no-preview', name: 'Ещё без видео', preview: false });
  });
  await openCard(page, 'Ещё без видео');
  await expect(page.locator('[data-player]')).toHaveCount(0);
  await expect(page.locator('.player--empty .player__label')).toHaveText('Видео пока нет');
});

// --- Черновая нарезка до слоя ---

// Фикстура: keep 0–2 и 3–5 из исходника 6 с – два выреза по секунде: на 0:02 в нарезке (с
// причиной из списка кусков) и хвост на 0:04 (без причины). Пульт сканирует projects/ на
// каждый запрос, поэтому ролик можно добавить в папку теста прямо перед открытием страницы.
const ROUGH_TITLE = 'Оговорки в кадре';
const ROUGH_FIRST_CUT = '0:02 – вырезано 1,0 с: вырезан повтор «Первое»';
const ROUGH_HINT = 'Отметили оговорки – агент вырежет их и продолжит без повторного показа. '
  + 'Хотите посмотреть ещё раз – не нажимайте, оставьте правки';
const ROUGH_REBUILT = 'Появилась новая черновая нарезка – посмотрите её.';

function addPlayableRoughCut(dir) {
  return addRoughCutProject(dir, { folder: 'rough-clip', name: ROUGH_TITLE, videoBytes: playableVideoBytes });
}

const roughCutViewed = (page) => page.getByLabel('Я посмотрел нарезку целиком');
const roughCutReady = (page) => page.locator('button', { hasText: 'Нарезка готова' });
const roughCutMark = (page) => page.locator('.roughcut .confirmed');
const MARK_TODAY = /^✅ Нарезка подтверждена в \d{2}:\d{2}$/;

test('a rough cut waits for the author with its cut list and no approval', async ({ page }) => {
  addPlayableRoughCut(projectsDir);
  await page.goto(session.url);
  const card = page.locator('[data-section="waiting"] .card', { hasText: ROUGH_TITLE });
  await expect(card.locator('.card__next')).toHaveText('Черновая нарезка – посмотрите и отметьте оговорки');
  await card.click();
  await expect(page.locator('[data-view="detail"]')).toBeVisible();
  await expect(page.locator('[data-variant-status]')).toHaveText('Ждёт меня');
  await expect(page.locator('.player__label')).toHaveText('Черновая нарезка без графики');
  // Нарезку не утверждают: ни кнопки «Утверждаю», ни пустой коробки блока утверждения.
  await expect(page.locator('button', { hasText: 'Утверждаю' })).toHaveCount(0);
  await expect(page.locator('.approve')).toBeHidden();
  const cuts = page.locator('[data-roughcut-cuts]');
  await expect(cuts.locator('h3')).toHaveText('Что вырезал агент (2 места, 2,0 с)');
  // Хвост без причины – без «: null» в конце строки.
  await expect(cuts.locator('li')).toHaveText([ROUGH_FIRST_CUT, '0:04 – вырезано 1,0 с']);
  await waitForPlayerMetadata(page);
  await cuts.locator('button', { hasText: ROUGH_FIRST_CUT }).click();
  // Клик ставит видео за секунду до стыка: 2 − 1 = 1.
  const player = page.locator('[data-player]');
  await expect.poll(async () => Math.abs(await player.evaluate((video) => video.currentTime) - 1))
    .toBeLessThanOrEqual(0.1);
});

test('confirming the rough cut needs the full-view checkbox', async ({ page }) => {
  const { projectDir } = addPlayableRoughCut(projectsDir);
  await openCard(page, ROUGH_TITLE);
  const block = page.locator('.roughcut');
  await expect(block.locator('h3')).toHaveText('Черновая нарезка');
  await expect(block).toContainText(ROUGH_HINT);
  await expect(roughCutReady(page)).toBeDisabled();
  await roughCutViewed(page).check();
  await expect(roughCutReady(page)).toBeEnabled();
  await roughCutReady(page).click();
  await expect(page.locator('[data-notice]')).toHaveText('Нарезка подтверждена. Скопируйте фразу для агента – он соберёт слой.');
  await expect(page.locator('[data-variant-status]')).toHaveText('В работе');
  await expect(page.locator('[data-variant-next]')).toHaveText('Нарезка подтверждена – агент собирает слой');
  // Подтверждённая нарезка остаётся на экране, но подтверждать её больше нечего.
  await expect(roughCutReady(page)).toHaveCount(0);
  await expect(page.locator('.player__label')).toHaveText('Черновая нарезка без графики');
  expect(readProjectManifest(projectDir).roughCut).toMatchObject({ status: 'confirmed', confirmedBy: 'pult' });
  await page.locator('button', { hasText: '← Все ролики' }).click();
  await expect(page.locator('[data-section="working"]')).toContainText(ROUGH_TITLE);
});

test('an edit on the rough cut is saved at the current second and the cut can still be confirmed', async ({ page }) => {
  const { projectDir } = addPlayableRoughCut(projectsDir);
  await openCard(page, ROUGH_TITLE);
  await waitForPlayerMetadata(page);
  await seekPlayer(page, 3.4);
  await addEdit(page, 'Оговорка – вырежи слово');
  await expect(page.locator('[data-variant-next]')).toHaveText('Ждёт агента: 1 правка');
  await expect(page.locator('[data-comment-list] .comment').first().locator('button').first()).toHaveText('0:03');
  const comments = readComments(projectDir);
  expect(comments).toHaveLength(1);
  expect(comments[0].timeSec).toBeCloseTo(3.4, 0);
  expect(comments[0].video.kind).toBe('roughcut');
  // Правка оставлена к нарезке: нарезка на экране, и её всё так же можно подтвердить.
  await expect(page.locator('.player__label')).toHaveText('Черновая нарезка без графики');
  await expect(roughCutReady(page)).toBeVisible();
  await roughCutViewed(page).check();
  await expect(roughCutReady(page)).toBeEnabled();
});

test('watching a past render locks «Нарезка готова» like «Утверждаю»', async ({ page }) => {
  await restartWith((dir) => {
    const built = addDraftProject(dir, { folder: 'rough-history', name: ROUGH_TITLE, approve: true, final: true });
    republishRoughCut(built.projectDir, { version: 1, videoBytes: playableVideoBytes });
  });
  await openCard(page, ROUGH_TITLE);
  await expect(page.locator('.player__label')).toHaveText('Черновая нарезка без графики');
  await roughCutViewed(page).check();
  await expect(roughCutReady(page)).toBeEnabled();
  await page.locator('button', { hasText: 'История' }).click();
  await page.locator('.history button').first().click();
  await expect(page.locator('.history-bar')).toBeVisible();
  await expect(roughCutReady(page)).toBeDisabled();
  await page.locator('button', { hasText: 'Вернуться к текущей' }).click();
  await expect(page.locator('.history-bar')).toBeHidden();
  await expect(roughCutReady(page)).toBeEnabled();
});

test('a rough cut confirmed in chat turns the confirm block into the mark on the next refresh, keeping the player', async ({ page }) => {
  const { projectDir } = addPlayableRoughCut(projectsDir);
  await openCard(page, ROUGH_TITLE);
  await expect(page.locator('.roughcut')).toBeVisible();
  const player = page.locator('[data-player]');
  await player.evaluate((video) => { video.pultMarker = 'kept'; });
  // Автор написал агенту «режь сам» – тот подтвердил нарезку в чате, минуя пульт.
  const manifest = readProjectManifest(projectDir);
  confirmRoughCut({ dir: projectDir, manifest }, { expectedSha256: manifest.roughCut.sha256, by: 'chat' });
  await backgroundRefresh(page);
  // Блок не исчезает: на месте кнопки – отметка, что подтверждение уже принято.
  await expect(page.locator('.roughcut')).toBeVisible();
  await expect(roughCutMark(page)).toHaveText(MARK_TODAY);
  await expect(roughCutReady(page)).toHaveCount(0);
  await expect(roughCutViewed(page)).toHaveCount(0);
  await expect(page.locator('[data-variant-next]')).toHaveText('Нарезка подтверждена – агент собирает слой');
  await expect(page.locator('[data-roughcut-cuts] h3')).toHaveText('Что вырезал агент (2 места, 2,0 с)');
  await expect(player).toHaveCount(1);
  expect(await player.evaluate((video) => video.pultMarker)).toBe('kept');
});

test('after «Нарезка готова» the block keeps a visible confirmation mark, also after a reload', async ({ page }) => {
  addPlayableRoughCut(projectsDir);
  await openCard(page, ROUGH_TITLE);
  await roughCutViewed(page).check();
  await roughCutReady(page).click();
  const block = page.locator('.roughcut');
  await expect(block).toBeVisible();
  await expect(block.locator('h3')).toHaveText('Черновая нарезка');
  await expect(roughCutMark(page)).toHaveText(MARK_TODAY);
  // Ни кнопки, ни флажка, ни подсказки: только отметка, чтобы автор видел, что уже нажал.
  await expect(roughCutReady(page)).toHaveCount(0);
  await expect(roughCutViewed(page)).toHaveCount(0);
  await expect(block.locator('.hint')).toHaveCount(0);
  await page.reload();
  await page.locator('.card', { hasText: ROUGH_TITLE }).click();
  await expect(page.locator('[data-view="detail"]')).toBeVisible();
  await expect(roughCutMark(page)).toHaveText(MARK_TODAY);
  await expect(roughCutReady(page)).toHaveCount(0);
});

// Московское время фиксирует и часовой пояс браузера, и «сегодня» (page.clock.setFixedTime):
// ожидаемые строки – буквальные, а не пересчитанные тем же кодом, что в пульте.
async function openMarkedCard(browser, { confirmedAt, now }) {
  addRoughCutProject(projectsDir, {
    folder: 'rough-marked',
    name: ROUGH_TITLE,
    videoBytes: playableVideoBytes,
    status: 'confirmed',
    confirmedAt,
  });
  const context = await browser.newContext({ timezoneId: 'Europe/Moscow', locale: 'ru-RU' });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(now));
  await openCard(page, ROUGH_TITLE);
  return { context, page };
}

test('the mark shows only the time for a confirmation made today (browser local time)', async ({ browser }) => {
  const { context, page } = await openMarkedCard(browser, {
    confirmedAt: '2026-10-03T07:11:00.000Z',
    now: '2026-10-03T12:00:00.000Z',
  });
  try {
    await expect(roughCutMark(page)).toHaveText('✅ Нарезка подтверждена в 10:11');
  } finally {
    await context.close();
  }
});

test('the mark names the day when the rough cut was confirmed earlier', async ({ browser }) => {
  // 21:05 UTC – уже 00:05 следующих суток по Москве: день и час считаются по местному времени.
  const { context, page } = await openMarkedCard(browser, {
    confirmedAt: '2026-10-02T21:05:00.000Z',
    now: '2026-10-04T12:00:00.000Z',
  });
  try {
    await expect(roughCutMark(page)).toHaveText('✅ Нарезка подтверждена 3 октября в 00:05');
  } finally {
    await context.close();
  }
});

test('the confirmation mark stays while a past render is on screen', async ({ page }) => {
  await restartWith((dir) => {
    const built = addDraftProject(dir, { folder: 'rough-history', name: ROUGH_TITLE, approve: true, final: true });
    republishRoughCut(built.projectDir, { version: 1, videoBytes: playableVideoBytes });
    const manifest = readProjectManifest(built.projectDir);
    confirmRoughCut({ dir: built.projectDir, manifest }, { expectedSha256: manifest.roughCut.sha256, by: 'chat' });
  });
  await openCard(page, ROUGH_TITLE);
  await expect(roughCutMark(page)).toHaveText(MARK_TODAY);
  await page.locator('button', { hasText: 'История' }).click();
  await page.locator('.history button').first().click();
  await expect(page.locator('.history-bar')).toBeVisible();
  // Отметка ничего не блокирует и не пропадает: «прошлая версия» – про видео, не про решение автора.
  await expect(roughCutMark(page)).toHaveText(MARK_TODAY);
  await page.locator('button', { hasText: 'Вернуться к текущей' }).click();
  await expect(page.locator('.history-bar')).toBeHidden();
  await expect(roughCutMark(page)).toHaveText(MARK_TODAY);
});

test('the mark falls back to a bare confirmation when the time is missing or broken', async ({ page }) => {
  await page.goto(session.url);
  const marks = await page.evaluate(() => [undefined, null, '', 'вчера', '2026-13-45T99:99:99Z']
    .map((iso) => formatConfirmedAt(iso, new Date('2026-10-03T12:00:00.000Z'))));
  expect(marks).toEqual(Array(5).fill('✅ Нарезка подтверждена'));
});

test('a new rough cut while the card is open reloads the player and says so', async ({ page }) => {
  const { projectDir } = addPlayableRoughCut(projectsDir);
  await openCard(page, ROUGH_TITLE);
  const oldSrc = await page.locator('[data-player]').getAttribute('src');
  await roughCutViewed(page).check();
  republishRoughCut(projectDir, { version: 2, keep: [{ start: 0, end: 4 }], videoBytes: playableVideoBytes });
  await backgroundRefresh(page);
  await expect(page.locator('[data-notice]')).toHaveText(ROUGH_REBUILT);
  expect(await page.locator('[data-player]').getAttribute('src')).not.toBe(oldSrc);
  await expect(page.locator('[data-roughcut-cuts] h3')).toHaveText('Что вырезал агент (1 место, 2,0 с)');
  await expect(roughCutViewed(page)).not.toBeChecked();
  await expect(roughCutReady(page)).toBeDisabled();
});

test('«Нарезка готова» on a cut the agent has just rebuilt shows the new cut instead', async ({ page }) => {
  const { projectDir } = addPlayableRoughCut(projectsDir);
  await openCard(page, ROUGH_TITLE);
  await roughCutViewed(page).check();
  // Агент собрал v02, а страница ещё не узнала об этом: билет v01 больше не действует.
  republishRoughCut(projectDir, { version: 2, keep: [{ start: 0, end: 4 }], videoBytes: playableVideoBytes });
  await roughCutReady(page).click();
  await expect(page.locator('[data-notice]')).toHaveText(ROUGH_REBUILT);
  await expect(page.locator('[data-roughcut-cuts] h3')).toHaveText('Что вырезал агент (1 место, 2,0 с)');
  await expect(roughCutViewed(page)).not.toBeChecked();
  expect(readProjectManifest(projectDir).roughCut).toMatchObject({ editPath: 'edit/roughcut-v02.json', status: 'review' });
});

test('a damaged rough cut file shows the server text and leaves the card as it is', async ({ page }) => {
  const { projectDir } = addPlayableRoughCut(projectsDir);
  await openCard(page, ROUGH_TITLE);
  await roughCutViewed(page).check();
  // Байты копии на диске больше не совпадают с паспортом: обновление страницы не поможет.
  fs.appendFileSync(path.join(projectDir, 'previews', 'roughcut-v01.mp4'), 'changed after build');
  await roughCutReady(page).click();
  await expect(page.locator('[data-notice]')).toHaveText(
    'Файл нарезки не совпадает с паспортом – попросите агента пересобрать нарезку',
  );
  await expect(roughCutViewed(page)).toBeChecked();
  await expect(roughCutReady(page)).toBeEnabled();
  expect(readProjectManifest(projectDir).roughCut.status).toBe('review');
});

test('the cut list header declines the number of places', async ({ page }) => {
  addRoughCutProject(projectsDir, {
    folder: 'five-cuts',
    name: 'Пять вырезов',
    videoBytes: playableVideoBytes,
    keep: [0, 2, 4, 6, 8].map((start) => ({ start, end: start + 1 })),
    sourceDuration: 10,
  });
  await openCard(page, 'Пять вырезов');
  await expect(page.locator('[data-roughcut-cuts] h3')).toHaveText('Что вырезал агент (5 мест, 5,0 с)');
});

test('card titles stay bold and the handoff hint sits flush', async ({ page }) => {
  await page.goto(session.url);
  const weight = await page.locator('.card__title').first().evaluate((node) => getComputedStyle(node).fontWeight);
  expect(weight).toBe('600');
  await page.locator('.card', { hasText: 'Перфекционизм' }).click();
  const margins = await page.locator('.agent-handoff .hint')
    .evaluate((node) => [getComputedStyle(node).marginTop, getComputedStyle(node).marginBottom]);
  expect(margins).toEqual(['0px', '0px']);
});

// document.fonts.check('16px Onest') – базовая проверка из плана задачи, но в некоторых
// движках она возвращает true даже для незнакомых семейств, поэтому она – не единственное
// доказательство. Настоящее доказательство того, что файл действительно загрузился, –
// поиск загруженного FontFace с именем Onest в document.fonts. Кавычки вокруг family
// снимаем: браузеры отдают либо "Onest", либо Onest в зависимости от того, как шрифт
// объявлен в @font-face.
test('the pult loads its own Onest font instead of falling back to a system one', async ({ page }) => {
  await page.goto(session.url);
  const result = await page.evaluate(async () => {
    await document.fonts.ready;
    const checked = document.fonts.check('16px Onest');
    const face = [...document.fonts].find((item) => item.family.replace(/^['"]|['"]$/g, '') === 'Onest');
    return { checked, onest: face ? { family: face.family, status: face.status } : null };
  });
  expect(result.checked).toBe(true);
  expect(result.onest).toBeTruthy();
  expect(result.onest.status).toBe('loaded');
  const bodyFont = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
  expect(bodyFont.replace(/^['"]|['"]$/g, '')).toMatch(/^Onest\b/);
});

// #110: чистый полный preview рендерится без вшитой надписи – «ЧЕРНОВИК» показывает плеер, пока brief не
// утверждён. «Утверждаю» сразу продвигает тот же файл в финал: надпись пропадает, карточка «Готов».
test('a clean preview shows the ЧЕРНОВИК overlay until approval gives the final at once', async ({ page }) => {
  const { finalizeApproval } = require('../scripts/project/approve-final');
  await restartWith((dir) => {
    addDraftProject(dir, { folder: 'clean-clip', name: 'Чистый preview', cleanPreview: true });
  }, fakeCapture, {
    finalizeApprovalImpl: (workspace, approvedPath) => finalizeApproval(workspace, approvedPath, { startQa: () => ({ status: 'queued' }) }),
  });
  await openCard(page, 'Чистый preview');
  const overlay = page.locator('[data-draft-overlay]');
  await expect(overlay).toBeVisible();
  await expect(overlay).toHaveText('ЧЕРНОВИК');
  await page.check('[data-viewed]');
  await page.locator('button', { hasText: 'Утверждаю' }).click();
  await expect(page.locator('[data-notice]')).toContainText('Финал готов');
  await expect(page.locator('[data-variant-next]')).toHaveText('Готов – можно забирать');
  await expect(page.locator('[data-draft-overlay]')).toBeHidden();
});

test('an approved preview without a final has no ЧЕРНОВИК overlay', async ({ page }) => {
  await restartWith((dir) => {
    addDraftProject(dir, { folder: 'approved-clip', name: 'Утверждён без финала', approve: true });
  });
  await openCard(page, 'Утверждён без финала');
  await expect(page.locator('[data-player]')).toBeVisible();
  await expect(page.locator('[data-draft-overlay]')).toBeHidden();
});
