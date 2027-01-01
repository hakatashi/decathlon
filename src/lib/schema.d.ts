import type {User as SlackUser} from '@slack/web-api/dist/types/response/UsersInfoResponse';
import type {Bytes, DocumentData, DocumentReference, FirestoreError, Timestamp} from 'firebase/firestore';

export interface User extends DocumentData {
	displayName: string,
	photoURL: string,
	slug: string,
	slackId: string,
	isAdmin: boolean,
	description: string,
	participationCount: number,
}

export type SlackUserInfo = SlackUser

export interface RankingEntry {
	userId: string,
	referenceRecordId?: string,
	athlonId: string,

	/** Set only for entries in `athlons/{athlonId}/weeklyRankings/{week}/rankings`. */
	week?: number,
	point: number,
	rank: number,
	games: {
		gameId: string,
		hasScore: boolean,
		isAuthor: boolean,
		point: number,
		rawScore: number,
		tiebreakScore: number,
		rank: number | null,
	}[],
}

export interface ReferenceRecordGameScore {
	rawScore: number,
	tiebreakScore: number,
	description: string,
}

export interface ReferenceRecord extends DocumentData {
	name: string,
	description: string,
	athlonId: string,
	scores: Record<string, ReferenceRecordGameScore>,
	createdAt: Timestamp,
	updatedAt: Timestamp,
}

export interface Athlon {
	name: string,
	startAt: Timestamp,
	endAt: Timestamp,
	description: string,
	id: string,
	rookieThresholdId: string | null,
	type?: 'advent-calendar',
	weeks?: AthlonWeek[],
}

export interface AthlonWeek {
	index: number,
	label: string,
	startAt: Timestamp,
	freezeAt: Timestamp,

	/** Set to true by the `freezeAdventWeeks` scheduled function once the scores of the week have been snapshotted into `frozenScores`. */
	frozen?: boolean,
}

export interface GameParticipation extends DocumentData {
	startedAt: Timestamp,
	finishedAt: Timestamp | null,
	status: 'playing' | 'finished',
}

export type AthlonRanking = DocumentData & RankingEntry;

export interface ScoreConfigurationScore {
	type: 'score',
	scoreWeight: number,
}

export interface ScoreConfigurationScoreAndRank {
	type: 'score-and-rank',
	scoreWeight: number,
	rankRatio: number,
	rankWeight: number,
}

/**
 * For games in which a lower raw score is better (e.g. estimathon). The point is the sum of the score point and the rank point:
 * score point = maxPoint * (1 - rankRatio) * scoreWeight / (log_{logarithmBase}(rawScore / minRawScore) + scoreWeight),
 * rank point = maxPoint * rankRatio * rankWeight / (rank + rankWeight - 1) (rank is 1-indexed).
 */
export interface ScoreConfigurationLogScoreAndRank {
	type: 'log-score-and-rank',
	scoreWeight: number,
	rankRatio: number,
	rankWeight: number,
	logarithmBase: number,

	/** The best (lowest) possible raw score, which gets the full score point */
	minRawScore: number,
}

export interface ScoreConfigurationMaxRatio {
	type: 'max-ratio',
}

export interface ScoreConfigurationTimestamp {
	type: 'timestamp',
	attenuationFactor: number,
}

export type ScoreConfiguration =
	ScoreConfigurationScore |
	ScoreConfigurationScoreAndRank |
	ScoreConfigurationLogScoreAndRank |
	ScoreConfigurationMaxRatio |
	ScoreConfigurationTimestamp;

export interface Game extends DocumentData {
	athlon: DocumentReference<Athlon>,
	rule: DocumentReference<GameRule>,
	scoreInputNote: string,
	maxPoint: number,
	maxRawScore: number,
	weight?: number,
	endAt: Timestamp | null,
	order: number,
	description: string,
	scoreConfiguration: ScoreConfiguration,
	configuration: Configuration,
	tiebreakOrder: 'asc' | 'desc',
	isScoreUserEditable: boolean,
	isUserResettable?: boolean,
	admins: string[],
	authors: string[],
	ruleCategories: DocumentReference<Rule>[],
	adminBonus: {
		type: 'topPlayer',
		count: number,
	},
	links: {
		label: string,
		url: string,
		isMain: boolean,
	}[],
	slug?: string,
	day?: number,
	week?: number,
	kind?: 'weekday' | 'weekend',
	publishAt?: Timestamp,

	/** 複数の競技で共通のアリーナを使う場合の種別。gameRule とは独立に、競技ごとに個別の gameRule を持てる */
	arena?: 'problem-solving',
	duration?: number | null,
}

/** `athlons/{athlonId}/announcements/{gameId}`: Slack announcement state written by the `announceAdventGames` scheduled function. */
export interface AdventAnnouncement extends DocumentData {

	/** Set once the start announcement has been posted to Slack. */
	announcedAt?: Timestamp,

	/** Same as `announcedAt`, but for the preview announcement of weekend games (posted at 0:00 JST of the day). */
	previewAnnouncedAt?: Timestamp,
}

export interface Score extends DocumentData {
	athlon: DocumentReference<Athlon>,
	rawScore: number,
	tiebreakScore: number,
	user: string,
}

export interface TypingJapaneseSubmission extends DocumentData {
	athlon: DocumentReference<Athlon>,
	userId: string,
	submissionText: string,
	score: number,
	editDistance?: number,
	diffTokens: {
		type: 'deletion' | 'addition' | 'common',
		token: string,
	}[],
}

