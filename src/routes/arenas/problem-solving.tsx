import {useSearchParams} from '@solidjs/router';
import {Download} from '@suid/icons-material';
import {Alert, Button, Chip, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography} from '@suid/material';
import {getAuth} from 'firebase/auth';
import {addDoc, collection, CollectionReference, doc, DocumentReference, getFirestore, query, serverTimestamp, setDoc, where} from 'firebase/firestore';
import {useAuth, useFirebaseApp, useFirestore} from 'solid-firebase';
import {createEffect, createMemo, createSignal, For, onCleanup, Show} from 'solid-js';
import styles from './problem-solving.module.css';
import {getParticipationDeadline, isGamePublished} from '~/../lib/advent';
import {
	calculateProblemSolvingScore,
	countMatrixBoardCells,
	isCorrectAnswer,
	normalizeAnswer,
	parseMatrixBoard,
	serializeMatrixAnswer,
	validateAnswer,
	validateMatrixAnswer,
} from '~/../lib/problemSolving';
import type {ProblemResult} from '~/../lib/problemSolving';
import Doc from '~/components/Doc';
import MarkdownWithMath from '~/components/MarkdownWithMath';
import ParticipationGate from '~/components/ParticipationGate';
import PostFreezeChip from '~/components/PostFreezeChip';
import ProblemSolvingMatrix, {MatrixBoard} from '~/components/ProblemSolvingMatrix';
import Username from '~/components/Username';
import PageNotFoundError from '~/lib/PageNotFoundError';
import {setArenaTitle, setHeaderText} from '~/lib/arenaHeader';
import type {Game, GameParticipation, ProblemSolvingConfiguration, ProblemSolvingHintOpening, ProblemSolvingProblem, ProblemSolvingSubmission, Score, UseFireStoreReturn} from '~/lib/schema';
import useFrozenRecords from '~/lib/useFrozenRecords';
import useParticipation from '~/lib/useParticipation';

const formatDuration = (totalSeconds: number) => {
	const hours = Math.floor(totalSeconds / 3600);
	const minutes = Math.floor((totalSeconds % 3600) / 60);
	const seconds = totalSeconds % 60;
	const pad = (n: number) => n.toString().padStart(2, '0');
	return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
};

type WithId<T> = T & {id: string};

interface ProblemCardProps {
	problem: ProblemSolvingProblem,
	index: number,
	wrongPenaltySeconds: number,
	result: ProblemResult | undefined,
	wrongCount: number,
	openedHintIds: Set<string>,

	/** Only one submission is allowed for each problem */
	singleAttempt: boolean,

	/** The latest submitted answer to the problem, if any */
	lastAnswer: string | null,

	/** 競技が終了していて、提出やヒントの操作ができない */
	readOnly: boolean,
	onSubmit: (problem: ProblemSolvingProblem, answer: string) => Promise<'correct' | 'wrong'>,
	onOpenHint: (problem: ProblemSolvingProblem, hintId: string) => Promise<void>,
}

