// AI-assisted original floor implementation for @Angus20030.
// Side commissions for Floor 084, on top of the main route. Progress and the
// one-time rewards go through the shared quest log (S15, docs/shared/quest-log);
// the two mechanisms use the shared puzzle rules and panel (S18, docs/shared/puzzles).
// The floor decides when a step is done; the log only refuses skipped steps and
// pays each reward once, even across reloads and tabs.
import type * as THREE from 'three/webgpu';
import type { Materials } from './environment.js';
import { createRig, marker, pointRig } from './kitbash-zones.js';
import type { Rig } from './kitbash-zones.js';
import { surfaceAt } from './topology.js';
import { SPOTS } from './floor.config.js';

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
interface Puzzle { result(): PuzzleResult; skip(): { ok: boolean; cost?: number }; quality?(): string }
interface Panel { destroy(): void }
interface Shared {
  defineQuests(list: QuestDef[]): unknown;
  createQuestLog(options: { quests: unknown }): QuestLog;
  createLightsOut(options: object): Puzzle;
  createBullsCows(options: object): Puzzle;
  createTimingBar(options: object): Puzzle;
  mountPuzzlePanel(parent: HTMLElement, game: Puzzle, options: object): Panel;
}

// Where the commissions happen. Every spot sits on the walkable deck.
export const SIDE_SPOTS = {
  crates: [[26, 8], [61, -6], [70, 3]] as Spot[],
  lenses: [122, 4] as Spot,
  toolbox: [146, -12] as Spot,
  /** 鐵衡, captain of the bridge watch, west end of 三衡風橋 */
  tieheng: [72, -4] as Spot,
  /** 磐石, sentry at the top of the counterweight shaft */
  panshi: [152, -12] as Spot,
};

// The three weapons of 配重井的武器補給, in forging order.
const SUPPLY = [
  { name: '鉚錘', to: '吊籠工人' },
  { name: '短槍', to: '磐石' },
  { name: '護身短劍', to: '岑曜' },
] as const;
const QUALITY = ['', '普通', '精良', '完美'];
const QUALITY_CODE: Record<string, number> = { normal: 1, good: 2, perfect: 3 };
const SPEAR_BONUS = [0, 0, 20, 40];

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
  { floor: FLOOR, id: 'spear-order', title: '鐵衡的星鋼長槍', giver: '風橋守衛 鐵衡',
    steps: [
      { id: 'order-lumao', text: '到鉚火工棚向陸鉚下訂單' },
      { id: 'forge-spear', text: '在鍛台親手鍛出星鋼長槍' },
      { id: 'deliver-spear', text: '把長槍送到風橋西端交給鐵衡' },
    ],
    reward: { id: 'f084-spear-order', col: 120, heals: 1 } },
  { floor: FLOOR, id: 'shaft-supply', title: '配重井的武器補給', giver: '風橋守衛 鐵衡',
    steps: [
      { id: 'forge-set', text: '在鍛台鍛出鉚錘、短槍、護身短劍' },
      { id: 'deliver-set', text: '把三把武器分別送給吊籠工人、磐石、岑曜' },
      { id: 'report-tieheng', text: '回風橋向鐵衡回報' },
    ],
    reward: { id: 'f084-shaft-supply', col: 160, heals: 2 } },
];

export interface SideHost {
  scene: THREE.Scene;
  materials: Materials;
  progress: { story: number; coins: number; crates: number; spear: number; supply: number };
  message(text: string, seconds?: number): void;
  chime(): void;
  persist(): void;
  addHeals(count: number): void;
  beastsLeft(): number;
  /** The puzzle window pauses the game while it is open. */
  pause(open: boolean): void;
}

export type SideAction = 'crate-0' | 'crate-1' | 'crate-2' | 'lenses' | 'toolbox' | 'worker' | 'forge' | 'tieheng' | 'panshi';