export interface ReversingDiffSubmission extends DocumentData {
	athlon: DocumentReference<Athlon>,
	userId: string,
	status: 'pending' | 'executing' | 'failed' | 'success' | 'error' | 'invalid',
	language: string,
	code: string,
	stdout: string | null,
	stderr: string | null,
	errorMessage?: string,
	duration: number | null,
	score: number | null,
	createdAt: Timestamp,
	executedAt: Timestamp | null,
}

export type BitflipProconTestcaseStatus = 'failed' | 'success' | 'error';

// Stored at games/{gameId}/submissions/{submissionId}.
// Readable by all the participants during the game, so this must not contain the submitted binary.
export interface BitflipProconSubmission extends DocumentData {
	athlon: DocumentReference<Athlon>,
	userId: string,
	status: 'pending' | 'executing' | 'failed' | 'success' | 'error' | 'invalid',
	size: number,
	// Number of bitflips from the challenge binary. Calculated regardless of the status.
	bitflips: number | null,
	// Equals to bitflips if and only if the submission passed all the testcases.
	score: number | null,
	testcases: {
		name: string,
		isSample: boolean,
		// stdout and stderr are recorded only for the sample testcases
		stdout: string | null,
		stderr: string | null,
		duration: number | null,
		status: BitflipProconTestcaseStatus,
	}[],
	errorMessage?: string,
	createdAt: Timestamp,
	executedAt: Timestamp | null,
}

// Stored at games/{gameId}/submissionCodes/{submissionId}.
// Readable only by the author until the game ends.
export interface BitflipProconSubmissionCode extends DocumentData {
	userId: string,
	code: Bytes,
}

// Stored at games/{gameId}/secrets/bitflip-procon. Not readable from the clients.
export interface BitflipProconSecret extends DocumentData {
	testcases: {
		name: string,
		// Inline input. Firestore documents are limited to 1 MiB, so a large input is stored in Cloud Storage instead
		input?: string,
		// Path of the input in Cloud Storage (used when `input` is not set)
		inputPath?: string,
		output: string,
		isSample: boolean,
	}[],
}

export interface ControlContestTestcaseResult {
	name: string,
	isPublic: boolean,
	// null for the hidden testcases, whose individual scores are not disclosed
	score: number | null,
	failed: boolean,
	error: string | null,
	// Wall-clock time of the testcase in milliseconds
	duration: number | null,
	// stderr of the program, recorded only for the public testcases
	stderr: string | null,
}

// Stored at games/{gameId}/submissions/{submissionId}.
// Readable by the author, and by everyone once the codes are revealed (see getSubmissionRevealTime).
export interface ControlContestSubmission extends DocumentData {
	athlon: DocumentReference<Athlon>,
	userId: string,
	status: 'pending' | 'executing' | 'success' | 'error' | 'invalid',
	language: 'python',
	code: string,
	// Total score of the hidden testcases (of the public ones if there is no hidden testcase). Used for the ranking.
	score: number | null,
	// Total score of the public testcases
	publicScore: number | null,
	// Only the public testcases are listed
	testcases: ControlContestTestcaseResult[],
	hiddenSummary: {
		count: number,
		failedCount: number,
	} | null,
	errorMessage?: string,
	createdAt: Timestamp,
	executedAt: Timestamp | null,
}

// Stored at games/{gameId}/submissionTraces/{submissionId}. Written only by Cloud Functions.
// `trace` is a JSON string of ControlTraceFile with the results of the public testcases.
export interface ControlContestSubmissionTrace extends DocumentData {
	userId: string,
	trace: string,
}

// Stored at games/{gameId}/secrets/control-contest. Not readable from the clients.
export interface ControlContestSecret extends DocumentData {
	// Python source of the simulator module (see langs/control-contest/judge.py of diff-challenge for the interface)
	simulator: string,
	testcases: {
		name: string,
		isPublic: boolean,
		// JSON object passed to the simulator: {case: {...}, timeLimit?: {response, total}}
		input: string,
	}[],
}

// Kinds of the simulated systems which the visualizer can draw
export type ControlTraceKind = 'cart' | 'tank';

// One step of a simulation: `t` and the variables of the system before the step (NaN if missing).
// cart: x, v (true state), yx, yv (observation), u (command), applied (actual actuator force), d (additive disturbance), friction
// tank: h (true water level), y (observation), u (inflow of the pump), out (outflow from the drain)
export type ControlTraceRow = {t: number} & Record<string, number>;

export interface ControlTraceCase {
	kind: ControlTraceKind,
	id: string,
	label?: string,
	score: number,
	cost: number,
	costs: Record<string, number>,
	failed: boolean,
	error?: string | null,
	dt: number,
	n: number,
	target: number,
	u_max: number,
	// Range of the position drawn by the visualizer (the rail of the cart, the height of the tank)
	limit: number,
	// The state after the last step
	final: {t: number} & Record<string, number>,
	rows: ControlTraceRow[],
}

// The JSON file written by the local judge (judge.py --trace)
export interface ControlTraceFile {
	version: 1,
	source: 'public',
	name: string,
	cases: ControlTraceCase[],
}

export interface CodegolfSubmission extends DocumentData {
	athlon: DocumentReference<Athlon>,
	userId: string,
	status: 'pending' | 'executing' | 'failed' | 'success' | 'error' | 'invalid',
	language: string,
	code: string,
	size: number,
	testcases: {
		// Only for games that have a secret (`CodegolfSecret`).
		name?: string,
		// Only for games that have a secret. Games without it treat every testcase as a sample.
		isSample?: boolean,
		// stdin, stdout, stderr and trace are null for the hidden testcases (non-sample testcases of a game with a secret)
		stdin: string | null,
		stdout: string | null,
		stderr: string | null,
		trace: string | null,
		duration: number | null,
		status: 'failed' | 'success' | 'error',
	}[],
	errorMessage?: string,
	createdAt: Timestamp,
	executedAt: Timestamp | null,
}

