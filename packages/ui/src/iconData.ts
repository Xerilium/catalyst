/**
 * The icons the picker offers: Fluent icon names in categories, each with the words it answers to in the search.
 * A name pairs with its component in `genesis-icons.tsx`.
 */
export interface IconCategory { name: string; /** The icon on the category button. */ tab: string; icons: readonly (readonly [string, string])[] }

const list = (s: string): readonly (readonly [string, string])[] => s.trim().split('\n').map((l) => { const [name = '', words = ''] = l.split('|'); return [name.trim(), `${name.replace(/([a-z0-9])([A-Z])/g, '$1 $2')} ${words}`.toLowerCase().trim()] as const; });

export const ICON_CATEGORIES: readonly IconCategory[] = [
  { name: 'Work', tab: 'Briefcase', icons: list(`
Briefcase|job business
Building|office company
Organization|org team company
Calendar|date schedule plan
Clipboard|tasks checklist
Document|file page doc
Notebook|notes journal
Library|books archive
Receipt|invoice bill
Mail|email message
Chat|talk conversation
Megaphone|announce marketing news
Handshake|deal partner`) },
  { name: 'Code', tab: 'Code', icons: list(`
Code|develop program
Bug|defect issue
BranchFork|git branch fork
Database|data storage sql
Beaker|test lab experiment
Flow|workflow pipeline
Toolbox|tools kit
Wrench|tool fix
Bot|robot agent ai
Brain|ai think
Apps|grid apps
PuzzlePiece|plugin extension
Cube|package module 3d
Box|package container
Layer|stack layers`) },
  { name: 'Product', tab: 'Rocket', icons: list(`
Rocket|launch ship
Lightbulb|idea
Flag|milestone mark
Target|goal aim
Star|favorite
Trophy|win award
Sparkle|new magic
Gift|present
Premium|pro crown
Ribbon|badge award
Heart|love like
Flash|bolt fast power lightning
Fire|hot trending`) },
  { name: 'Cloud and security', tab: 'Cloud', icons: list(`
Cloud|azure hosting
Server|host machine
Shield|protect security
ShieldCheckmark|verified secure
LockClosed|private secret
Globe|web world internet
Key|credential access
Router|network
PlugConnected|connect integration
Certificate|cert
Bluetooth|wireless`) },
  { name: 'Data and money', tab: 'DataBarVertical', icons: list(`
DataBarVertical|chart analytics
DataTrending|growth trend
ChartMultiple|charts report
Money|cash finance cost
Table|spreadsheet rows
Wallet|payment budget
Calculator|math
Gauge|meter speed
Pulse|health monitor
Grid|layout
Scales|legal balance`) },
  { name: 'People', tab: 'People', icons: list(`
Person|user profile
People|team group users
Mic|voice podcast
Eye|view watch
Glasses|read look
Stethoscope|health doctor
HeartPulse|health
Translate|language i18n`) },
  { name: 'Devices and media', tab: 'Desktop', icons: list(`
Desktop|computer monitor
Laptop|computer
Phone|mobile
Tablet|ipad
Tv|screen video
Headphones|audio music
Print|printer
Camera|photo
Video|film movie
Image|picture photo
MusicNote1|music song
Games|controller play
PaintBrush|art design
Color|palette
Pen|write draw
Edit|write pencil`) },
  { name: 'Places and things', tab: 'Home', icons: list(`
Home|house
Map|route
Location|pin place
Airplane|travel flight
Beach|vacation
WeatherSunny|sun day
Cart|shop store
ShoppingBag|shop store
Book|read docs
BookOpen|read docs
Pill|medicine
Emoji|smile face`) },
  { name: 'Shapes', tab: 'Circle', icons: list(`
Folder|collection group
Circle|dot
Square|box
Diamond|gem
Hexagon|shape
Pin|pinned
Bookmark|save
Tag|label
Link|url chain`) },
];
export const ICON_NAMES: readonly string[] = ICON_CATEGORIES.flatMap((c) => c.icons.map(([n]) => n));