const ProblemCard = (props: ProblemCardProps) => {
	const [answer, setAnswer] = createSignal('');
	const [busy, setBusy] = createSignal(false);
	const [message, setMessage] = createSignal<{severity: 'success' | 'error', text: string} | null>(null);
	const [error, setError] = createSignal<string | null>(null);

	const [matrixValues, setMatrixValues] = createSignal<(string | null)[]>(
		props.problem.matrix ? Array.from({length: countMatrixBoardCells(props.problem.matrix)}, () => null) : [],
	);

	// For a matrix problem, the answer is built from the cells
	const answerText = createMemo(() => (props.problem.matrix ? serializeMatrixAnswer(matrixValues()) : answer()));
	const normalized = createMemo(() => normalizeAnswer(answerText(), props.problem.normalizer));
	// 何も入力していないうちは警告を出さない
	const invalidReason = createMemo(() => {
		if (props.problem.matrix) {
			return validateMatrixAnswer(matrixValues(), props.problem.matrix);
		}
		return validateAnswer(normalized(), props.problem.validator, {
			normalizer: props.problem.normalizer,
			answers: props.problem.answers,
		});
	});
	const isSolved = createMemo(() => props.result !== undefined);

	// With single attempts, a wrong answer also closes the problem
	const isAttemptUsed = createMemo(() => props.singleAttempt && props.lastAnswer !== null);
	const isClosed = createMemo(() => props.readOnly || isSolved() || isAttemptUsed());
	const canSubmit = createMemo(() => !isClosed() && !busy() && invalidReason() === null);

	// Cells shown in the matrix: the participant's own answer while editing, and the submitted one afterwards
	const shownMatrixValues = (matrix: NonNullable<ProblemSolvingProblem['matrix']>) => {
		if (!isClosed()) {
			return matrixValues();
		}
		return parseMatrixBoard(props.lastAnswer ?? '', matrix);
	};

	const handleSubmit = async (event: Event) => {
		event.preventDefault();
		if (!canSubmit()) {
			return;
		}
		if (props.singleAttempt && !confirm('この問題に回答できるのは 1 回だけです。この回答を提出しますか？')) {
			return;
		}
		setBusy(true);
		setError(null);
		try {
			const status = await props.onSubmit(props.problem, answerText());
			setAnswer('');
			const hasPenalty = props.wrongPenaltySeconds > 0 && !props.singleAttempt;
			setMessage(status === 'correct'
				? {severity: 'success', text: '正解です！'}
				: {severity: 'error', text: hasPenalty ? `不正解です (ペナルティ +${props.wrongPenaltySeconds}秒)` : '不正解です'});
		} catch (reason) {
			setError(`提出できませんでした: ${String(reason)}`);
		} finally {
			setBusy(false);
		}
	};

	const handleOpenHint = async (hintId: string, title: string, penaltySeconds: number) => {
		if (!confirm(`「${title}」を開くと、最終正解時間に ${penaltySeconds} 秒が加算されます。開きますか？`)) {
			return;
		}
		try {
			await props.onOpenHint(props.problem, hintId);
		} catch (reason) {
			setError(`ヒントを開けませんでした: ${String(reason)}`);
		}
	};

	return (
		<section class={`${styles.problem} ${isSolved() ? styles.problemSolved : ''}`}>
			<div class={styles.problemHeader}>
				<Typography variant="h5" component="h3">
					{props.index + 1}. {props.problem.title}
				</Typography>
				<Chip label={`${props.problem.score}点`} size="small"/>
				<Show when={isSolved()}>
					<Chip label="正解" color="success" size="small"/>
				</Show>
				<Show when={!isSolved() && isAttemptUsed()}>
					<Chip label="不正解" color="error" size="small"/>
				</Show>
			</div>
			<MarkdownWithMath content={props.problem.statement}/>
			<Show when={props.problem.image}>
				<img class={styles.image} src={props.problem.image} alt={`${props.problem.title}の画像`}/>
			</Show>
			<Show when={props.problem.matrix}>
				{(matrix) => (
					<ProblemSolvingMatrix
						matrix={matrix()}
						values={shownMatrixValues(matrix())}
						editable={!isClosed()}
						onChange={setMatrixValues}
					/>
				)}
			</Show>
			<Show when={(props.problem.attachments?.length ?? 0) > 0}>
				<div class={styles.attachments}>
					<Typography variant="subtitle2">添付ファイル</Typography>
					<div class={styles.attachmentList}>
						<For each={props.problem.attachments}>
							{(attachment) => (
								<Button
									variant="outlined"
									size="small"
									component="a"
									href={attachment.url}
									download={attachment.name}
									target="_blank"
									rel="noopener noreferrer"
									startIcon={<Download/>}
								>
									{attachment.name}
								</Button>
							)}
						</For>
					</div>
				</div>
			</Show>
			<Show when={(props.problem.hints?.length ?? 0) > 0}>
				<Stack spacing={1}>
					<For each={props.problem.hints}>
						{(hint) => (
							<div class={styles.hint}>
								<Show
									when={props.openedHintIds.has(hint.id) || props.readOnly}
									fallback={
										<Stack direction="row" spacing={1} alignItems="center">
											<Typography>{hint.title} (+{hint.penaltySeconds}秒)</Typography>
											<Button
												size="small"
												variant="outlined"
												disabled={isClosed()}
												onClick={() => handleOpenHint(hint.id, hint.title, hint.penaltySeconds)}
											>
												ヒントを開く
											</Button>
										</Stack>
									}
								>
									<Typography variant="subtitle2">{hint.title} (+{hint.penaltySeconds}秒)</Typography>
									<MarkdownWithMath content={hint.content}/>
								</Show>
							</div>
						)}
					</For>
				</Stack>
			</Show>
			<Show when={props.readOnly ? (props.problem.answers?.length ?? 0) > 0 : null}>
				<Show
					when={props.problem.matrix}
					fallback={<Typography variant="body2">正解: {props.problem.answers?.join(' / ')}</Typography>}
				>
					{(matrix) => (
						<div>
							<Typography variant="subtitle2">正解</Typography>
							<MatrixBoard matrix={matrix()} cells={parseMatrixBoard(props.problem.answers?.[0] ?? '', matrix())} size="small" label="正解の盤面"/>
						</div>
					)}
				</Show>
			</Show>
			<Show when={isClosed() ? props.problem.explanation : null}>
				{(explanation) => (
					<div>
						<Typography variant="subtitle2">解説</Typography>
						<MarkdownWithMath content={explanation()}/>
					</div>
				)}
			</Show>
			<Show when={!isClosed()}>
				<form class={styles.answerForm} onSubmit={handleSubmit}>
					<Show
						when={!props.problem.matrix}
						fallback={
							<Typography class={styles.answerInput} variant="body2" color={invalidReason() === null ? 'text.secondary' : 'error'}>
								{invalidReason() ?? 'すべてのマスが埋まりました'}
							</Typography>
						}
					>
						<TextField
							class={styles.answerInput}
							size="small"
							label="回答"
							value={answer()}
							error={answer().length > 0 && invalidReason() !== null}
							helperText={answer().length > 0 ? invalidReason() ?? ' ' : ' '}
							onChange={(_event, value) => setAnswer(value)}
						/>
					</Show>
					<Button type="submit" variant="contained" disabled={!canSubmit()}>提出</Button>
				</form>
				<Typography variant="caption">
					<Show
						when={props.singleAttempt}
						fallback={
							<>
								有効でない回答は提出できず、誤答にもなりません。
								<Show when={props.wrongPenaltySeconds > 0}>誤答 1 回につき最終正解時間に {props.wrongPenaltySeconds} 秒が加算されます。</Show>
							</>
						}
					>
						各問題に回答できるのは 1 回だけです。不正解でも再提出はできません。
					</Show>
				</Typography>
			</Show>
			<Show when={message()}>
				{(current) => <Alert severity={current().severity}>{current().text}</Alert>}
			</Show>
			<Show when={error()}>
				<Alert severity="error">{error()}</Alert>
			</Show>
			<Show when={props.wrongCount > 0 && !isSolved() && !props.singleAttempt}>
				<Typography variant="body2">誤答 {props.wrongCount} 回</Typography>
			</Show>
		</section>
	);
};