// Stored at games/{gameId}/secrets/codegolf. Not readable from the clients.
// If it exists, its testcases (including the hidden ones) are used for judging instead of `CodegolfConfiguration.testcases`,
// which is then only the list of the samples shown in the rule.
export interface CodegolfSecret extends DocumentData {
	testcases: {
		name: string,
		input: string,
		output: string,
		isSample: boolean,
	}[],
}

export type QuantumComputingResult = 'failed' | 'success' | 'error';
export type QuantumComputingStatus = 'pending' | 'executing' | QuantumComputingResult;

export interface QuantumComputingSubmission extends DocumentData {
	athlon: DocumentReference<Athlon>,
	userId: string,
	status: QuantumComputingStatus,
	code: string,
	size: number,
	stdout: string | null,
	stderr: string | null,
	duration: number | null,
	errorMessage?: string,
	createdAt: Timestamp,
	executedAt: Timestamp | null,
	challengeId?: string,
}

export interface PromptEngineeringHaikuOutput {
	haiku: string[],
	ruby: string[],
}

export interface PromptEngineeringSubmission extends DocumentData {
	athlon: DocumentReference<Athlon>,
	userId: string,
	prompt: string,
	status: 'pending' | 'done',
	result: string | null,
	parsedOutput: PromptEngineeringHaikuOutput | null,
	errorMessage?: string,
	formatScore: number | null,
	rawVoteScore: number | null,
	voteScore: number | null,
	votes: {
		userId: string,
		order: number,
	}[],
	score: number | null,
	updatedAt: Timestamp,
}

export type SqlResult = 'failed' | 'success' | 'error';
export type SqlStatus = 'pending' | 'executing' | SqlResult;
export type SqlEngine = 'mysql' | 'postgresql' | 'sqlite';
export interface SqlTestcaseResult {
	testcase: string,
	status: 'WRONG_ANSWER' | 'CORRECT',
	detailed_error: string | null,
}

export interface SqlSubmission extends DocumentData {
	athlon: DocumentReference<Athlon>,
	userId: string,
	status: SqlStatus,
	engine: SqlEngine,
	results: SqlTestcaseResult[],
	code: string,
	size: number,
	stdout: string | null,
	stderr: string | null,
	duration: number | null,
	errorMessage?: string,
	createdAt: Timestamp,
	executedAt: Timestamp | null,
}

export interface DiffConfiguration {
	enabled: boolean,
	language: string,
	rule: string,
	files: {
		filename: string,
		label: string,
		isMain: boolean,
	}[],
}

export interface BitflipProconConfiguration {
	enabled: boolean,
	rule: string,
	files: {
		filename: string,
		label: string,
		isMain: boolean,
	}[],
}

export interface ControlContestConfiguration {
	enabled: boolean,
	// Problem statement in Markdown
	rule: string,
	// Initial content of the code editor
	defaultCode?: string,
	// Distributed files such as the simulator and the local judge
	files: {
		url: string,
		label: string,
		isMain: boolean,
	}[],
}

export type CodegolfJudgeType = 'ignore-whitespaces' | 'ignore-newline-type' | 'number-sequence-ignore-whitespaces';

export interface CodegolfConfiguration {
	enabled: boolean,
	judgeType: CodegolfJudgeType,
	testcases: {
		input: string,
		output: string,
	}[],
	description: string,
	languages: {
		id: string,
		label: string,
		// Size of the reference solution of the author. Required for the reference scoring, and shown in the arena if set.
		referenceSize?: number,
	}[],
	// 'relative' (default): the shortest code of all the players gets the full point of each language.
	// 'reference': each language is scored against the reference solution, and beating it multiplies the total (`lib/codegolf.ts`).
	scoring?: 'relative' | 'reference',
	// How the size of a code is counted. 'characters' (default; all the games before advent-2026): the JavaScript string length
	// (UTF-16 code units). 'bytes': the UTF-8 byte length, as in the contests of esolang-battle-2.
	sizeUnit?: 'characters' | 'bytes',
}

export interface QuantumComputingConfigurationV1 {
	version: 1,
	enabled: boolean,
	description: string,
	judgeCode: string,
	submissionTemplate: string,
}

export interface QuantumComputingChallengeV2 {
	id: string,
	score: number,
	description: string,
	judgeCode: string,
	submissionTemplate: string,
}

export interface QuantumComputingConfigurationV2 {
	version: 2,
	enabled: boolean,
	challenges: QuantumComputingChallengeV2[],
}

export type QuantumComputingConfiguration = QuantumComputingConfigurationV1 | QuantumComputingConfigurationV2;

export type PromptEngineeringPhase = 'submission' | 'vote' | 'finished';

export interface PromptEngineeringConfiguration {
	phase: PromptEngineeringPhase,
	type: string,
	briefRegulation: string,
	regulation: string,
	voteRegulation: string,
	parserScript: string,
	promptTemplate: string,
}

export interface TypingJapaneseConfiguration {
	version: 1 | 2,
	enabled?: boolean,
	duration?: number,
	textUrl?: string,
}

export interface ListeningMathQuestion {

	/** 問題の読み上げ音声の URL */
	audioUrl: string,

	/** 問題文 (読み上げの書き起こし)。回答終了後に表示する */
	text: string,

	/** 正解。回答終了後に表示する */
	answer: string,

	/** 解説 (Markdown。`$...$` で数式を書ける)。回答終了後に表示する */
	explanation: string,

	/** 出典 */
	source?: string,
}

export interface ListeningMathConfiguration {
	enabled?: boolean,

	/** 音声再生チェック用の音声の URL */
	checkAudioUrl?: string,

