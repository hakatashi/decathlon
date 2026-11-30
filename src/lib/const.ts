const UNITS_STANDALONE = ['', 'Mono', 'Du', 'Tri', 'Tetra', 'Pent', 'Hexa', 'Hepta', 'Octa', 'Ennea'];
const UNITS_COMPOUND = ['', 'Hen', 'Do', 'Tria', 'Tessara', 'Pente', 'Hexa', 'Hepta', 'Octo', 'Ennea'];
const TENS_STANDALONE = ['', 'Deca', 'Icosa', 'Triaconta', 'Tetraconta', 'Pentaconta', 'Hexaconta', 'Heptaconta', 'Octaconta', 'Enneaconta'];
const UNITS_PREFIX = UNITS_COMPOUND.map((unit, i) => (i === 5 ? 'Penta' : unit));

const elide = (s: string) => (s.endsWith('a') ? s.slice(0, -1) : s);

export const getAthlonName = (n: number | undefined): string | undefined => {
	if (n === undefined || n < 0 || n > 100) {
		return undefined;
	}
	if (n === 0) {
		return 'Medenathlon';
	}
	if (n === 100) {
		return 'Hectoathlon';
	}

	const t = Math.floor(n / 10);
	const u = n % 10;

	// 1-9: standalone units with elision before 'athlon'
	if (t === 0) {
		return `${elide(UNITS_STANDALONE[u])}athlon`;
	}
	// 10, 20, ..., 90: standalone tens with elision
	if (u === 0) {
		return `${elide(TENS_STANDALONE[t])}athlon`;
	}
	// 11-19: [compound_units][deca]athlon
	if (t === 1) {
		const compound = `${UNITS_COMPOUND[u]}deca`;
		return `${elide(compound)}athlon`;
	}
	// 21-99: [units_prefix][tens_standalone]athlon (e.g. 25 => Pentacosathlon)
	const unit = UNITS_PREFIX[u];
	let tens = TENS_STANDALONE[t].toLowerCase();
	// Drop the leading 'i' of 'icosa' after a unit prefix ending in 'a' (Penta + icosa => Pentacosa)
	if (unit.endsWith('a') && tens.startsWith('i')) {
		tens = tens.slice(1);
	}
	const combined = `${unit}${tens}`;
	return `${elide(combined)}athlon`;
};

