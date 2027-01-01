import assert, {AssertionError} from 'node:assert';
import type {DocumentReference, DocumentSnapshot} from 'firebase-admin/firestore';
import {Queue} from 'bullmq';
import {onDocumentCreated} from 'firebase-functions/firestore';
import {info as logInfo, warn as logWarn} from 'firebase-functions/logger';
import {defineString} from 'firebase-functions/params';
import {Redis} from 'ioredis';
import type {BitflipProconSecret, BitflipProconSubmission, BitflipProconSubmissionCode, CodegolfConfiguration, CodegolfSecret, ControlContestSecret, ControlContestSubmission, CodegolfSubmission, EsolangConfiguration, EsolangRanking, EsolangSubmission, EsolangTestSubmission, Game, GameParticipation, QuantumComputingConfiguration, QuantumComputingSubmission, ReversingDiffSubmission, SqlSubmission, WorkerStatus} from '~/lib/schema.js';
import {db, storage} from './firebase.js';
import {isSubmissionWithinParticipation} from './lib/advent.js';
import {getControlContestTimeLimit, sortControlContestTestcases} from './lib/controlContest.js';

const REDIS_URL = defineString('REDIS_URL');

interface DecathlonJobData {
	gameId: string;
	submissionId: string;
	imageId: string;
	code: string;
	// A testcase has either an inline stdin or a Cloud Storage object (stdinPath in storageBucket) which the worker downloads.
	// Large inputs must not be inlined: the whole job is stored in Redis, whose memory is small.
	testcases: ({stdin: string} | {stdinPath: string})[];
	storageBucket?: string;
	codeEncoding?: 'utf-8' | 'base64';
	timeoutMs?: number;
}

// Converts Firestore binary data (admin SDK returns Buffer/Uint8Array/Blob) to Buffer
const toBuffer = (code: unknown): Buffer => {
	if (Buffer.isBuffer(code)) {
		return code;
	}
	if (code instanceof Uint8Array) {
		return Buffer.from(code);
	}
	if (code && typeof (code as {toUint8Array?: unknown}).toUint8Array === 'function') {
		return Buffer.from((code as {toUint8Array: () => Uint8Array}).toUint8Array());
	}
	if (typeof code === 'string') {
		return Buffer.from(code, 'utf-8');
	}
	return Buffer.alloc(0);
};

let globalQueue: Queue | null = null;
const getQueue = () => {
	if (!globalQueue) {
		globalQueue = new Queue('decathlon', {
			connection: new Redis(REDIS_URL.value(), {maxRetriesPerRequest: null}),
			// The results are written to Firestore by the worker, so finished jobs need not be kept in Redis,
			// whose memory is limited (the jobs include the submitted codes).
			defaultJobOptions: {
				removeOnComplete: true,
				removeOnFail: {count: 10},
			},
			streams: {events: {maxLen: 1000}},
		});
	}
	return globalQueue;
};

// Adds the job to the queue, unless the worker is stopped: the job would stay in the queue and the submission in `executing`.
// firestore.rules rejects such submissions, so this is only for those created at the moment of the stop.
const enqueueJob = async (jobData: DecathlonJobData, submissionRef: ReturnType<typeof db.doc>) => {
	const statusRef = db.doc('system/worker') as DocumentReference<WorkerStatus>;
	const status = (await statusRef.get()).data();
	if (status?.isAvailable === false) {
		logWarn(`The worker is stopped. Submission ${submissionRef.path} is not judged.`);
		await submissionRef.update({status: 'error', errorMessage: 'The judge server is stopped'});
		return;
	}
	await getQueue().add('process', jobData);
};

const getQuantumComputingJudgeCode = (config: QuantumComputingConfiguration, challengeId: string | null) => {
	if (config.version === 1) {
		return config.judgeCode;
	}
	if (config.version === 2) {
		assert(typeof challengeId === 'string', 'challengeId is required for version 2');
		const challenge = config.challenges.find((c) => c.id === challengeId);
		assert(challenge, 'challenge is not found');
		return challenge.judgeCode;
	}
	throw new AssertionError({message: 'Invalid version'});
};

const isAdjacentToAcquired = (cellIndex: number, acquiredCells: Set<number>): boolean => {
	const cellRow = Math.floor(cellIndex / 8);
	const cellCol = cellIndex % 8;
	for (let dr = -1; dr <= 1; dr++) {
		for (let dc = -1; dc <= 1; dc++) {
			if (dr === 0 && dc === 0) {
				continue;
			}
			const nr = cellRow + dr;
			const nc = cellCol + dc;
			if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && acquiredCells.has(nr * 8 + nc)) {
				return true;
			}
		}
	}
	return false;
};