	/** 問題と問題の読み上げ間隔 (秒)。省略時は 3 秒 */
	intervalSeconds?: number,

	/** 最後の問題の読み上げ終了から回答終了の合図までの時間 (秒)。省略時は 10 秒 */
	finishDelaySeconds?: number,
	questions: ListeningMathQuestion[],
}

export type ProblemSolvingNormalizer = 'none' | 'trim' | 'nfkc' | 'nfkc-ignore-space' | 'hiragana' | 'katakana' | 'loose';

export type ProblemSolvingValidator =
	{type: 'none'} |

	/** ひらがなのみで構成されていること */
	{type: 'hiragana-only'} |

	/** ひらがなのみで構成された回文であること */
	{type: 'hiragana-palindrome'} |

	/** ひらがなのみで構成され、濁点・半濁点の有無や小書き文字の大小を区別せずに回文であること */
	{type: 'hiragana-loose-palindrome'} |

	/** 文字を並べ替えると `target` (正規化後) と一致すること */
	{type: 'sorted-chars-match', target: string};

export interface ProblemSolvingHint {
	id: string,

	/** ヒントの種類 (開く前から表示される。例: 「文字種ヒント」) */
	title: string,

	/** 開いたときに最終正解時間に加算される秒数 */
	penaltySeconds: number,

	/** ヒントの内容 (Markdown)。開くまで表示されない */
	content: string,
}

/** A file distributed with a problem (e.g. a CTF challenge binary) */
export interface ProblemSolvingAttachment {

	/** File name shown on the download button */
	name: string,

	/** Absolute URL of the file (e.g. a public Cloud Storage URL uploaded by decathlon-infra) */
	url: string,
}

/** A symbol which can be put in a cell of a board of a matrix reasoning problem (e.g. white, black and gray) */
export interface ProblemSolvingMatrixSymbol {

	/** A single character which represents the symbol in the boards and in the answer string (e.g. `0`) */
	value: string,

	/** Name of the symbol shown in the palette (and the alternative text of `image`) */
	label: string,

	/** CSS color with which the cell is filled */
	color?: string,

	/** URL of an image drawn in the cell (on `color`, if any) */
	image?: string,
}

/**
 * A matrix reasoning problem: 3x3 boards (grids of cells) are arranged in 3 rows and 3 columns, and the participant
 * fills all the cells of the hidden bottom-right board.
 * The answer is the `value` of the symbols of its cells in row-major order (e.g. `000000010` for a 3x3 board).
 */
export interface ProblemSolvingMatrix {

	/** Number of the rows of the cells of each board */
	boardRows: number,

	/** Number of the columns of the cells of each board */
	boardColumns: number,

	/**
	 * The 8 boards other than the bottom-right one, in row-major order. Each board is the values of its cells in row-major
	 * order (`boardRows` x `boardColumns` characters). null is a board hidden from the participants.
	 */
	boards: (string | null)[],
	symbols: ProblemSolvingMatrixSymbol[],
}

export interface ProblemSolvingProblem {
	id: string,
	title: string,

	/** 問題文 (Markdown。`$...$` で数式を書ける) */
	statement: string,
	image?: string,

	/** Files distributed with the problem. Shown as download links below the statement */
	attachments?: ProblemSolvingAttachment[],
	score: number,

	/** 正解。提出と同じ `normalizer` で正規化してから比較する */
	answers?: string[],

	/**
	 * SHA-256 digests (lowercase hex, of the UTF-8 encoding) of the normalized correct answers.
	 * Used instead of `answers` to keep the answers secret from participants who read the configuration (e.g. CTF flags).
	 * Only effective for answers that cannot be brute-forced. The answers are not shown even after the game ends; use `explanation` if needed.
	 */
	answerHashes?: string[],

	/** 提出と正解の正規化方法。省略時は 'nfkc-ignore-space' */
	normalizer?: ProblemSolvingNormalizer,

	/** 提出前の有効回答チェック。有効でない回答は提出できず、誤答にもならない。省略時はチェックしない */
	validator?: ProblemSolvingValidator,
	hints?: ProblemSolvingHint[],

	/** 簡単な解説 (Markdown。長くても数行。例: 正解の単語の自然な表記)。正解するか競技が終わるまで表示されない */
	explanation?: string,

	/** Matrix reasoning problem. The answer is entered by filling the matrix instead of the text field */
	matrix?: ProblemSolvingMatrix,
}

export interface ProblemSolvingConfiguration {
	enabled?: boolean,

	/**
	 * Allow only one submission per problem. Submissions are then stored at `submissions/{uid}_{problemId}`, which is create-only.
	 * Defaults to false
	 */
	singleAttempt?: boolean,

	/** 誤答 1 回あたりの最終正解時間への加算秒数 (0 ならペナルティなし)。省略時は 0 */
	wrongPenaltySeconds?: number,
	problems: ProblemSolvingProblem[],
}

export interface AtcoderVirtualProblem {

	/** Label of the problem (e.g. 'A') */
	label: string,

	/** Title of the problem */
	title: string,

	/** AtCoder contest ID (e.g. 'abc100'). Used for the URL of the problem page */
	contestId: string,

	/** AtCoder problem ID (e.g. 'abc100_a'). Matched against `problem_id` of the submissions from AtCoder Problems */
	problemId: string,

	/** Score of the problem */
	score: number,
}

/** `gameRules/atcoder`: virtual participation, started at any time, in a virtual contest of past AtCoder problems */
export interface AtcoderVirtualConfiguration {
	enabled?: boolean,

	/** Time limit for each participant (seconds) */
	durationSeconds: number,