export const codegolfLanguageAllowList: [string, string][] = [
	['multi-reader', 'multi-reader'],
	['codemania', 'CodeMania'],
	['3var', '3var'],
	['axo', 'Axo'],
	['befunge93', 'Befunge-93'],
	['befunge98', 'Befunge-98'],
	['seed', 'Seed'],
	['brainfuck-esotope', 'Brainfuck (esotope)'],
	['c-gcc', 'C (GCC)'],
	['glass', 'Glass'],
	['r', 'R'],
	['ruby', 'Ruby 2.7.1'],
	['ruby-trunk', 'Ruby trunk'],
	['golfscript', 'GolfScript'],
	['hexagony', 'Hexagony'],
	['stackcats', 'Stack Cats'],
	['standback', '(?i:standback)'],
	['starry', 'Starry'],
	['cy', 'Cy'],
	['labyrinth', 'Labyrinth'],
	['typhon', 'Typhon'],
	['alice', 'Alice'],
	['wake', 'wake'],
	['reversed-c', 'reversed-c'],
	['copos-rb', 'copos (Ruby)'],
	['golfish', 'golfish'],
	['pxem', 'Pxem'],
	['arithmetic', 'Arithmetic'],
	['vim', 'Vim'],
	['autovim', 'Autovim'],
	['v-vim', 'V (Vim)'],
	['pyramid-scheme', 'Pyramid Scheme'],
	['goruby', 'goruby'],
	['ruby1', 'Ruby 1.8'],
	['grass', 'Grass'],
	['modanshogi', 'ModanShogi'],
	['ppap', 'PPAP'],
	['make', 'Make'],
	['malbolge', 'Malbolge'],
	['piet', 'Piet'],
	['python1', 'Python 1'],
	['rail', 'Rail'],
	['simula', 'Simula'],
	['snowman', 'Snowman'],
	['streem', 'Streem'],
	['unlambda', 'Unlambda'],
	['verilog', 'Verilog (Icarus Verilog)'],
	['wierd', 'Wierd'],
	['wordcpu', 'Word!CPU'],
	['aheui', 'Aheui'],
	['beatnik', 'Beatnik'],
	['blc', 'Binary lambda calculus'],
	['spl', 'Shakespeare'],
	['emojicode', 'Emojicode'],
	['intercal', 'INTERCAL'],
	['lolcode', 'LOLCODE'],
	['minus', 'Minus'],
	['sqlite3', 'SQLite3'],
	['taxi', 'Taxi'],
	['adjust', 'ADJUST'],
	['braille', 'Braille'],
	['rust', 'Rust'],
	['cubically', 'Cubically'],
	['sceql', 'Sceql'],
	['apl', 'APL'],
	['wat', 'WebAssembly Text Format'],
	['lazyk', 'Lazy-K'],
	['doubleplusungood', 'Doubleplusungood'],
	['llvm-ir', 'LLVM 10 IR'],
	['hanoi_stack', 'Hanoi_Stack'],
	['brainfuck-moratorium', 'Brainfuck (moratorium)'],
	['csharp-dotnet', 'C# (.NET Core)'],
	['fsharp-dotnet', 'F# (.NET Core)'],
	['fortran', 'Fortran 2018'],
	['ring', 'Ring'],
	['snobol', 'SNOBOL4'],
	['cobol', 'COBOL'],
	['fetlang', 'Fetlang'],
	['alphabeta', 'AlphaBeta'],
	['tcl', 'Tcl'],
	['rapira', 'РАПИРА'],
	['vlang', 'V'],
	['cyclicbrainfuck', 'Cyclic Brainfuck'],
	['olang', 'O'],
	['wren', 'Wren'],
	['java', 'Java'],
	['arnoidc', 'ArnoidC'],
	['evil', 'Evil'],
	['js-rhino', 'JavaScript (Rhino)'],
	['floater', 'Floater'],
	['cjam', 'CJam'],
	['convex', 'Convex'],
	['kotlin', 'Kotlin'],
	['whenever', 'Whenever'],
	['xslt', 'XSLT'],
	['python2', 'Python 2'],
	['csharp', 'C# (Mono)'],
	['velato', 'Velato'],
	['pure-folders', 'Pure Folders'],
	['concise-folders', 'Concise Folders'],
	['function2d', 'Function'],
	['produire', 'プロデル'],
	['z80', 'Z80'],
	['bubble-sort', 'BubbleSortLanguage'],
	['classic-music-theory', 'ClassicMusicTheoryForProgrammer'],
	['haystack', 'Haystack'],
	['stuck', 'Stuck'],
	['unicat', 'Unicat'],
	['unreadable', 'Unreadable'],
	['zombie', 'ZOMBIE'],
	['ffb', 'Foobar and Foobaz and Barbaz, oh my!'],
	['aubergine', 'Aubergine'],
	['ubergenes', 'UberGenes'],
	['path', 'PATH'],
	['recurse', 'Recurse'],
	['fernando', 'FerNANDo'],
	['gs2', 'gs2'],
	['logicode', 'Logicode'],
	['minimal2d', 'Minimal-2D'],
	['i4004asm', 'Intel 4004 Assembly'],
	['suzy', 'Suzy'],
	['bash-pure', 'Bash (pure)'],
	['bash-busybox', 'Bash (busybox)'],
	['fish-shell-pure', 'Fish (pure)'],
	['ezhil', 'எழில்'],
	['snusp', 'SNUSP'],
	['zsh-pure', 'Zsh (pure)'],
	['jq', 'jq'],
	['node', 'Node.js'],
	['unicue', 'Unicue'],
	['beam', 'Beam'],
	['cubix', 'Cubix'],
	['japt', 'Japt'],
	['stop', 'STOP'],
	['htms', 'htms'],
	['maybelater', 'Maybe Later'],
	['nadesiko', 'なでしこ3'],
	['floating', 'Floating'],
	['qlb', '‫قلب‬'],
	['calc', 'LibreOffice Calc'],
	['nuts', 'Nuts'],
	['canvas', 'Canvas'],
	['wysiscript', 'WysiScript'],
	['tetris', 'Tetris'],
	['wenyan', '文言'],
	['reasonml', 'ReasonML'],
	['encapsulation', 'Encapsulation'],
	['functional', 'Functional()'],
	['seclusion', 'Seclusion'],
	['serenity', 'Serenity'],
	['transceternal', 'Transceternal'],
	['compile-time-typescript', 'Compile-time TypeScript'],
	['octave', 'Octave'],
	['matl', 'MATL'],
	['perl', 'Perl'],
	['slashes', '///'],
	['element', 'Element'],
	['php', 'PHP 7.0'],
	['irc', 'IRC'],
	['python3', 'Python 3'],
	['exchangeif', 'ExchangeIF'],
	['trumpscript', 'TrumpScript'],
	['2sable', '2sable'],
	['fish', '><>'],
	['arcyou', 'Arcyóu'],
	['bots', 'Bots'],
	['emoji', 'Emoji'],
	['zucchini', 'Zucchini'],
	['cardinal', 'Cardinal'],
	['hbcht', 'Half-Broken Car in Heavy Traffic'],
	['jelly', 'Jelly'],
	['jellyfish', 'Jellyfish'],
	['width', 'Width'],
	['asciidots', 'AsciiDots'],
	['picfunge', 'PicFunge'],
	['iwashi', 'Iwashi'],
	['hypertorus', 'HyperTorus'],
	['gaia', 'Gaia'],
	['triangularity', 'Triangularity'],
	['backhand', 'Backhand'],
	['mines', 'Mines'],
	['cmd', 'cmd.exe'],
	['lua', 'Lua'],
	['rprogn', 'Reverse Programmer Notation'],
	['ocaml', 'OCaml'],
	['coq', 'Coq'],
	['haskell', 'Haskell'],
	['husk', 'Husk'],
	['whitespace', 'Whitespace'],
	['erlang', 'Erlang'],
	['elixir', 'Elixir'],
	['05ab1e', '05AB1E'],
	['awk', 'awk (GNU awk)'],
	['perl6', 'Perl 6'],
	['ballerina', 'Ballerina'],
	['sed', 'sed'],
	['riscv', 'RISC-V (32bit, ELF)'],
	['m4', 'm4'],
	['racket', 'Racket'],
	['gnuplot', 'gnuplot'],
	['golang', 'Go'],
	['braintwist', 'braintwist'],
	['oh', 'oh'],
	['zen', 'Zen'],
	['crystal', 'Crystal'],
	['d-dmd', 'D (DMD)'],
	['d-gdc', 'D (GDC)'],
	['powershell', 'PowerShell'],
	['ruby0.49', 'Ruby 0.49'],
	['fugue', 'Fugue'],
	['x86asm-nasm', 'x86 Assembly (nasm)'],
	['swift', 'Swift'],
	['cpp-clang', 'C++ (Clang)'],
	['cpp-compile-time-clang', 'Compile-time C++ (Clang, C++11)'],
	['perl1', 'Perl 1.0'],
	['moo', 'moo'],
	['clisp-sbcl', 'Common LISP (SBCL)'],
	['abc', 'ABC'],
	['tex', 'TeX (plain)'],
	['egison', 'Egison'],
	['brainfuck-bfi', 'Brainfuck (BFI)'],
];

codegolfLanguageAllowList.sort(([, nameA], [, nameB]) => nameA.localeCompare(nameB));

/**
 * ゲームページへのパスを返す。slug があれば slug を、なければ rule の ID を使う。
 */
export const getGamePath = (athlonId: string, game: {slug?: string, rule: {id: string}}) => (
	`/athlons/${athlonId}/${game.slug ?? game.rule.id}`
);
