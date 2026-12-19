export const petSizes = ['小号', '标准', '大号']

export const paces = ['仅手动', '安静', '标准', '活泼']
export const ranges = ['原地', '附近', '全页']
export const defaults = { petSize: 1, pace: 2, range: 2, talk: true, inertia: true }
export type PetPreferences = typeof defaults

// Only read known fields. Older half-body outfits and dock positions are obsolete.
export function petPreferences(saved: Partial<PetPreferences>): PetPreferences {
  const prefs = { ...defaults }
  for (const key of ['petSize', 'pace', 'range'] as const) {
    const value = saved[key]
    const labels = { petSize: petSizes, pace: paces, range: ranges }[key]
    if (typeof value === 'number' && Number.isInteger(value) && labels[value]) prefs[key] = value
  }
  if (typeof saved.talk === 'boolean') prefs.talk = saved.talk
  if (typeof saved.inertia === 'boolean') prefs.inertia = saved.inertia
  return prefs
}

// Each transparent atlas has six 512px cells. Anchor the coat/feet, not the
// edge of the hair: an extended hand must not move the rest of the character.
export const cels = {
  sit: ['rest', 0, 273], smile: ['rest', 1, 265], yawn: ['rest', 2, 255],
  rub: ['rest', 3, 274], hair: ['rest', 4, 265],
  waveOut: ['gestures', 0, 272], waveIn: ['gestures', 1, 271], pat: ['gestures', 2, 271],
  leftFoot: ['gestures', 3, 272], rightFoot: ['gestures', 4, 271], sleepy: ['gestures', 5, 273],
  stand: ['poses', 0, 295], stride: ['poses', 1, 270], lift: ['poses', 2, 234],
  wave: ['poses', 3, 292], hug: ['poses', 4, 268], sleep: ['poses', 5, 247],
  book: ['play', 0, 273], tea: ['play', 1, 265], cat: ['play', 2, 256],
  turn: ['play', 3, 273], sip: ['play', 4, 264], stroke: ['play', 5, 256],
  step: ['steps', 0, 269], pass: ['steps', 1, 256], heel: ['steps', 2, 250],
  bend: ['steps', 3, 281], jump: ['steps', 4, 258], shy: ['steps', 5, 241],
  note: ['lab', 0, 273], magnify: ['lab', 1, 273], goggles: ['lab', 2, 273],
  stretch: ['lab', 3, 273], celebrate: ['lab', 4, 273], caution: ['lab', 5, 273],
} as const

export type Cel = keyof typeof cels
export type Beat = readonly [Cel, number]
export const stepMs = 140
export const steps: Beat[] = [['step', stepMs], ['pass', stepMs], ['heel', stepMs], ['pass', stepMs]]
const doze: Beat[] = [['yawn', 1050], ['sleepy', 750]]
const wake: Beat[] = [['sleepy', 480], ['rub', 880], ['smile', 270], ['sit', 480]]
const lab: Beat[] = [['note', 1700], ['turn', 430], ['note', 1100]]

// A single interruptible timeline drives both spontaneous and requested actions.
// Sleep is held on the last cel until explicitly woken; a nap wakes on its own.
export const clips = {
  blink: [['smile', 145]],
  wave: [['wave', 180], ['waveOut', 190], ['waveIn', 190], ['waveOut', 190], ['waveIn', 190], ['wave', 360], ['smile', 320]],
  pat: [['smile', 220], ['hair', 230], ['pat', 750], ['hair', 300], ['smile', 590]],
  shy: [['smile', 220], ['shy', 840], ['hug', 940], ['smile', 360]],
  hug: [['smile', 210], ['hug', 1860], ['smile', 300]],
  kick: [['leftFoot', 370], ['sit', 180], ['rightFoot', 370], ['sit', 180], ['leftFoot', 370], ['sit', 180], ['rightFoot', 370]],
  jump: [['bend', 210], ['jump', 420], ['bend', 180], ['stand', 270], ['smile', 420]],
  walk: [['stand', 240], ['stand', 260], ['smile', 250]],
  note: lab, magnify: [['magnify', 1400], ['turn', 500], ['magnify', 1000]],
  goggles: [['goggles', 1800], ['smile', 420]], stretch: [['stretch', 1250], ['sit', 400], ['stretch', 850]],
  celebrate: [['celebrate', 1200], ['jump', 400], ['celebrate', 950]],
  caution: [['caution', 1500], ['hug', 600], ['caution', 850]],
  land: [['lift', 160], ['bend', 190], ['stand', 240], ['smile', 470]],
  book: [['book', 1650], ['turn', 520], ['book', 1820], ['turn', 510], ['book', 1380]],
  tea: [['tea', 800], ['sip', 1220], ['tea', 780], ['sip', 870], ['tea', 680]],
  cat: [['cat', 750], ['stroke', 780], ['cat', 550], ['stroke', 1100], ['cat', 780]],
  nap: [...doze, ['sleep', 7500], ...wake],
  sleep: [...doze, ['sleep', 0]], wake,
} as const satisfies Record<string, readonly Beat[]>

export type Action = keyof typeof clips
export const choices = {
  wave: ['挥手', 'wave'], jump: ['跳一跳', 'jump'], walk: ['散步', 'stride'],
  hug: ['抱鲸鱼', 'hug'], book: ['看书', 'book'], tea: ['喝茶', 'tea'],
  kick: ['晃腿', 'leftFoot'], pat: ['摸头', 'pat'], shy: ['害羞', 'shy'],
  note: ['记笔记', 'note'], magnify: ['观察鲸鱼', 'magnify'], goggles: ['戴护目镜', 'goggles'],
  stretch: ['伸懒腰', 'stretch'], celebrate: ['庆祝一下', 'celebrate'], caution: ['看提醒', 'caution'],
  cat: ['摸猫', 'stroke'], nap: ['打盹', 'sleepy'], sleep: ['睡觉', 'sleep'],
} as const satisfies Partial<Record<Action, [string, Cel]>>

export const reactions = ['wave', 'pat', 'jump', 'shy', 'hug'] as const
// Short little routines, rather than unrelated poses on each timer tick.
const routines = [
  ['book', 'tea'], ['kick', 'hug'], ['pat', 'shy'], ['cat', 'hug'],
  ['wave', 'jump'], ['note', 'magnify'], ['goggles', 'stretch'], ['tea', 'book'],
  ['hug', 'nap'], ['nap'], ['shy', 'wave'],
] as const satisfies readonly (readonly Action[])[]
export function nextRoutine(previous?: Action): readonly Action[] {
  const options = routines.filter(([first]) => first !== previous)
  return options[Math.floor(Math.random() * options.length)]!
}

export const lines: Partial<Record<Action, string>> = {
  wave: '嗨，在这儿呢！', pat: '头发都翘起来啦。', shy: '被你发现啦。',
  hug: '小鲸鱼，抱紧！', jump: '嘿，接住我！', walk: '去那边瞧瞧。',
  kick: '左脚，右脚。', note: '我记下来了。', magnify: '鲸鱼也值得研究。', goggles: '安全第一，准备好啦。',
  stretch: '活动一下再继续。', celebrate: '完成得很漂亮！', caution: '我看到页面提醒了。', book: '再翻一页。', tea: '喝口茶，歇一歇。', cat: '嘘，猫猫睡着了。',
  nap: '我眯一小会儿。', wake: '嗯？我醒啦。', sleep: '晚安，待会儿见。',
}