const buildEsolangJobData = async ({
	changedGameId,
	changedSubmissionId,
	snapshot,
	config,
	submissionRef,
}: {
	changedGameId: string;
	changedSubmissionId: string;
	snapshot: DocumentSnapshot;
	config: EsolangConfiguration;
	submissionRef: ReturnType<typeof db.doc>;
}): Promise<DecathlonJobData | null> => {
	const submission = snapshot.data() as EsolangSubmission;
	const cellConfig = config.languages[submission.languageIndex];
	if (cellConfig?.type !== 'language') {
		await submissionRef.update({status: 'invalid', errorMessage: 'Invalid cell: not a language cell'});
		return null;
	}
	if (cellConfig.id !== submission.languageId) {
		await submissionRef.update({status: 'invalid', errorMessage: 'Language ID mismatch'});
		return null;
	}
	const rankingRef = db.doc(`games/${changedGameId}/ranking/${submission.userId}`) as DocumentReference<EsolangRanking>;
	const rankingDoc = await rankingRef.get();
	const rankingData = rankingDoc.data();
	const acquiredCells = new Set<number>();
	for (let i = 0; i < config.languages.length; i++) {
		if (config.languages[i]?.type === 'base') {
			acquiredCells.add(i);
		}
	}
	for (const cell of rankingData?.acquiredCells ?? []) {
		acquiredCells.add(cell);
	}
	if (!isAdjacentToAcquired(submission.languageIndex, acquiredCells)) {
		await submissionRef.update({status: 'invalid', errorMessage: 'Cell is not adjacent to any acquired cell'});
		return null;
	}
	return {
		gameId: changedGameId,
		submissionId: changedSubmissionId,
		imageId: `esolang/${submission.languageId}`,
		code: toBuffer(submission.code).toString('base64'),
		codeEncoding: 'base64',
		testcases: config.testcases.map((tc) => ({stdin: tc.input})),
		timeoutMs: 50000,
	};
};

// Games with per-participant runs (`Game.duration`): only submissions made during the submitter's own run are accepted
const isSubmissionInParticipation = async (gameId: string, game: Game, submission: {userId: string, createdAt: ReversingDiffSubmission['createdAt']}) => {
	if (typeof game.duration !== 'number') {
		return true;
	}
	const participationRef = db.doc(`games/${gameId}/participations/${submission.userId}`) as DocumentReference<GameParticipation>;
	const participation = (await participationRef.get()).data();
	return participation !== undefined && isSubmissionWithinParticipation(game, participation, submission.createdAt.toMillis());
};

const getBitflipProconJobTestcase = (testcase: BitflipProconSecret['testcases'][number]) => {
	if (typeof testcase.input === 'string') {
		return {stdin: testcase.input};
	}
	if (typeof testcase.inputPath !== 'string') {
		throw new Error(`Testcase ${testcase.name} has neither input nor inputPath`);
	}
	return {stdinPath: testcase.inputPath};
};

const buildBitflipProconJobData = async ({
	changedGameId,
	changedSubmissionId,
	game,
	snapshot,
	submissionRef,
}: {
	changedGameId: string;
	changedSubmissionId: string;
	game: Game;
	snapshot: DocumentSnapshot;
	submissionRef: ReturnType<typeof db.doc>;
}): Promise<DecathlonJobData | null> => {
	const submission = snapshot.data() as BitflipProconSubmission;
	if (!await isSubmissionInParticipation(changedGameId, game, submission)) {
		await submissionRef.update({status: 'invalid', errorMessage: 'Submitted outside of the participation time'});
		return null;
	}

	const codeRef = db.doc(`games/${changedGameId}/submissionCodes/${changedSubmissionId}`) as DocumentReference<BitflipProconSubmissionCode>;
	const codeDoc = await codeRef.get();
	const code = toBuffer(codeDoc.data()?.code);
	if (code.length === 0) {
		await submissionRef.update({status: 'invalid', errorMessage: 'Submitted binary is not found'});
		return null;
	}

	const secretRef = db.doc(`games/${changedGameId}/secrets/bitflip-procon`) as DocumentReference<BitflipProconSecret>;
	const secretDoc = await secretRef.get();
	const testcases = secretDoc.data()?.testcases ?? [];
	if (testcases.length === 0) {
		await submissionRef.update({status: 'invalid', errorMessage: 'Testcases are not configured'});
		return null;
	}

	return {
		gameId: changedGameId,
		submissionId: changedSubmissionId,
		imageId: 'hakatashi/bitflip-procon',
		code: code.toString('base64'),
		codeEncoding: 'base64',
		// Large inputs do not fit in a Firestore document nor in Redis, so the worker reads them from Cloud Storage
		testcases: testcases.map(getBitflipProconJobTestcase),
		storageBucket: storage.bucket().name,
		// The docker image enforces the time limit of 2 seconds per testcase
		timeoutMs: testcases.length * 2500 + 10000,
	};
};