	/** Seconds added to the last AC time per wrong answer (0 for no penalty). Defaults to 0 */
	wrongPenaltySeconds?: number,
	problems: AtcoderVirtualProblem[],
}

/** Stored at games/{gameId}/atcoderParticipations/{userId}. Created when the participant starts the virtual contest; cannot be changed afterwards. */
export interface AtcoderVirtualParticipation extends DocumentData {
	atcoderUserId: string,
	startedAt: Timestamp,
}

/** A word of `gameRules/tahoiya`. Only the reading is public; the answer is in `TahoiyaSecretWord`. */
export interface TahoiyaWord {
	id: string,

	/** Reading of the word in hiragana, shown to the participants (e.g. 'たほいや') */
	ruby: string,
}

/** `gameRules/tahoiya`: participants invent dictionary-style meanings of words and then guess the true ones */
export interface TahoiyaConfiguration {
	enabled?: boolean,

	/** End of the registration phase. The guessing phase starts at this time. Registration is open from before `publishAt` */
	registrationEndAt: Timestamp,

	/** Maximum number of decoy meanings shown with the true one. Defaults to 5 */
	maxDecoys?: number,
	words: TahoiyaWord[],
}

/** The answer of a tahoiya word, stored in `games/{gameId}/secrets/tahoiya` (not readable from clients) */
export interface TahoiyaSecretWord {

	/** Same as `TahoiyaWord.id` */
	id: string,

	/** Usual notation of the word (e.g. 'たほい屋') */
	word: string,

	/** The true meaning in the dictionary */
	meaning: string,

	/** Name of the dictionary (e.g. '日本国語大辞典') */
	source: string,
	sourceUrl?: string,
}

export interface TahoiyaSecret extends DocumentData {
	words: TahoiyaSecretWord[],
}

/** Stored at games/{gameId}/tahoiyaMeanings/{userId}_{wordId}. A meaning invented by a participant; readable only by its author. */
export interface TahoiyaMeaning extends DocumentData {
	userId: string,
	wordId: string,
	meaning: string,
	updatedAt: Timestamp,
}

/** A choice of a tahoiya question. `userId` is null for the true meaning */
export interface TahoiyaChoice {
	text: string,
	userId: string | null,
}

/** Stored at games/{gameId}/tahoiyaGuesses/{userId}. Written only by Cloud Functions (not readable from clients). */
export interface TahoiyaGuess extends DocumentData {
	userId: string,
	questions: {
		wordId: string,
		choices: TahoiyaChoice[],
	}[],

	/** Index of the chosen choice for each question, or null before answering */
	answers: number[] | null,
	correctCount: number | null,
	createdAt: Timestamp,
	answeredAt: Timestamp | null,
}

/**
 * Stored at games/{gameId}/tahoiyaState/state. Written only by Cloud Functions.
 * `exposures` counts how many times each meaning (keyed by the id of `TahoiyaMeaning`) has been shown as a decoy,
 * `correctCounts` and `pickedCounts` count correct answers and picks of the user's meanings by others (keyed by user ID).
 */
export interface TahoiyaState extends DocumentData {
	exposures: Record<string, number>,
	correctCounts: Record<string, number>,
	pickedCounts: Record<string, number>,
}

/** Response of the `getTahoiyaGuess` and `submitTahoiyaGuess` callable functions */
export type TahoiyaGuessView = {
	status: 'answering',
	questions: {
		wordId: string,
		ruby: string,
		choices: string[],
	}[],
} | {
	status: 'answered',
	correctCount: number,
	pickedCount: number,
	results: {
		wordId: string,
		ruby: string,
		word: string,
		meaning: string,
		source: string,
		sourceUrl: string | null,
		answer: number,
		choices: TahoiyaChoice[],
	}[],
};

/**
 * Response of the `getTahoiyaOverview` callable function: all the registered meanings and who picked which choice.
 * Available to participants who have answered, to game admins and to everyone after the game has ended.
 */
export interface TahoiyaOverview {

	/** Number of participants who have answered */
	answeredCount: number,
	words: {
		wordId: string,
		ruby: string,
		word: string,
		meaning: string,
		source: string,
		sourceUrl: string | null,

		/** Users who picked the true meaning */
		trueVoterIds: string[],

		/** Meanings registered by participants, most picked first */
		meanings: {
			userId: string,
			meaning: string,

			/** Number of times the meaning has been shown as a choice */
			exposureCount: number,
			voterIds: string[],
		}[],
	}[],
}

/** Stored at games/{gameId}/submissions/{submissionId} (`gameRules/problem-solving`). Judged by the client. */
export interface ProblemSolvingSubmission extends DocumentData {
	athlon: DocumentReference<Athlon>,
	userId: string,
	problemId: string,
	answer: string,
	status: 'correct' | 'wrong',
	createdAt: Timestamp,
}

export interface EstimathonProblem {
	id: string,
	title: string,

	/** Markdown */
	statement: string,

	/** The true value. Participants are trusted, so it is stored in the configuration and the answers are judged on the client. */
	answer: number,

	/** Citation of the source of the answer (plain text). Shown during the game. */
	source?: string,

	/** URL of the source. The citation links to it if set. */
	sourceUrl?: string,

	/** Markdown. Shown after the participant's run is over. */
	explanation?: string,

	/** URL of a figure for the explanation. Shown with `explanation`. */
	explanationImage?: string,
}

/** Configuration of `gameRules/estimathon` */
export interface EstimathonConfiguration {
	enabled?: boolean,
	problems: EstimathonProblem[],

	/** The maximum number of submissions in total over all the problems */
	maxSubmissions: number,

	/** The constant term of the score (10 by default) */
	baseScore?: number,
}

