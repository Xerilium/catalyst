/**
 * The icons the picker offers: each emoji with the words it answers to in the search.
 */
export const ICONS: readonly (readonly [string, string])[] = [
  ['🧊', 'cube ice'], ['🌐', 'web globe'], ['🧪', 'test lab'], ['🔧', 'tool wrench'], ['🛠️', 'tools build fix'], ['⚙️', 'gear settings'], ['🔩', 'bolt'], ['🧰', 'toolbox'],
  ['📦', 'package box'], ['🚀', 'rocket launch'], ['⚡', 'bolt power fast'], ['🔥', 'fire hot'], ['💎', 'gem feature'], ['🌟', 'star'], ['⭐', 'star favorite'], ['✨', 'sparkles new'],
  ['🎯', 'target goal'], ['🧭', 'compass direction'], ['🗺️', 'map'], ['📍', 'pin place'], ['🏷️', 'tag label'], ['📌', 'pushpin'], ['📎', 'paperclip'], ['🔖', 'bookmark'],
  ['📋', 'clipboard list'], ['📝', 'memo notes docs'], ['📚', 'books docs'], ['📖', 'book read'], ['📐', 'ruler spec'], ['📊', 'chart data'], ['📈', 'growth chart'], ['🗂️', 'folders files'],
  ['💡', 'idea light'], ['🔬', 'microscope research'], ['🔭', 'telescope'], ['🧬', 'dna'], ['🧠', 'brain ai'], ['🤖', 'robot ai bot'], ['👾', 'alien game'], ['🎮', 'game'],
  ['🎵', 'music song'], ['💿', 'album disc'], ['🎨', 'art design style'], ['🎬', 'film video'], ['📷', 'camera photo'], ['🖥️', 'desktop computer'], ['💻', 'laptop code'], ['📱', 'phone mobile'],
  ['⌨️', 'keyboard'], ['🖨️', 'printer'], ['🔌', 'plug'], ['🔋', 'battery'], ['💾', 'save disk'], ['☁️', 'cloud'], ['🌩️', 'storm'], ['🌈', 'rainbow'],
  ['🌱', 'seedling grow'], ['🌳', 'tree'], ['🍀', 'clover luck'], ['🌊', 'wave water'], ['❄️', 'snow cold'], ['☀️', 'sun'], ['🌙', 'moon night'], ['🪐', 'planet space'],
  ['🛰️', 'satellite'], ['🛡️', 'shield security'], ['🔒', 'lock secure'], ['🔑', 'key'], ['🧱', 'brick wall'], ['🏗️', 'construction build'], ['🏠', 'home house'], ['🏢', 'office building'],
  ['🏭', 'factory'], ['🚦', 'traffic light'], ['🚧', 'wip construction'], ['⛔', 'stop blocker'], ['⏸️', 'pause'], ['⏳', 'hourglass wait'], ['⏱️', 'timer'], ['🔔', 'bell alert'],
  ['🐛', 'bug'], ['🐞', 'ladybug bug'], ['🦋', 'butterfly'], ['🐝', 'bee'], ['🐙', 'octopus'], ['🦊', 'fox'], ['🐳', 'whale docker'], ['🐧', 'penguin linux'],
  ['🍎', 'apple'], ['🍊', 'orange'], ['🍋', 'lemon'], ['🍇', 'grape'], ['🥑', 'avocado'], ['☕', 'coffee'], ['🍕', 'pizza'], ['🍪', 'cookie'],
  ['❤️', 'heart love'], ['💜', 'purple heart'], ['💙', 'blue heart'], ['💚', 'green heart'], ['🟣', 'purple circle'], ['🔵', 'blue circle'], ['🟢', 'green circle'], ['🟠', 'orange circle'],
  ['🔷', 'blue diamond'], ['🔶', 'orange diamond'], ['⬛', 'black square'], ['⬜', 'white square'], ['♻️', 'recycle refactor'], ['🧹', 'broom chore clean'], ['🪄', 'wand magic'], ['🎁', 'gift release'],
];

/** Icons whose name or emoji contains the text. */
export const findIcons = (q: string): readonly (readonly [string, string])[] => {
  const s = q.trim().toLowerCase();
  return s ? ICONS.filter(([e, w]) => e.includes(s) || w.includes(s)) : ICONS;
};

/** The first emoji in the text, or null. */
export const firstEmoji = (text: string): string | null => {
  const seg = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text.trim())].map((x) => x.segment) : [...text.trim()];
  return seg.find((g) => /\p{Extended_Pictographic}/u.test(g)) ?? null;
};