export async function createSideQuests(host: SideHost) {
  const [questLib, puzzleLib, panelLib] = await Promise.all([
    import(shared.quests), import(shared.puzzles), import(shared.panel),
  ]) as [Pick<Shared, 'defineQuests' | 'createQuestLog'>, Pick<Shared, 'createLightsOut' | 'createBullsCows' | 'createTimingBar'>, Pick<Shared, 'mountPuzzlePanel'>];
  const log = questLib.createQuestLog({ quests: questLib.defineQuests(QUESTS) });
  const { progress } = host;
  const state = (id: string) => log.state(FLOOR, id);
  const next = (id: string) => log.next(FLOOR, id)?.id ?? '';
  let busy = false;

  // glowing markers on the quest objects, shown only while they are wanted
  const crateMarks = SIDE_SPOTS.crates.map(([x, z]) => marker(host.scene, host.materials, x, z, true));
  const lensMark = marker(host.scene, host.materials, ...SIDE_SPOTS.lenses);
  const toolboxMark = marker(host.scene, host.materials, ...SIDE_SPOTS.toolbox, true);
  const forgeMark = marker(host.scene, host.materials, ...SPOTS.smith, true);
  const tiehengMark = marker(host.scene, host.materials, ...SIDE_SPOTS.tieheng);
  const panshiMark = marker(host.scene, host.materials, ...SIDE_SPOTS.panshi);

  // two new townsfolk for the weapon orders, facing the path
  function stand(kind: 'hero' | 'worker', [x, z]: Spot, heading: number): Rig {
    const rig = createRig(host.scene, host.materials, kind);
    rig.root.position.set(x, surfaceAt(x, z) ?? 0, z);
    pointRig(rig, heading);
    return rig;
  }
  const npcs = [
    { rig: stand('hero', SIDE_SPOTS.tieheng, Math.PI / 2), name: '鐵衡' },
    { rig: stand('worker', SIDE_SPOTS.panshi, Math.PI / 2), name: '磐石' },
  ];
  // supply bits 0-2: weapon forged; bits 3-5: weapon delivered
  const forged = (i: number) => Boolean(progress.supply & (1 << i));
  const delivered = (i: number) => Boolean(progress.supply & (1 << (i + 3)));
  const forgedCount = () => [0, 1, 2].filter(forged).length;
  const deliveredCount = () => [0, 1, 2].filter(delivered).length;
  const forging = () => (state('spear-order') === 'active' && next('spear-order') === 'forge-spear') ||
    (state('shaft-supply') === 'active' && next('shaft-supply') === 'forge-set');
  const delivering = (i: number) => state('shaft-supply') === 'active' && next('shaft-supply') === 'deliver-set' && !delivered(i);
  function tiehengHasNews() {
    const spear = state('spear-order'), supply = state('shaft-supply');
    if (spear === 'unknown') return true;
    if (spear === 'active') return next('spear-order') === 'deliver-spear';
    if (supply === 'unknown') return progress.story >= 3;
    return supply === 'active' && next('shaft-supply') === 'report-tieheng';
  }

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
    forgeMark.visible = forging();
    tiehengMark.visible = tiehengHasNews();
    panshiMark.visible = delivering(1);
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
  async function finish(id: string, stepId: string, line: string, bonus = 0) {
    const quest = QUESTS.find(q => q.id === id)!;
    if (!(await log.advance(FLOOR, id, stepId)).ok) return;
    const reward = await log.claim(FLOOR, id);
    if (!reward) {
      host.message(log.warning || '任務紀錄沒有寫入，這次不發獎勵。', 4);
      return;
    }
    // a bonus rides on the claim, so it is paid exactly when the reward is
    progress.coins += reward.col + bonus;
    if (reward.heals) host.addHeals(reward.heals);
    host.persist();
    host.chime();
    host.message(`${line}\n支線〈${quest.title}〉完成 · +${reward.col + bonus} Col${bonus ? `（含品質加給 ${bonus}）` : ''}${reward.heals ? ` · 回復結晶 +${reward.heals}` : ''}`, 5);
  }

  /** Extra line for 陸鉚; returns false when there is nothing to add. */
  function talkSmith(firstMeeting: boolean) {
    if (firstMeeting) return false;
    if (state('spear-order') === 'active' && next('spear-order') === 'order-lumao') {
      void guarded(async () => {
        if (!(await log.advance(FLOOR, 'spear-order', 'order-lumao')).ok) return;
        host.chime();
        host.message('陸鉚：鐵衡要的長槍？星鋼我有，但槍要你自己打——在鍛台上看準指針，停在亮區裡。', 5);
      });
      return true;
    }
    if (forging()) { host.message('陸鉚：鍛台就在工棚右邊那座發光的爐子。指針停在亮區越中間，成品越好。', 4); return true; }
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
    if (delivering(2)) { deliver(2, '岑曜：護身短劍？……謝謝。夜裡在觀星台守鏡，有它安心多了。'); return true; }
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
    if (forgeMark.visible && near(...SPOTS.smith, 2.8)) return 'forge';
    if (near(...SIDE_SPOTS.tieheng, 2.6)) return 'tieheng';
    if (near(...SIDE_SPOTS.panshi, 2.4)) return 'panshi';
    if (lensMark.visible && near(...SIDE_SPOTS.lenses, 2.6)) return 'lenses';
    if (toolboxMark.visible && near(...SIDE_SPOTS.toolbox, 2.6)) return 'toolbox';
    return '';
  }
  function label(action: SideAction) {
    if (action === 'lenses') return '調整偏光鏡台';
    if (action === 'toolbox') return '轉動工具箱密碼鎖';
    if (action === 'worker') return '和吊籠工人交談';
    if (action === 'forge') return state('spear-order') === 'active' && next('spear-order') === 'forge-spear'
      ? '鍛造星鋼長槍' : `鍛造${SUPPLY[Math.min(2, forgedCount())].name}（${forgedCount()}／3）`;
    if (action === 'tieheng') return '和風橋守衛鐵衡交談';
    if (action === 'panshi') return '和井口哨兵磐石交談';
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
    if (action === 'forge') { openForge(); return; }
    if (action === 'tieheng') { talkTieheng(); return; }
    if (action === 'panshi') { talkPanshi(); return; }
    if (action === 'lenses') openLenses();
    if (action === 'toolbox') openToolbox();
  }
  function deliver(i: number, line: string) {
    progress.supply |= 1 << (i + 3);
    host.persist();
    host.chime();
    const done = deliveredCount();
    if (done < 3) { host.message(`${line}\n武器補給 ${done}／3`, 4.5); sync(); return; }
    void guarded(async () => {
      await log.advance(FLOOR, 'shaft-supply', 'deliver-set');
      host.message(`${line}\n三把武器都送到了。回風橋向鐵衡回報。`, 5);
    });
  }
  function talkTieheng() {
    const spear = 'spear-order', supply = 'shaft-supply';
    if (state(spear) === 'unknown') {
      void guarded(() => offer(spear, '鐵衡：我的槍在昨晚的強風裡斷成兩截。陸鉚的手藝最好，能幫我跑一趟鉚火工棚嗎？'));
      return;
    }
    if (state(spear) === 'active') {
      if (next(spear) === 'deliver-spear') {
        const q = progress.spear;
        void guarded(() => finish(spear, 'deliver-spear', `鐵衡：${q ? `${QUALITY[q]}的` : '好'}槍！這重心……你真的是第一次打槍？`, SPEAR_BONUS[q] ?? 0));
      } else host.message(next(spear) === 'order-lumao' ? '鐵衡：鉚火工棚在王城東邊，找陸鉚就對了。' : '鐵衡：槍打好了嗎？我在這裡等。', 3.5);
      return;
    }
    if (state(supply) === 'unknown') {
      if (progress.story < 3) { host.message('鐵衡：聽說配重井裡困了一個吊籠工人。等他出來，我還有一件事想拜託你。', 4); return; }
      void guarded(() => offer(supply, '鐵衡：井下的人只拿著扳手面對失控的機械。請再打三把武器——鉚錘給吊籠工人、短槍給井口的磐石、短劍給觀星台的岑曜。'));
      return;
    }
    if (state(supply) === 'active') {
      if (next(supply) === 'report-tieheng') void guarded(() => finish(supply, 'report-tieheng', '鐵衡：從風橋到配重井，每個人手上都有武器了。謝謝你，劍士。'));
      else if (next(supply) === 'forge-set') host.message(`鐵衡：三把武器打好了 ${forgedCount()} 把。`, 3);
      else host.message(`鐵衡：還有 ${3 - deliveredCount()} 把沒送到。${[0, 1, 2].filter(i => !delivered(i)).map(i => `${SUPPLY[i].name}→${SUPPLY[i].to}`).join('、')}。`, 4);
      return;
    }
    host.message('鐵衡：風向又變了。過橋時記得走中間。', 3);
  }
  function talkPanshi() {
    if (delivering(1)) { deliver(1, '磐石：短槍！有了它，井口就交給我了。'); return; }
    if (state('shaft-supply') === 'done') { host.message('磐石：井口一切平安。這把短槍很順手。', 3); return; }
    host.message(progress.story >= 3 ? '磐石：井下的監工還在暴走，我只能守在這裡。' : '磐石：吊籠卡在下面，工人還困著……我一個人下不去。', 3.5);
  }
  function openForge() {
    const spear = state('spear-order') === 'active' && next('spear-order') === 'forge-spear';
    const item = spear ? '星鋼長槍' : SUPPLY[forgedCount()].name;
    openPuzzle(`鍛造：${item}`, '指針會在火色刻度上來回。按「敲擊」讓它停在亮區；越靠中間品質越好。三次機會，失手就按「重來」。',
      () => puzzleLib.createTimingBar({ speed: 0.75, zone: 0.12, attempts: 3 }),
      game => {
        const quality = QUALITY_CODE[game.quality?.() ?? ''] ?? 1;
        host.chime();
        if (spear) {
          progress.spear = quality;
          void guarded(async () => {
            await log.advance(FLOOR, 'spear-order', 'forge-spear');
            host.persist();
            host.message(`鍛成了${QUALITY[quality]}的星鋼長槍。送去風橋西端給鐵衡。`, 3.5);
          });
          return;
        }
        progress.supply |= 1 << forgedCount();
        host.persist();
        if (forgedCount() < 3) { host.message(`鍛成了${QUALITY[quality]}的${item}（${forgedCount()}／3）。再敲下一把。`, 3); sync(); return; }
        void guarded(async () => {
          await log.advance(FLOOR, 'shaft-supply', 'forge-set');
          host.message(`三把武器都鍛好了。${SUPPLY.map(w => `${w.name}→${w.to}`).join('、')}。`, 5);
        });
      }, { stop: '敲擊' }, '三錘都偏了，鐵胚冷掉。按「重來」重新燒紅再敲。');
  }
  function talkWorker() {
    if (delivering(0)) { deliver(0, '吊籠工人：鉚錘！敲螺栓、敲機械，都用得上。'); return; }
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

  function openPuzzle(name: string, text: string, make: () => Puzzle, solved: (game: Puzzle, result: PuzzleResult) => void, labels: object = {}, failText = '機關卡住了。按「重來」再試一次。') {
    host.pause(true);
    title.textContent = name;
    help.textContent = text;
    restart = () => {
      panel?.destroy();
      const game = make();
      panel = panelLib.mountPuzzlePanel(panelHost, game, {
        labels: { ok: '開鎖', hint: '提示', skip: '跳過（30 Col）', ...labels },
        onDone(result: PuzzleResult) {
          if (result.status === 'solved' || result.status === 'skipped') { closePuzzle(); solved(game, result); }
          else if (result.status === 'failed') help.textContent = failText;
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
      const count = step?.id === 'forge-set' ? `${forgedCount()}／3` : step?.id === 'deliver-set' ? `${deliveredCount()}／3` : '進行中';
      return [`支線〈${q.title}〉：${step?.text ?? '回報'}`, count, 'side'];
    });
  }
  /** Map dots for the quest objects still wanted. */
  function dots(): Spot[] {
    const out: Spot[] = [];
    crateMarks.forEach((mark, i) => { if (mark.visible) out.push(SIDE_SPOTS.crates[i]); });
    if (lensMark.visible) out.push(SIDE_SPOTS.lenses);
    if (toolboxMark.visible) out.push(SIDE_SPOTS.toolbox);
    if (forgeMark.visible) out.push(SPOTS.smith);
    if (tiehengMark.visible) out.push(SIDE_SPOTS.tieheng);
    if (delivering(0)) out.push(SPOTS.worker);
    if (panshiMark.visible) out.push(SIDE_SPOTS.panshi);
    if (delivering(2)) out.push(SPOTS.mirror);
    return out;
  }
  function summary() {
    return Object.fromEntries(QUESTS.map(q => [q.id, `${state(q.id)}:${next(q.id)}`]));
  }

  sync();
  return { npcs, nearby, label, act, talkSmith, talkAstronomer, talkWorker, ringBell, tick, rows, dots, sync, summary,
    get storage() { return log.status; } };
}
export type SideQuests = Awaited<ReturnType<typeof createSideQuests>>;