/** An interval [min, max] submitted for a problem of estimathon. Both ends are positive integers. */
export interface EstimathonInterval {
	min: number,
	max: number,
	submittedAt: Timestamp,
}

/**
 * Stored at games/{gameId}/estimathonAnswers/{userId} (`gameRules/estimathon`): the latest interval of each problem.
 * Only the latest submission of each problem counts.
 */
export interface EstimathonAnswers extends DocumentData {
	athlon: DocumentReference<Athlon>,
	userId: string,

	/** Keyed by the problem ID */
	answers: Record<string, EstimathonInterval>,
	submissionCount: number,

	/** The problem of the latest submission. Firestore rules validate only the interval of this problem. */
	lastProblemId: string,
	updatedAt: Timestamp,
}

/**
 * Stored at games/{gameId}/estimathonSubmissions/{userId}_{submissionNumber} (`gameRules/estimathon`): every submitted interval,
 * including resubmissions. Created in the same batch as the update of `estimathonAnswers`, whose `submissionCount` becomes
 * `submissionNumber`. In advent-2026, only one participant played before this collection was introduced; their submissions were
 * restored from the Firestore PITR, except for two whose intervals are unknown, so the numbers have gaps. The earlier submissions
 * of system-test-2 are not recorded.
 */
export interface EstimathonSubmission extends DocumentData {
	athlon: DocumentReference<Athlon>,
	userId: string,
	problemId: string,
	min: number,
	max: number,

	/** 1-based serial number of the submission of the user over all the problems */
	submissionNumber: number,
	submittedAt: Timestamp,
}

/** Stored at games/{gameId}/hintOpenings/{userId}_{problemId}_{hintId}. */
export interface ProblemSolvingHintOpening extends DocumentData {
	userId: string,
	problemId: string,
	hintId: string,
	openedAt: Timestamp,
}

export interface CnnReversingHint {

	/** 競技開始からこのヒントを表示するまでの時間 (ミリ秒) */
	showAfter: number,

	/** Markdown */
	text: string,
}

export interface CnnReversingConfiguration {

	/** Legacy publication flag, used only when the game has no `publishAt` */
	enabled?: boolean,

	/** Time limit of a run in milliseconds, counted from the participant's start */
	duration: number,
	modelUrl: string,
	hints?: CnnReversingHint[],
	explanation?: string,
}

export interface CnnReversingSubmission extends DocumentData {
	athlon: DocumentReference<Athlon>,
	userId: string,

	/** CNN の出力 (ロジット) から、白紙を入力したときの出力を引いた値 */
	score: number,
	image: string,
	evaluationCount: number,
	achievedAt: number,
	createdAt: Timestamp,
}

export interface SqlConfiguration {
	enabled: boolean,
	description: string,
	tableSchemas: {
		name: string,
		columns: {
			name: string,
			type: string,
		}[],
	}[],
	sampleInput: {
		name: string,
		rows: Record<string, string>[],
	}[],
	sampleOutput: {
		columnNames: string[],
		rows: Record<string, string>[],
	},
}

export interface EsolangConfigurationLanguageBase {
	type: 'base',
}

export interface EsolangConfigurationLanguageLanguage {
	type: 'language',
	id: string,
}

export type EsolangConfigurationLanguage =
	EsolangConfigurationLanguageBase |
	EsolangConfigurationLanguageLanguage;

export interface EsolangConfiguration {
	enabled: boolean,
	description: string,
	judgeType: CodegolfJudgeType,
	languages: EsolangConfigurationLanguage[],
	testcases: {
		input: string,
		output: string,
	}[],
}

export interface EsolangSubmission extends DocumentData {
	athlon: DocumentReference<Athlon>,
	userId: string,
	status: 'pending' | 'executing' | 'failed' | 'success' | 'error' | 'invalid',
	languageIndex: number,
	languageId: string,
	code: Bytes,
	testcases: {
		stdin: string,
		stdout: string | null,
		stderr: string | null,
		duration: number | null,
		status: 'failed' | 'success' | 'error',
	}[],
	errorMessage?: string,
	createdAt: Timestamp,
	executedAt: Timestamp | null,
}

export interface EsolangRanking extends DocumentData {
	athlon: DocumentReference<Athlon>,
	userId: string,
	score: number,
	acquiredCells: number[],
	updatedAt: Timestamp,
}

export interface EsolangTestSubmission extends DocumentData {
	userId: string,
	languageId: string,
	code: Bytes,
	stdin: string,
	status: 'pending' | 'executing' | 'success' | 'error',
	stdout: string | null,
	stderr: string | null,
	duration: number | null,
	errorMessage?: string,
	createdAt: Timestamp,
}

/**
 * A message posted by a bot in the tsgbot-games relay. `text` is in Slack mrkdwn; `<@me>` is replaced with the participant.
 */
export interface TsgbotGamesRelayMessage {
	text: string,
	images?: {url: string, alt?: string}[],
}

/** Messages posted together at `at` seconds after the stage starts */
export interface TsgbotGamesRelayTimedMessages {
	at: number,
	messages: TsgbotGamesRelayMessage[],
}

/**
 * Answer judges ported from the original bots:
 * - `exact`: exact match (AteQuiz default)
 * - `trim`: exact match after trim (emoji-quiz)
 * - `namori`: removes non-letters, lowercase, hiragana (character-quiz, kirafan)
 * - `hayaoshi`: hayaoshi normalize and Levenshtein distance <= length / 3 (bungo author quiz)
 * - `hayaoshi-exact`: exact match after hayaoshi normalize (nmpz)
 * - `pocky`: NFKC, removes spaces and some symbols, lowercase, hiragana (pocky)
 * - `coordinate`: inside the square of the satellite image (map-guessr)
 */