const Scoreboard = (props: {game: Game, gameId: string}) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);
	const config = createMemo(() => props.game.configuration as ProblemSolvingConfiguration);

	const submissionsData = useFirestore(collection(db, 'games', props.gameId, 'submissions') as CollectionReference<ProblemSolvingSubmission>);
	const hintsData = useFirestore(collection(db, 'games', props.gameId, 'hintOpenings') as CollectionReference<ProblemSolvingHintOpening>);
	const participationsData = useFirestore(collection(db, 'games', props.gameId, 'participations') as CollectionReference<WithId<GameParticipation>>);

	const frozenRecords = useFrozenRecords(props.gameId);

	const standings = createMemo(() => {
		const frozen = frozenRecords();
		if (frozen === undefined) {
			return [];
		}
		const freezeAt = frozen?.week.freezeAt.toMillis() ?? null;
		const frozenByUser = new Map((frozen?.frozenScores ?? []).map((score) => [score.user, score]));
		const postFreezeUsers = new Set((frozen?.postFreezeScores ?? []).map((score) => score.user));
		const participations = participationsData.data ?? [];
		const submissions = submissionsData.data ?? [];
		const hints = hintsData.data ?? [];
		const wrongPenalty = config().wrongPenaltySeconds ?? 0;

		const rows = participations.flatMap((participation) => {
			// 競技中の参加者は載せない (制限時間が過ぎたか、終了を記録した参加者だけ)
			const deadline = participation.startedAt ? getParticipationDeadline(props.game, participation) : null;
			const isDone = participation.status === 'finished' || (deadline !== null && deadline <= Date.now());
			if (!participation.startedAt || !isDone) {
				return [];
			}
			const startedAt = participation.startedAt.toMillis();
			const calculateUntil = (until: number | null) => calculateProblemSolvingScore(config(), {
				startedAt,
				deadline: until,
				submissions: submissions
					.filter((submission) => submission.userId === participation.id && submission.createdAt)
					.map((submission) => ({problemId: submission.problemId, status: submission.status, at: submission.createdAt.toMillis()})),
				hintOpenings: hints
					.filter((opening) => opening.userId === participation.id && opening.openedAt)
					.map((opening) => ({problemId: opening.problemId, hintId: opening.hintId, at: opening.openedAt.toMillis()})),
			});
			const row = {userId: participation.id, startedAt, score: calculateUntil(deadline), isPostFreeze: false};
			if (freezeAt === null) {
				return [row];
			}
			const frozenScore = frozenByUser.get(participation.id);
			const endedAt = participation.finishedAt?.toMillis() ?? deadline;
			// A run without any solved problem has no score document, so it is judged by the time it ended
			const isPostFreeze = postFreezeUsers.has(participation.id) ||
				(!frozenScore && row.score.results.size === 0 && endedAt !== null && endedAt > freezeAt);
			const postFreezeRows = isPostFreeze ? [{...row, isPostFreeze}] : [];
			if (!frozenScore) {
				return isPostFreeze ? postFreezeRows : [row];
			}
			const {results} = calculateUntil(Math.min(deadline ?? freezeAt, freezeAt));
			const officialRow = {...row, score: {rawScore: frozenScore.rawScore, tiebreakScore: frozenScore.tiebreakScore, results}};
			return [officialRow, ...postFreezeRows];
		});

		rows.sort((a, b) => Number(a.isPostFreeze) - Number(b.isPostFreeze) ||
			b.score.rawScore - a.score.rawScore || a.score.tiebreakScore - b.score.tiebreakScore);
		let previousRank = 0;
		return rows.map((row, index) => {
			const previous = rows[index - 1];
			const isTie = previous && previous.score.rawScore === row.score.rawScore && previous.score.tiebreakScore === row.score.tiebreakScore;
			const rank = isTie ? previousRank : index;
			previousRank = rank;
			return {...row, rank: row.isPostFreeze ? null : rank + 1, wrongPenalty};
		});
	});

	return (
		<Stack spacing={2}>
			<Typography variant="h5" component="h2">スコアボード</Typography>
			<TableContainer component={Paper}>
				<Table size="small">
					<TableHead>
						<TableRow>
							<TableCell>#</TableCell>
							<TableCell>ユーザー</TableCell>
							<TableCell align="right">得点</TableCell>
							<For each={config().problems ?? []}>
								{(problem) => <TableCell align="center">{problem.title} ({problem.score})</TableCell>}
							</For>
						</TableRow>
					</TableHead>
					<TableBody>
						<For each={standings()}>
							{(row) => (
								<TableRow>
									<TableCell>{row.rank ?? '—'}</TableCell>
									<TableCell>
										<Stack direction="row" alignItems="center" gap={1}>
											<Username userId={row.userId}/>
											<Show when={row.isPostFreeze}>
												<PostFreezeChip/>
											</Show>
										</Stack>
									</TableCell>
									<TableCell align="right">
										<strong>{row.score.rawScore}</strong>
										<Show when={row.score.results.size > 0}>
											<br/>
											{formatDuration(row.score.tiebreakScore)}
										</Show>
									</TableCell>
									<For each={config().problems ?? []}>
										{(problem) => {
											const result = () => row.score.results.get(problem.id);
											return (
												<TableCell align="center">
													<Show when={result()}>
														{(current) => (
															<>
																{formatDuration(Math.max(0, Math.round((current().solvedAt - row.startedAt) / 1000)))}
																<Show when={current().wrongCount > 0 || current().hintPenaltySeconds > 0}>
																	<br/>
																	<Typography variant="caption" color="error">
																		(+{current().wrongCount * row.wrongPenalty + current().hintPenaltySeconds}秒)
																	</Typography>
																</Show>
															</>
														)}
													</Show>
												</TableCell>
											);
										}}
									</For>
								</TableRow>
							)}
						</For>
					</TableBody>
				</Table>
			</TableContainer>
		</Stack>
	);
};

