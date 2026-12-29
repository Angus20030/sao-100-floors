// AI-assisted original floor implementation for @Angus20030.
// Side commissions for Floor 084, on top of the main route. Progress and the
// one-time rewards go through the shared quest log (S15, docs/shared/quest-log);
// the two mechanisms use the shared puzzle rules and panel (S18, docs/shared/puzzles).
// The floor decides when a step is done; the log only refuses skipped steps and
// pays each reward once, even across reloads and tabs.
import type * as THREE from 'three/webgpu';
import type { Materials } from './environment.js';
import { marker } from './kitbash-zones.js';

const FLOOR = 84;
const shared = {
  quests: '../../../shared/quest-log/quest-log.js',
  puzzles: '../../../shared/puzzles/puzzles.js',
  panel: '../../../shared/puzzles/puzzle-panel.js',
};

type Spot = readonly [number, number];
interface Reward { id: string; col: number; heals: number }
interface QuestDef { floor: number; id: string; title: string; giver: string; steps: { id: string; text: string }[]; reward: Reward }
interface QuestEntry { id: string; state: 'unknown' | 'active' | 'ready' | 'done'; next: { id: string } | null }
interface QuestLog {
  status: string; warning: string;
  accept(floor: number, id: string): Promise<{ ok: boolean }>;
  advance(floor: number, id: string, step: string): Promise<{ ok: boolean }>;
  claim(floor: number, id: string): Promise<Reward | null>;
  state(floor: number, id: string): QuestEntry['state'];
  next(floor: number, id: string): { id: string } | null;
}
interface PuzzleResult { done: boolean; status: 'playing' | 'solved' | 'failed' | 'skipped' }
interface Puzzle { result(): PuzzleResult; skip(): { ok: boolean; cost?: number } }
interface Panel { destroy(): void }
interface Shared {
  defineQuests(list: QuestDef[]): unknown;
  createQuestLog(options: { quests: unknown }): QuestLog;
  createLightsOut(options: object): Puzzle;
  createBullsCows(options: object): Puzzle;
  mountPuzzlePanel(parent: HTMLElement, game: Puzzle, options: object): Panel;
}

// Where the commissions happen. Every spot sits on the walkable deck.
export const SIDE_SPOTS = {
  crates: [[26, 8], [61, -6], [70, 3]] as Spot[],
  lenses: [122, 4] as Spot,
  toolbox: [146, -12] as Spot,
};

const QUESTS: QuestDef[] = [
  { floor: FLOOR, id: 'rivet-crates', title: '失落的鉚釘箱', giver: '陸鉚',
    steps: [{ id: 'find-crates', text: '找回三箱鉚釘（王城、工棚、風橋口）' }, { id: 'report-lumao', text: '把鉚釘交給陸鉚' }],
    reward: { id: 'f084-rivet-crates', col: 70, heals: 1 } },
  { floor: FLOOR, id: 'bridge-patrol', title: '風橋巡邏', giver: '風橋警鐘',
    steps: [{ id: 'clear-hounds', text: '趕走風橋上的兩隻巡梁獵犬' }, { id: 'ring-bell', text: '回到風橋警鐘報平安' }],
    reward: { id: 'f084-bridge-patrol', col: 60, heals: 0 } },
  { floor: FLOOR, id: 'mirror-lenses', title: '巨鏡的偏光片', giver: '岑曜',
    steps: [{ id: 'align-lenses', text: '到觀星台東側鏡台，把偏光片全部轉暗' }, { id: 'report-cenyao', text: '回報岑曜' }],
    reward: { id: 'f084-mirror-lenses', col: 80, heals: 0 } },
  { floor: FLOOR, id: 'worker-toolbox', title: '工人的工具箱', giver: '吊籠工人',
    steps: [{ id: 'open-toolbox', text: '打開檢修路旁的密碼工具箱' }, { id: 'report-worker', text: '把工具交還吊籠工人' }],
    reward: { id: 'f084-worker-toolbox', col: 50, heals: 2 } },
];

export interface SideHost {
  scene: THREE.Scene;
  materials: Materials;
  progress: { story: number; coins: number; crates: number };
  message(text: string, seconds?: number): void;
  chime(): void;
  persist(): void;
  addHeals(count: number): void;
  beastsLeft(): number;
  /** The puzzle window pauses the game while it is open. */
  pause(open: boolean): void;
}

