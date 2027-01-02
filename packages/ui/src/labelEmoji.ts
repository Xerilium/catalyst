/** The emoji of the shortcodes that GitHub labels use most. A code not here stays as typed. */
const CODES: Record<string, string> = {
  bug: '🐛', sparkles: '✨', memo: '📝', rocket: '🚀', fire: '🔥', lock: '🔒', warning: '⚠️', art: '🎨', zap: '⚡', books: '📚', wrench: '🔧', hammer: '🔨',
  white_check_mark: '✅', construction: '🚧', recycle: '♻️', bulb: '💡', package: '📦', tada: '🎉', boom: '💥', ambulance: '🚑', lipstick: '💄', bookmark: '🔖',
  mag: '🔍', eyes: '👀', green_heart: '💚', pencil2: '✏️', robot: '🤖', gear: '⚙️', question: '❓', rotating_light: '🚨', test_tube: '🧪', hourglass: '⏳',
  racehorse: '🐎', arrow_up: '⬆️', arrow_down: '⬇️', globe_with_meridians: '🌐', wastebasket: '🗑️', truck: '🚚', building_construction: '🏗️',
};

/** Turns `:bug: Bug` into `🐛 Bug`, as GitHub draws it. @req FR:reactor/board-page/row.labels */
export const withEmoji = (name: string): string => name.replace(/:([a-z0-9_+-]+):/gi, (m, c: string) => CODES[c.toLowerCase()] ?? m);