const buildReversingDiffJobData = async ({
	changedGameId,
	changedSubmissionId,
	game,
	snapshot,
	submissionRef,
}: {
	changedGameId: string;
	changedSubmissionId: string;
	game: Game;
	snapshot: DocumentSnapshot;
	submissionRef: ReturnType<typeof db.doc>;
}): Promise<DecathlonJobData | null> => {
	const submission = snapshot.data() as ReversingDiffSubmission;
	if (!await isSubmissionInParticipation(changedGameId, game, submission)) {
		await submissionRef.update({status: 'invalid', errorMessage: 'Submitted outside of the participation time'});
		return null;
	}
	const answerBlobs = await storage.bucket().file(`games/${changedGameId}/answer`).download();
	const answer = answerBlobs.reduce((a, b) => Buffer.concat([a, b]), Buffer.alloc(0));
	return {
		gameId: changedGameId,
		submissionId: changedSubmissionId,
		imageId: 'hakatashi/diff-challenge-cpp',
		code: `${answer.toString('base64')}\n${Buffer.from(submission.code, 'utf-8').toString('base64')}`,
		testcases: [{stdin: ''}],
	};
};

// control-contest: the simulator and the testcases (including the hidden ones) are read from the secrets
const buildControlContestJobData = async ({
	changedGameId,
	changedSubmissionId,
	game,
	snapshot,
	submissionRef,
}: {
	changedGameId: string;
	changedSubmissionId: string;
	game: Game;
	snapshot: DocumentSnapshot;
	submissionRef: ReturnType<typeof db.doc>;
}): Promise<DecathlonJobData | null> => {
	const submission = snapshot.data() as ControlContestSubmission;
	if (!await isSubmissionInParticipation(changedGameId, game, submission)) {
		await submissionRef.update({status: 'invalid', errorMessage: 'Submitted outside of the participation time'});
		return null;
	}

	const secretRef = db.doc(`games/${changedGameId}/secrets/control-contest`) as DocumentReference<ControlContestSecret>;
	const secret = (await secretRef.get()).data();
	if (!secret?.simulator || !secret.testcases || secret.testcases.length === 0) {
		await submissionRef.update({status: 'invalid', errorMessage: 'Testcases are not configured'});
		return null;
	}
	const testcases = sortControlContestTestcases(secret.testcases);
	let inputs: string[];
	try {
		inputs = testcases.map((testcase) => {
			const input = JSON.parse(testcase.input) as Record<string, unknown>;
			return JSON.stringify({...input, name: testcase.name, public: testcase.isPublic});
		});
	} catch {
		await submissionRef.update({status: 'invalid', errorMessage: 'Testcases are broken'});
		return null;
	}

	return {
		gameId: changedGameId,
		submissionId: changedSubmissionId,
		imageId: 'hakatashi/control-contest',
		code: [
			Buffer.from(secret.simulator, 'utf-8').toString('base64'),
			Buffer.from(submission.code, 'utf-8').toString('base64'),
		].join('\n'),
		testcases: inputs.map((stdin) => ({stdin})),
		timeoutMs: getControlContestTimeLimit(testcases),
	};
};

// --- Trigger 1: enqueue BullMQ job on new submission ---