export type SideAction = 'crate-0' | 'crate-1' | 'crate-2' | 'lenses' | 'toolbox' | 'worker';

export async function createSideQuests(host: SideHost) {
  const [questLib, puzzleLib, panelLib] = await Promise.all([
    import(shared.quests), import(shared.puzzles), import(shared.panel),
  ]) as [Pick<Shared, 'defineQuests' | 'createQuestLog'>, Pick<Shared, 'createLightsOut' | 'createBullsCows'>, Pick<Shared, 'mountPuzzlePanel'>];
  const log = questLib.createQuestLog({ quests: questLib.defineQuests(QUESTS) });
  const { progress } = host;
  const state = (id: string) => log.state(FLOOR, id);
  const next = (id: string) => log.next(FLOOR, id)?.id ?? '';
  let busy = false;

  // glowing markers on the quest objects, shown only while they are wanted
  const crateMarks = SIDE_SPOTS.crates.map(([x, z]) => marker(host.scene, host.materials, x, z, true));
  const lensMark = marker(host.scene, host.materials, ...SIDE_SPOTS.lenses);
  const toolboxMark = marker(host.scene, host.materials, ...SIDE_SPOTS.toolbox, true);

  const dialog = document.getElementById('puzzle-dialog') as HTMLDialogElement;
  const title = document.getElementById('puzzle-title')!;
  const help = document.getElementById('puzzle-help')!;
  const panelHost = document.getElementById('puzzle-host')!;
  const resetButton = document.getElementById('puzzle-reset') as HTMLButtonElement;
  let panel: Panel | null = null;
  let restart: (() => void) | null = null;

  function sync() {
    const wantCrates = state('rivet-crates') === 'active' && next('rivet-crates') === 'find-crates';
    crateMarks.forEach((mark, i) => { mark.visible = wantCrates && !(progress.crates & (1 << i)); });
    lensMark.visible = state('mirror-lenses') === 'active' && next('mirror-lenses') === 'align-lenses';
    toolboxMark.visible = state('worker-toolbox') === 'active' && next('worker-toolbox') === 'open-toolbox';
  }

  // Runs one quest-log call at a time, so a held key cannot pay twice.
  async function guarded(task: () => Promise<void>) {
    if (busy) return;
    busy = true;
    try { await task(); } finally { busy = false; sync(); }
  }
  async function offer(id: string, line: string) {
    const quest = QUESTS.find(q => q.id === id)!;
    const accepted = await log.accept(FLOOR, id);
    if (!accepted.ok) return;
    host.chime();
    host.message(`${line}\n支線〈${quest.title}〉：${quest.steps[0].text}`, 5);
  }
  async function finish(id: string, stepId: string, line: string) {
    const quest = QUESTS.find(q => q.id === id)!;
    if (!(await log.advance(FLOOR, id, stepId)).ok) return;
    const reward = await log.claim(FLOOR, id);
    if (!reward) {
      host.message(log.warning || '任務紀錄沒有寫入，這次不發獎勵。', 4);
      return;
    }
    progress.coins += reward.col;
    if (reward.heals) host.addHeals(reward.heals);
    host.persist();
    host.chime();
    host.message(`${line}\n支線〈${quest.title}〉完成 · +${reward.col} Col${reward.heals ? ` · 回復結晶 +${reward.heals}` : ''}`, 5);
  }

  /** Extra line for 陸鉚; returns false when there is nothing to add. */
  function talkSmith(firstMeeting: boolean) {
    if (firstMeeting) return false;
    const id = 'rivet-crates';
    if (state(id) === 'unknown') { void guarded(() => offer(id, '陸鉚：昨晚強風吹翻了三箱鉚釘，沒有它們，鍛台撐不過下一班。')); return true; }
    if (state(id) !== 'active') return false;
    if (next(id) === 'report-lumao') { void guarded(() => finish(id, 'report-lumao', '陸鉚：三箱都在，鍛台今晚可以開爐了。')); return true; }
    const found = [0, 1, 2].filter(i => progress.crates & (1 << i)).length;
    host.message(`陸鉚：鉚釘箱還差 ${3 - found} 箱。一箱在王城街口，一箱在工棚後面，一箱滾到風橋口了。`, 4);
    return true;
  }
  /** Extra line for 岑曜 once the observatory is open. */
  function talkAstronomer() {
    if (progress.story < 2) return false;
    const id = 'mirror-lenses';
    if (state(id) === 'unknown') { void guarded(() => offer(id, '岑曜：巨鏡停住了，可東側鏡台的偏光片全被風吹亂，夜裡會把光打進工人的眼睛。')); return true; }
    if (state(id) !== 'active') return false;
    if (next(id) === 'report-cenyao') { void guarded(() => finish(id, 'report-cenyao', '岑曜：光線收住了。今晚的星圖會很清楚。')); return true; }
    host.message('岑曜：鏡台在觀星台東側。按一片會連帶翻轉上下左右的鏡片，全部轉暗就對了。', 4);
    return true;
  }
  /** The wind bell on 三衡風橋. */
  function ringBell() {
    const id = 'bridge-patrol';
    if (state(id) === 'unknown') { void guarded(() => offer(id, '警鐘旁的告示：巡梁獵犬在橋上遊蕩，請過路的劍士協助驅離。')); return true; }
    if (state(id) !== 'active') return false;
    if (next(id) === 'ring-bell') { void guarded(() => finish(id, 'ring-bell', '你敲響三聲平安鐘，對岸的工人揮手回應。')); return true; }
    host.message(`告示：橋上還有 ${host.beastsLeft()} 隻巡梁獵犬。`, 3);
    return true;
  }

  /** What the player can do here, for the prompt; '' when nothing. */
  function nearby(near: (x: number, z: number, radius?: number) => boolean): SideAction | '' {
    if (state('rivet-crates') === 'active' && next('rivet-crates') === 'find-crates') {
      for (let i = 0; i < 3; i++) if (!(progress.crates & (1 << i)) && near(...SIDE_SPOTS.crates[i], 2.4)) return `crate-${i}` as SideAction;
    }
    if (lensMark.visible && near(...SIDE_SPOTS.lenses, 2.6)) return 'lenses';
    if (toolboxMark.visible && near(...SIDE_SPOTS.toolbox, 2.6)) return 'toolbox';
    return '';
  }
  function label(action: SideAction) {
    if (action === 'lenses') return '調整偏光鏡台';
    if (action === 'toolbox') return '轉動工具箱密碼鎖';
    if (action === 'worker') return '和吊籠工人交談';
    return '搬起鉚釘箱';
  }
  function act(action: SideAction) {
    if (action.startsWith('crate-')) {
      const i = Number(action.slice(6));
      progress.crates |= 1 << i;
      host.chime();
      const found = [0, 1, 2].filter(n => progress.crates & (1 << n)).length;
      if (found < 3) { host.message(`鉚釘箱 ${found}／3`); host.persist(); sync(); return; }
      void guarded(async () => {
        await log.advance(FLOOR, 'rivet-crates', 'find-crates');
        host.persist();
        host.message('三箱鉚釘都找到了。帶回鉚火工棚交給陸鉚。', 3.5);
      });
      return;
    }
    if (action === 'worker') { talkWorker(); return; }
    if (action === 'lenses') openLenses();
    if (action === 'toolbox') openToolbox();
  }
  function talkWorker() {
    const id = 'worker-toolbox';
    if (state(id) === 'unknown') {
      void guarded(() => offer(id, '吊籠工人：謝了！我的工具箱還鎖在檢修路旁。密碼是三個不一樣的數字，我一緊張全忘了。'));
      return;
    }
    if (state(id) === 'active' && next(id) === 'report-worker') {
      void guarded(() => finish(id, 'report-worker', '吊籠工人：就是這套扳手！拿去，這是我存下的結晶。'));
      return;
    }
    if (state(id) === 'active') host.message('吊籠工人：試一組數字，鎖會亮燈。A 是數字和位置都對，B 是數字對但位置錯。', 4.5);
    else host.message('吊籠工人：等吊籠修好，我請你喝熱湯。', 3);
  }

  function openPuzzle(name: string, text: string, make: () => Puzzle, solved: (game: Puzzle, result: PuzzleResult) => void) {
    host.pause(true);
    title.textContent = name;
    help.textContent = text;
    restart = () => {
      panel?.destroy();
      const game = make();
      panel = panelLib.mountPuzzlePanel(panelHost, game, {
        labels: { ok: '開鎖', hint: '提示', skip: '跳過（30 Col）' },
        onDone(result: PuzzleResult) {
          if (result.status === 'solved' || result.status === 'skipped') { closePuzzle(); solved(game, result); }
          else if (result.status === 'failed') help.textContent = '機關卡住了。按「重來」再試一次。';
        },
      });
    };
    restart();
    dialog.showModal();
    resetButton.focus({ preventScroll: true });
  }
  function closePuzzle() {
    if (!dialog.open) return;
    panel?.destroy(); panel = null; restart = null;
    dialog.close();
    host.pause(false);
  }
  resetButton.addEventListener('click', () => restart?.());
  document.getElementById('puzzle-close')!.addEventListener('click', closePuzzle);
  dialog.addEventListener('cancel', event => { event.preventDefault(); closePuzzle(); });

  function openLenses() {
    openPuzzle('偏光鏡台', '按一片鏡片，它和上下左右的鏡片會一起翻轉。把亮著的鏡片全部轉暗。',
      () => puzzleLib.createLightsOut({ size: 4, presses: 4 }),
      () => {
        void guarded(async () => {
          await log.advance(FLOOR, 'mirror-lenses', 'align-lenses');
          host.chime();
          host.message('鏡台的反光收住了。回觀星台告訴岑曜。', 3.5);
        });
      });
  }
  function openToolbox() {
    openPuzzle('工具箱密碼鎖', '輸入三個不重複的數字。A：數字和位置都對；B：數字對但位置錯。錯 4 次後可看提示，錯 8 次後可付 30 Col 跳過。',
      () => puzzleLib.createBullsCows({ length: 3, unique: true, maxTries: 0, hintAfter: 4, skipAfter: 8, skipCost: 30 }),
      (_, result) => {
        if (result.status === 'skipped') progress.coins = Math.max(0, progress.coins - 30);
        void guarded(async () => {
          await log.advance(FLOOR, 'worker-toolbox', 'open-toolbox');
          host.chime();
          host.persist();
          host.message(result.status === 'skipped' ? '你請路過的技師撬開了鎖（-30 Col）。把工具帶回給吊籠工人。' : '喀一聲，鎖開了。把工具帶回給吊籠工人。', 3.5);
        });
      });
  }

  /** Runs every fixed step: completes the patrol once both hounds are down. */
  function tick() {
    if (busy || state('bridge-patrol') !== 'active' || next('bridge-patrol') !== 'clear-hounds' || host.beastsLeft() > 0) return;
    void guarded(async () => {
      if ((await log.advance(FLOOR, 'bridge-patrol', 'clear-hounds')).ok) host.message('風橋安全了。回到警鐘那裡報平安。', 3.5);
    });
  }

  /** Rows for the traveller menu. */
  function rows(): [string, string, string][] {
    return QUESTS.map(q => {
      const s = state(q.id);
      const step = q.steps.find(item => item.id === next(q.id));
      if (s === 'done') return [`支線〈${q.title}〉`, '完成', 'done'];
      if (s === 'unknown') return [`支線〈${q.title}〉：找${q.giver}`, '未接', 'todo'];
      return [`支線〈${q.title}〉：${step?.text ?? '回報'}`, '進行中', 'side'];
    });
  }
  /** Map dots for the quest objects still wanted. */
  function dots(): Spot[] {
    const out: Spot[] = [];
    crateMarks.forEach((mark, i) => { if (mark.visible) out.push(SIDE_SPOTS.crates[i]); });
    if (lensMark.visible) out.push(SIDE_SPOTS.lenses);
    if (toolboxMark.visible) out.push(SIDE_SPOTS.toolbox);
    return out;
  }
  function summary() {
    return Object.fromEntries(QUESTS.map(q => [q.id, `${state(q.id)}:${next(q.id)}`]));
  }

  sync();
  return { nearby, label, act, talkSmith, talkAstronomer, talkWorker, ringBell, tick, rows, dots, sync, summary,
    get storage() { return log.status; } };
}
export type SideQuests = Awaited<ReturnType<typeof createSideQuests>>;