export type TsgbotGamesRelayJudge = 'exact' | 'trim' | 'namori' | 'hayaoshi' | 'hayaoshi-exact' | 'pocky' | 'coordinate';

interface TsgbotGamesRelayStageBase {
	id: string,

	/** The original bot (e.g. `character-quiz`) */
	bot: string,

	/** The name of the game shown in the progress (e.g. なもり当てクイズ) */
	title: string,

	/** The rule shown during the stage, in Markdown */
	rules: string,

	/** The message posted by the participant to start the bot (e.g. 座標当て南極) */
	triggerText: string,
	botName: string,

	/** `:emoji:` name or an image URL */
	botIcon: string,
}

/** Quiz bots based on AteQuiz: a problem, hints posted at fixed times and a timeout */
export interface TsgbotGamesRelayAteQuizStage extends TsgbotGamesRelayStageBase {
	type: 'ate-quiz',
	problem: TsgbotGamesRelayMessage[],
	hints: TsgbotGamesRelayTimedMessages[],

	/** Seconds until the original bot gives up */
	timeout: number,
	judge: TsgbotGamesRelayJudge,
	correctAnswers: string[],

	/** Posted on a correct answer. `[[!user]]` is replaced with `<@me>` and `[[!elapsed]]` with the answer time (e.g. 1分2.3秒) */
	solved: TsgbotGamesRelayMessage[],

	/** Messages posted instead of `solved` when the trimmed answer is the key (wadokaichin and emoji-quiz tell which answer was given) */
	solvedByAnswer?: Record<string, TsgbotGamesRelayMessage[]>,
	unsolved: TsgbotGamesRelayMessage[],

	/** Reaction added to a wrong answer (null for none) */
	incorrectReaction: string | null,
	incorrect?: TsgbotGamesRelayMessage[],

	/** For the `coordinate` judge */
	coordinate?: {lat: number, lng: number, zoom: number},
}

export interface TsgbotGamesRelayHangmanStage extends TsgbotGamesRelayStageBase {
	type: 'hangman',
	word: string,

	/** Definition text in mrkdwn posted after the game */
	definition: string,
	lives: number,

	/** Seconds until the time over (4 minutes in the original) */
	timeout: number,
}

export interface TsgbotGamesRelayHitAndBlowStage extends TsgbotGamesRelayStageBase {
	type: 'hit-and-blow',

	/** Distinct digits (e.g. `0382`) */
	answer: string,

	/** Seconds until the time over (digits × 3 minutes in the original) */
	timeout: number,
}

export interface TsgbotGamesRelayHayaoshiStage extends TsgbotGamesRelayStageBase {
	type: 'hayaoshi',
	question: string,

	/** The answer with parenthesized parts removed */
	answer: string,

	/** The reveal level (1-13) of each character (code point) of the question */
	revealLevels: number[],
}

export interface TsgbotGamesRelayRicochetRobotsStage extends TsgbotGamesRelayStageBase {
	type: 'ricochet-robots',
	board: {
		h: number,
		w: number,

		/** d = 0: wall between (y - 1, x) and (y, x); d = 1: wall between (y, x - 1) and (y, x) */
		walls: {x: number, y: number, d: number}[],

		/** Robots of 赤, 緑, 青, 黄 */
		robots: {x: number, y: number}[],
		goal: {x: number, y: number, colour: number},
	},

	/** The optimal solution; c is the colour and d is the direction (0: 下, 1: 右, 2: 上, 3: 左) */
	solution: {c: number, d: number}[],
}

/** A move of the AI (後手) in the coordinates of the AI's point of view (the board inverted) */
export type TsgbotGamesRelayShogiReply =
	{type: 'suicide'} |
	{type: 'mated'} |
	{
		type: 'move',
		from: {x: number, y: number},
		to: {x: number, y: number},

		/** null when the piece cannot promote by the move, true when promoted (also when forced) */
		promotion: boolean | null,

		/** Whether the move mates the participant */
		mate: boolean,
	} |
	{type: 'drop', to: {x: number, y: number}, kind: string, mate: boolean};

export interface TsgbotGamesRelayShogiStage extends TsgbotGamesRelayStageBase {
	type: 'shogi',

	/** Serialized board (hex of the 12 bytes used by the original bot) */
	board: string,

	/** Number of plies of the shortest forced win */
	plies: number,

	/**
	 * URL of the JSON of the AI's replies: a map from the hex of the board after the participant's move
	 * (inverted, i.e. from the AI's point of view) to `TsgbotGamesRelayShogiReply`
	 */
	repliesUrl: string,
}

export interface TsgbotGamesRelayAhokusaStage extends TsgbotGamesRelayStageBase {
	type: 'ahokusa',

	/**
	 * Rows of the complete board, each the concatenation of the emoji of its cells (e.g. `:ahokusa-top-left::ahokusa-top-center:...`).
	 * Firestore cannot store nested arrays, so a row is a string.
	 */
	completeBoard: string[],

	/** Rows of the start board in the same form; the missing piece is `:void:` */
	startBoard: string[],
}

export type TsgbotGamesRelayStage =
	TsgbotGamesRelayAteQuizStage |
	TsgbotGamesRelayHangmanStage |
	TsgbotGamesRelayHitAndBlowStage |
	TsgbotGamesRelayHayaoshiStage |
	TsgbotGamesRelayRicochetRobotsStage |
	TsgbotGamesRelayShogiStage |
	TsgbotGamesRelayAhokusaStage;

export interface TsgbotGamesRelayConfiguration {
	enabled?: boolean,
	stages: TsgbotGamesRelayStage[],