export const onSubmissionCreated = onDocumentCreated(
	{document: 'games/{gameId}/submissions/{submissionId}'},
	async (event) => {
		if (!event.data?.exists) {
			return;
		}

		const snapshot = event.data;
		const changedGameId = event.params.gameId;
		const changedSubmissionId = event.params.submissionId;
		const submissionRef = db.doc(`games/${changedGameId}/submissions/${changedSubmissionId}`);

		const gameDoc = await db.collection('games').doc(changedGameId).get();
		const game = gameDoc.data() as Game;

		logInfo(`New submission: id = ${snapshot.id}, rule = ${game.rule.path}`);

		const isOk = await db.runTransaction(async (transaction) => {
			const submissionDoc = await transaction.get(submissionRef);
			const submission = submissionDoc.data();
			if (submission?.status !== 'pending') {
				return false;
			}

			transaction.update(submissionRef, {status: 'executing'});
			return true;
		});

		if (!isOk) {
			logWarn('Lock failed.');
			return;
		}

		let jobData: DecathlonJobData | null = null;

		if (game.rule.path === 'gameRules/reversing-diff') {
			jobData = await buildReversingDiffJobData({changedGameId, changedSubmissionId, game, snapshot, submissionRef});
		}

		if (game.rule.path === 'gameRules/bitflip-procon') {
			jobData = await buildBitflipProconJobData({changedGameId, changedSubmissionId, game, snapshot, submissionRef});
		}

		if (game.rule.path === 'gameRules/control-contest') {
			jobData = await buildControlContestJobData({changedGameId, changedSubmissionId, game, snapshot, submissionRef});
		}

		if (game.rule.path === 'gameRules/codegolf') {
			const submission = snapshot.data() as CodegolfSubmission;
			if (!await isSubmissionInParticipation(changedGameId, game, submission)) {
				await submissionRef.update({status: 'invalid', errorMessage: 'Submitted outside of the participation time'});
				return;
			}
			const config = game.configuration as CodegolfConfiguration;
			// A game with a secret judges with all the testcases in it (including the hidden ones)
			const secretRef = db.doc(`games/${changedGameId}/secrets/codegolf`) as DocumentReference<CodegolfSecret>;
			const secretTestcases = (await secretRef.get()).data()?.testcases ?? [];
			jobData = {
				gameId: changedGameId,
				submissionId: changedSubmissionId,
				imageId: `esolang/${submission.language}`,
				code: submission.code,
				testcases: (secretTestcases.length > 0 ? secretTestcases : config.testcases).map((tc) => ({stdin: tc.input})),
				// The worker runs all the testcases in one container. Some languages of the "anything" list take a few seconds
				// per run (e.g. 3-4 seconds for C#, Kotlin and Vyxal), so the time limit is 5 seconds per testcase.
				...(secretTestcases.length > 0 ? {timeoutMs: Math.max(20000, secretTestcases.length * 5000 + 10000)} : {}),
			};
		}

		if (game.rule.path === 'gameRules/quantum-computing') {
			const submission = snapshot.data() as QuantumComputingSubmission;
			const config = game.configuration as QuantumComputingConfiguration;
			const judgeCode = getQuantumComputingJudgeCode(config, submission.challengeId ?? null);
			jobData = {
				gameId: changedGameId,
				submissionId: changedSubmissionId,
				imageId: config.version === 1
					? 'hakatashi/quantum-computing-challenge'
					: 'hakatashi/quantum-computing-challenge-v2',
				code: [
					Buffer.from(judgeCode, 'utf-8').toString('base64'),
					Buffer.from(submission.code, 'utf-8').toString('base64'),
				].join('\n'),
				testcases: [{stdin: ''}],
			};
		}

		if (game.rule.path === 'gameRules/sql') {
			const submission = snapshot.data() as SqlSubmission;
			jobData = {
				gameId: changedGameId,
				submissionId: changedSubmissionId,
				imageId: `hakatashi/sql-challenge-${submission.engine}`,
				code: [
					game.athlon.id,
					Buffer.from(submission.code, 'utf-8').toString('base64'),
				].join('\n'),
				testcases: [{stdin: ''}],
			};
		}

		if (game.rule.path === 'gameRules/esolang') {
			jobData = await buildEsolangJobData({
				changedGameId,
				changedSubmissionId,
				snapshot,
				config: game.configuration as EsolangConfiguration,
				submissionRef,
			});
		}

		if (jobData) {
			await enqueueJob(jobData, submissionRef);
		}
	},
);

// --- Trigger 2: enqueue BullMQ job for esolang code test ---

export const onEsolangTestSubmissionCreated = onDocumentCreated(
	{document: 'esolangTestSubmissions/{submissionId}'},
	async (event) => {
		if (!event.data?.exists) {
			return;
		}

		const submissionId = event.params.submissionId;
		const submissionRef = db.doc(`esolangTestSubmissions/${submissionId}`);
		const submission = event.data.data() as EsolangTestSubmission;

		const isOk = await db.runTransaction(async (transaction) => {
			const submissionDoc = await transaction.get(submissionRef);
			if (submissionDoc.data()?.status !== 'pending') {
				return false;
			}
			transaction.update(submissionRef, {status: 'executing'});
			return true;
		});

		if (!isOk) {
			return;
		}

		const jobData: DecathlonJobData = {
			gameId: 'esolang-test',
			submissionId,
			imageId: `esolang/${submission.languageId}`,
			code: toBuffer(submission.code).toString('base64'),
			codeEncoding: 'base64',
			testcases: [{stdin: submission.stdin}],
		};

		await enqueueJob(jobData, submissionRef);
	},
);