const ProblemSolvingArena = (props: {game: Game, gameId: string}) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);
	const authState = useAuth(getAuth(app));
	const gameId = props.gameId;

	const config = createMemo(() => props.game.configuration as ProblemSolvingConfiguration);
	const problems = createMemo(() => config().problems ?? []);
	const wrongPenaltySeconds = createMemo(() => config().wrongPenaltySeconds ?? 0);
	const singleAttempt = createMemo(() => config().singleAttempt === true);

	const participation = useParticipation(() => gameId, () => props.game);

	const [now, setNow] = createSignal(Date.now());
	const timer = setInterval(() => setNow(Date.now()), 1000);
	onCleanup(() => clearInterval(timer));

	const [submissionsData, setSubmissionsData] = createSignal<UseFireStoreReturn<WithId<ProblemSolvingSubmission>[] | undefined> | null>(null);
	const [hintsData, setHintsData] = createSignal<UseFireStoreReturn<WithId<ProblemSolvingHintOpening>[] | undefined> | null>(null);
	const [scoreData, setScoreData] = createSignal<UseFireStoreReturn<Score | null | undefined> | null>(null);
	createEffect(() => {
		const uid = authState.data?.uid;
		if (uid) {
			setSubmissionsData(useFirestore(query(
				collection(db, 'games', gameId, 'submissions') as CollectionReference<WithId<ProblemSolvingSubmission>>,
				where('userId', '==', uid),
			)));
			setHintsData(useFirestore(query(
				collection(db, 'games', gameId, 'hintOpenings') as CollectionReference<WithId<ProblemSolvingHintOpening>>,
				where('userId', '==', uid),
			)));
			setScoreData(useFirestore(doc(db, 'games', gameId, 'scores', uid) as DocumentReference<Score>));
		}
	});

	// serverTimestamp が確定する前のローカルな書き込みは、時刻が null になっている
	const submissions = createMemo(() => (submissionsData()?.data ?? [])
		.flatMap((submission) => (submission.createdAt ? [{...submission, at: submission.createdAt.toMillis()}] : []))
		.sort((a, b) => a.at - b.at));
	const hintOpenings = createMemo(() => (hintsData()?.data ?? [])
		.flatMap((opening) => (opening.openedAt ? [{...opening, at: opening.openedAt.toMillis()}] : [])));
	const isSettled = createMemo(() => (
		submissionsData()?.data !== undefined && hintsData()?.data !== undefined && scoreData() !== null && scoreData()?.loading === false &&
		submissions().length === (submissionsData()?.data ?? []).length &&
		hintOpenings().length === (hintsData()?.data ?? []).length
	));

	const score = createMemo(() => {
		const startedAt = participation.participation()?.startedAt?.toMillis();
		if (startedAt === undefined) {
			return null;
		}
		return calculateProblemSolvingScore(config(), {
			startedAt,
			deadline: participation.deadline(),
			submissions: submissions().map(({problemId, status, at}) => ({problemId, status, at})),
			hintOpenings: hintOpenings().map(({problemId, hintId, at}) => ({problemId, hintId, at})),
		});
	});

	// 得点を自動的に scores に書き込む (素点は正解した問題の配点の合計、tiebreakScore は最終正解までの秒数)
	let lastWritten: string | null = null;
	createEffect(() => {
		const uid = authState.data?.uid;
		const current = score();
		if (!uid || current === null || !isSettled()) {
			return;
		}
		const stored = scoreData()?.data;
		if (stored ? stored.rawScore === current.rawScore && stored.tiebreakScore === current.tiebreakScore : current.results.size === 0) {
			return;
		}
		const key = `${current.rawScore}/${current.tiebreakScore}`;
		if (lastWritten === key) {
			return;
		}
		lastWritten = key;
		setDoc(doc(db, 'games', gameId, 'scores', uid), {
			athlon: props.game.athlon,
			rawScore: current.rawScore,
			tiebreakScore: current.tiebreakScore,
			user: uid,
		}).catch(() => {
			lastWritten = null;
		});
	});

	const wrongCountOf = (problemId: string) => submissions().filter((submission) => submission.problemId === problemId && submission.status === 'wrong').length;
	const lastAnswerOf = (problemId: string) => submissions().findLast((submission) => submission.problemId === problemId)?.answer ?? null;
	const openedHintIdsOf = (problemId: string) => new Set(
		hintOpenings().filter((opening) => opening.problemId === problemId).map((opening) => opening.hintId),
	);

	const handleSubmit = async (problem: ProblemSolvingProblem, answer: string) => {
		const uid = authState.data?.uid;
		if (!uid) {
			throw new Error('ログインしてください');
		}
		const normalized = normalizeAnswer(answer, problem.normalizer);
		if (validateAnswer(normalized, problem.validator, {
			normalizer: problem.normalizer,
			answers: problem.answers,
		}) !== null) {
			throw new Error('有効な回答ではありません');
		}
		if (problem.matrix && validateMatrixAnswer(parseMatrixBoard(answer, problem.matrix), problem.matrix) !== null) {
			throw new Error('すべてのマスを埋めてください');
		}
		const status = await isCorrectAnswer(normalized, problem) ? 'correct' : 'wrong';
		const submission = {
			athlon: props.game.athlon,
			userId: uid,
			problemId: problem.id,
			answer,
			status,
			createdAt: serverTimestamp(),
		};
		if (singleAttempt()) {
			// The fixed id makes the submission create-only (enforced by firestore.rules)
			await setDoc(doc(db, 'games', gameId, 'submissions', `${uid}_${problem.id}`), submission);
		} else {
			await addDoc(collection(db, 'games', gameId, 'submissions'), submission);
		}
		return status;
	};

	const handleOpenHint = async (problem: ProblemSolvingProblem, hintId: string) => {
		const uid = authState.data?.uid;
		if (!uid) {
			throw new Error('ログインしてください');
		}
		await setDoc(doc(db, 'games', gameId, 'hintOpenings', `${uid}_${problem.id}_${hintId}`), {
			userId: uid,
			problemId: problem.id,
			hintId,
			openedAt: serverTimestamp(),
		});
	};

	const isAdmin = createMemo(() => {
		const uid = authState.data?.uid;
		return uid !== undefined && (props.game.admins ?? []).includes(uid);
	});
	const isPublished = createMemo(() => isGamePublished(props.game, now()));

	const isGameEnded = createMemo(() => props.game.endAt !== null && props.game.endAt.toMillis() <= now());
	const readOnly = createMemo(() => participation.isFinished() || isGameEnded());

	const problemOf = (problemId: string) => problems().find((problem) => problem.id === problemId);
	const problemTitle = (problemId: string) => problemOf(problemId)?.title ?? problemId;

	const elapsedSeconds = (at: number) => {
		const startedAt = participation.participation()?.startedAt?.toMillis();
		return startedAt === undefined ? null : Math.max(0, Math.round((at - startedAt) / 1000));
	};

	const problemList = () => (
		<For each={problems()}>
			{(problem, index) => (
				<ProblemCard
					problem={problem}
					index={index()}
					wrongPenaltySeconds={wrongPenaltySeconds()}
					result={score()?.results.get(problem.id)}
					wrongCount={wrongCountOf(problem.id)}
					openedHintIds={openedHintIdsOf(problem.id)}
					singleAttempt={singleAttempt()}
					lastAnswer={lastAnswerOf(problem.id)}
					readOnly={readOnly()}
					onSubmit={handleSubmit}
					onOpenHint={handleOpenHint}
				/>
			)}
		</For>
	);

	const summary = () => (
		<Stack spacing={2}>
			<Typography variant="h5" component="h2">結果</Typography>
			<Typography>
				得点: {score()?.rawScore ?? 0} 点 / 最終正解時間 (ペナルティ込み): {(score()?.results.size ?? 0) > 0 ? formatDuration(score()?.tiebreakScore ?? 0) : '-'}
			</Typography>
			<TableContainer component={Paper}>
				<Table size="small">
					<TableHead>
						<TableRow>
							<TableCell>問題</TableCell>
							<TableCell align="right">配点</TableCell>
							<TableCell>結果</TableCell>
							<TableCell align="right">正解時刻</TableCell>
							<TableCell align="right">誤答</TableCell>
							<TableCell align="right">ヒント</TableCell>
						</TableRow>
					</TableHead>
					<TableBody>
						<For each={problems()}>
							{(problem) => {
								const result = () => score()?.results.get(problem.id);
								return (
									<TableRow>
										<TableCell>{problem.title}</TableCell>
										<TableCell align="right">{problem.score}</TableCell>
										<TableCell>{result() ? '正解' : '-'}</TableCell>
										<TableCell align="right">{result() ? formatDuration(elapsedSeconds((result() as ProblemResult).solvedAt) ?? 0) : ''}</TableCell>
										<TableCell align="right">{wrongCountOf(problem.id)}</TableCell>
										<TableCell align="right">{openedHintIdsOf(problem.id).size}</TableCell>
									</TableRow>
								);
							}}
						</For>
					</TableBody>
				</Table>
			</TableContainer>
		</Stack>
	);

	const history = () => (
		<Stack spacing={2}>
			<Typography variant="h5" component="h2">提出履歴</Typography>
			<TableContainer component={Paper}>
				<Table size="small">
					<TableHead>
						<TableRow>
							<TableCell>経過時間</TableCell>
							<TableCell>問題</TableCell>
							<TableCell>回答</TableCell>
							<TableCell>結果</TableCell>
						</TableRow>
					</TableHead>
					<TableBody>
						<For each={[...submissions()].reverse()}>
							{(submission) => (
								<TableRow>
									<TableCell>{formatDuration(elapsedSeconds(submission.at) ?? 0)}</TableCell>
									<TableCell>{problemTitle(submission.problemId)}</TableCell>
									<TableCell class={styles.answerText}>
										<Show when={problemOf(submission.problemId)?.matrix} fallback={submission.answer}>
											{(matrix) => (
												<MatrixBoard
													matrix={matrix()}
													cells={parseMatrixBoard(submission.answer, matrix())}
													size="small"
													label="回答の盤面"
												/>
											)}
										</Show>
									</TableCell>
									<TableCell>
										<Chip
											size="small"
											label={submission.status === 'correct' ? '正解' : '不正解'}
											color={submission.status === 'correct' ? 'success' : 'error'}
										/>
									</TableCell>
								</TableRow>
							)}
						</For>
					</TableBody>
				</Table>
			</TableContainer>
		</Stack>
	);

	createEffect(() => {
		if (participation.isPlaying()) {
			setHeaderText(`${score()?.rawScore ?? 0} 点`);
		} else {
			setHeaderText('');
		}
	});
	onCleanup(() => setHeaderText(''));

	return (
		<div class={styles.root}>
			<Show
				when={isPublished() || isAdmin()}
				fallback={<Alert severity="info">この競技はまだ公開されていません。</Alert>}
			>
				<Show when={!isPublished() && isAdmin()}>
					<Alert severity="warning">この競技はまだ公開されていません。管理者としてプレビューしています。</Alert>
				</Show>
				<Show
					when={problems().length > 0}
					fallback={<Alert severity="info">競技開始まで少々お待ちください。</Alert>}
				>
					<ParticipationGate game={props.game} participation={participation}>
						{summary()}
						{problemList()}
						{history()}
					</ParticipationGate>
					<Show when={readOnly() && participation.isStarted()}>
						{summary()}
						{problemList()}
						{history()}
					</Show>
					<Show when={readOnly()}>
						<Scoreboard game={props.game} gameId={gameId}/>
					</Show>
				</Show>
			</Show>
		</div>
	);
};

const ProblemSolving = () => {
	const [searchParams] = useSearchParams();
	if (typeof searchParams.gameId !== 'string') {
		throw new PageNotFoundError();
	}

	const gameId = searchParams.gameId;

	const app = useFirebaseApp();
	const db = getFirestore(app);
	const gameRef = doc(db, 'games', gameId) as DocumentReference<Game>;
	const gameData = useFirestore(gameRef);

	setArenaTitle('解答提出');

	createEffect(() => {
		if (gameData.data === null || gameData.error) {
			throw new PageNotFoundError();
		}
		if (gameData.data && gameData.data.arena !== 'problem-solving') {
			throw new PageNotFoundError();
		}
	});

	return (
		<Doc data={gameData}>
			{(game) => <ProblemSolvingArena game={game} gameId={gameId}/>}
		</Doc>
	);
};

export default ProblemSolving;