	/** Images of emoji: a map from the name (without colons) to an image URL or a character */
	emojis?: Record<string, string>,

	/** Seconds between stages (default 3) */
	interludeSeconds?: number,
}

export type TsgbotGamesRelayStageStatus = 'cleared' | 'failed' | 'skipped';

export interface TsgbotGamesRelayStageResult {
	status: TsgbotGamesRelayStageStatus,
	startedAt: Timestamp,
	endedAt: Timestamp,
	penaltySeconds: number,
}

/** `games/{gameId}/tsgbotGamesRelayProgress/{uid}` */
export interface TsgbotGamesRelayProgress extends DocumentData {
	athlon: DocumentReference<Athlon>,
	userId: string,

	/** Index of the current stage; equal to the number of stages when all stages are over */
	currentStage: number,

	/** null during the interlude before the current stage */
	currentStageStartedAt: Timestamp | null,

	/** Results keyed by the stage index */
	results: Record<string, TsgbotGamesRelayStageResult>,

	/** Messages of the participant in the current (or last ended) stage; `at` is milliseconds from the stage start */
	log: {text: string, at: number}[],
	updatedAt: Timestamp,
}

/**
 * Response of the `getTsgbotGamesRelayStats` callable function: the result of every participant in every stage.
 * Available to participants whose run is over, to game admins and to everyone after the game has ended.
 */
export interface TsgbotGamesRelayStats {
	participants: {
		userId: string,

		/** Results keyed by the stage index; stages not ended are missing */
		results: Record<string, {status: TsgbotGamesRelayStageStatus, rawSeconds: number}>,
	}[],
}

type Configuration =
	DiffConfiguration |
	BitflipProconConfiguration |
	ControlContestConfiguration |
	CodegolfConfiguration |
	QuantumComputingConfigurationV1 |
	PromptEngineeringConfiguration |
	TypingJapaneseConfiguration |
	ListeningMathConfiguration |
	ProblemSolvingConfiguration |
	EstimathonConfiguration |
	AtcoderVirtualConfiguration |
	TahoiyaConfiguration |
	CnnReversingConfiguration |
	TsgbotGamesRelayConfiguration |
	SqlConfiguration |
	EsolangConfiguration;

export interface ExecutionResultItem {
	stdout: string,
	stderr: string,
	durationMs: number,
	exitCode: number,
}

export interface Execution extends DocumentData {
	gameId: string,
	submissionId: string,
	results: ExecutionResultItem[],
	error: string | null,
	completedAt: Timestamp,
}

export interface ReversingDiffRanking extends DocumentData {
	athlon: DocumentReference<Athlon>,
	userId: string,
	score: number,
	createdAt: Timestamp,
}

export interface BitflipProconRanking extends DocumentData {
	athlon: DocumentReference<Athlon>,
	userId: string,
	score: number,
	createdAt: Timestamp,
}

export interface ControlContestRanking extends DocumentData {
	athlon: DocumentReference<Athlon>,
	userId: string,
	score: number,
	createdAt: Timestamp,
}

export interface CodegolfRanking extends DocumentData {
	athlon: DocumentReference<Athlon>,
	userId: string,
	score: number,
	languages: {
		size: number,
		score: number,
		rank: number,
		hasScore: boolean,
	}[],
	// Only for the reference scoring: the total bytes by which the reference solutions are beaten and the resulting multiplier
	beatenBytes?: number,
	multiplier?: number,
	// The tiebreak score written to `scores/{userId}` (ascending). Missing in the rankings of old games.
	tiebreakScore?: number,
	updatedAt: Timestamp,
}

export interface PromptEngineeringResult extends DocumentData {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	openaiResponse: any,
	output: string,
	parsedOutput: {
		haiku: string[],
		ruby: string[],
	},
	point: number,
	points: {
		haiku: number,
		ruby: number,
		jiamari: number,
		extraneous: number,
	},
	seed: number,
}

export interface PromptEngineeringVote extends DocumentData {
	userId: string,
	choices: string[],
}

export interface ItQuizShowcaseQuizAnswer extends DocumentData {
	userId: string,
	text: string,
	status: 'correct' | 'wrong' | 'pending',
	isShown: boolean,
	isAnonymous: boolean,
}

export interface ItQuizShowcaseQuiz extends DocumentData {
	id: string,
	index: number,
	question: string,
	correctAnswers: string[],
	imageUrl: string | null,
	description: string | null,
	answers: Record<string, ItQuizShowcaseQuizAnswer>,
}

export interface ItQuizShowcase extends DocumentData {
	currentQuizIndex: number,
	usersCount: number,
	quizzes: Record<string, ItQuizShowcaseQuiz>,
}

export interface Writeup extends DocumentData {
	content: string,
	title: string,
	createdAt: Timestamp,
	updatedAt: Timestamp,
}

export interface GameRule extends DocumentData {
	name: string,
	icon: string,
	description: string,
	shortName: string,
	users: {
		id: string,
		point: number,
	}[],
}

/** `system/worker`: whether the execution worker (esolang-battle-2) accepts submissions. Managed by decathlon-infra. */
export interface WorkerStatus extends DocumentData {
	isAvailable: boolean,

	/** Shown to users while the worker is stopped. null for the default message. */
	message: string | null,
}

export interface Rule extends DocumentData {
	name: string,
	description: string,
	updatedAt: Timestamp,
}

export interface EsolangBoxLanguage {
	name: string;
	id: string;
	link: string;
	weight: number;
	examples: {
		filename: string;
		code: Buffer;
		stdin: string;
		stdout: string;
		isPrintable: boolean;
	}[];
}

interface UseFireStoreReturn<T> {
	data: T;
	loading: boolean;
	error: FirestoreError | null;
}
