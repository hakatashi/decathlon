import {useSearchParams} from '@solidjs/router';
import {Download} from '@suid/icons-material';
import {Alert, Box, Button, ButtonGroup, CircularProgress, Container, Link as LinkUi, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography} from '@suid/material';
import {blue} from '@suid/material/colors';
import dayjs from 'dayjs';
import {addDoc, collection, CollectionReference, doc, DocumentReference, getFirestore, orderBy, query, serverTimestamp, where} from 'firebase/firestore';
import {useFirebaseApp, useFirestore} from 'solid-firebase';
import {createEffect, createMemo, createSignal, For, Match, onCleanup, Show, Switch} from 'solid-js';
import {useUser} from '../arenas';
import styles from './control-contest.module.css';
import {getSubmissionRevealTime, isGamePublished} from '~/../lib/advent';
import {parseControlTraceFile} from '~/../lib/controlContest';
import ArenaRankingRows from '~/components/ArenaRankingRows';
import Collection from '~/components/Collection';
import ControlVisualizer from '~/components/ControlVisualizer';
import Doc from '~/components/Doc';
import MarkdownWithMath from '~/components/MarkdownWithMath';
import ParticipationGate from '~/components/ParticipationGate';
import PostFreezeChip from '~/components/PostFreezeChip';
import Username from '~/components/Username';
import WorkerStatusAlert from '~/components/WorkerStatusAlert';
import PageNotFoundError from '~/lib/PageNotFoundError';
import {setHeaderText} from '~/lib/arenaHeader';
import type {Athlon, ControlContestConfiguration, ControlContestRanking, ControlContestSubmission, ControlContestSubmissionTrace, Game, UseFireStoreReturn} from '~/lib/schema';
import useParticipation from '~/lib/useParticipation';
import useWorkerStatus from '~/lib/useWorkerStatus';

// Used only when the game does not configure `defaultCode`. The input format depends on the problem.
const DEFAULT_CODE = `
import sys

header = input().split()
for line in sys.stdin:
    observation = line.split()
    print(0, flush=True)
`.trim();

// Must be the same as the limit in firestore.rules
const MAX_CODE_SIZE = 65536;
const THROTTLE_DURATION = 30000;
const EXECUTION_TIMEOUT = 300000;

const FINISHED_STATUSES = new Set<ControlContestSubmission['status']>(['success', 'error', 'invalid']);

// 'ready': published, but the participant has not started their own run yet (only for games with `duration`)
type Phase = 'loading' | 'waiting' | 'ready' | 'playing' | 'finished';
type Submissions = UseFireStoreReturn<ControlContestSubmission[] | null | undefined> | null;

interface MainTabProps {
	submissions: Submissions,
	phase: Phase,
}

const MainTab = (props: MainTabProps) => {
	const [searchParams, setSearchParams] = useSearchParams();

	const gameId = Array.isArray(searchParams.gameId) ? searchParams.gameId[0] : searchParams.gameId;

	const app = useFirebaseApp();
	const db = getFirestore(app);

	const user = useUser();

	const gameRef = doc(db, 'games', gameId ?? '') as DocumentReference<Game>;
	const gameData = useFirestore(gameRef);

	const [code, setCode] = createSignal<string | null>(null);
	const [submitError, setSubmitError] = createSignal<string | null>(null);
	const workerStatus = useWorkerStatus();
	const [submitStatus, setSubmitStatus] = createSignal<'ready' | 'executing' | 'throttled'>('ready');
	const [submissionId, setSubmissionId] = createSignal<string | null>(null);
	const [lastSubmissionTime, setLastSubmissionTime] = createSignal<number | null>(null);
	const [throttleTime, setThrottleTime] = createSignal<number>(0);

	const config = () => gameData.data?.configuration as ControlContestConfiguration | undefined;
	const currentCode = () => code() ?? config()?.defaultCode ?? DEFAULT_CODE;
	const isCodeTooLarge = () => new TextEncoder().encode(currentCode()).length > MAX_CODE_SIZE;

	const submission = createMemo(() => {
		const id = submissionId();
		return props.submissions?.data?.find((s) => s.id === id) ?? null;
	});

	let fileInputRef!: HTMLInputElement;
	const handleFileChange = async (event: Event & {currentTarget: HTMLInputElement}) => {
		const input = event.currentTarget;
		const file = input.files?.[0];
		input.value = '';
		if (file) {
			setCode(await file.text());
		}
	};

	const handleClickSubmit = async () => {
		const userData = user();
		if (!gameData.data || !userData?.uid) {
			return;
		}

		setSubmissionId(null);
		setSubmitError(null);
		setSubmitStatus('executing');

		try {
			const submissionRef = await addDoc(
				collection(gameRef, 'submissions') as CollectionReference<ControlContestSubmission>,
				{
					athlon: gameData.data.athlon,
					userId: userData.uid,
					status: 'pending',
					language: 'python',
					code: currentCode(),
					score: null,
					publicScore: null,
					testcases: [],
					hiddenSummary: null,
					createdAt: serverTimestamp(),
					executedAt: null,
				},
			);
			setLastSubmissionTime(Date.now());
			setSubmissionId(submissionRef.id);
		} catch (error) {
			// e.g. rejected by the rules because the time is up
			setSubmitError(`送信に失敗しました: ${error}`);
			setSubmitStatus('ready');
		}
	};

	createEffect(() => {
		const submissionData = submission();
		if (submitStatus() === 'executing' && submissionData && FINISHED_STATUSES.has(submissionData.status)) {
			setSubmitStatus('throttled');
		}
	});

	const intervalId = setInterval(() => {
		const lastSubmissionTimeData = lastSubmissionTime();
		if (lastSubmissionTimeData === null) {
			setThrottleTime(0);
			return;
		}

		const elapsedTime = Date.now() - lastSubmissionTimeData;
		const newThrottleTime = Math.max(0, THROTTLE_DURATION - elapsedTime);
		setThrottleTime(newThrottleTime);
		if (newThrottleTime === 0 && submitStatus() === 'throttled') {
			setSubmitStatus('ready');
		}
		// Safety net for the case that the worker failed to report the result
		if (elapsedTime > EXECUTION_TIMEOUT && submitStatus() === 'executing') {
			setSubmitError('実行がタイムアウトしました。しばらく待ってから提出一覧を確認してください。');
			setSubmitStatus('ready');
		}
	}, 1000);
	onCleanup(() => {
		clearInterval(intervalId);
	});

	const showSubmission = (id: string) => {
		setSearchParams({tab: 'submissions', submissionId: id});
	};

	return (
		<Doc data={gameData}>
			{(game) => {
				const gameConfig = game.configuration as ControlContestConfiguration;

				return (
					<>
						<Typography variant="body1" component="div">
							<MarkdownWithMath content={gameConfig.rule}/>
						</Typography>
						<Stack gap={2} direction="row" flexWrap="wrap">
							<For each={gameConfig.files ?? []}>
								{(file) => (
									<Button
										variant={file.isMain ? 'contained' : 'outlined'}
										size="large"
										component="a"
										href={file.url}
										color="secondary"
										startIcon={<Download/>}
									>
										{file.label}
									</Button>
								)}
							</For>
						</Stack>
						<Stack direction="row" alignItems="center" justifyContent="space-between" sx={{mt: 5, mb: 1}}>
							<Typography variant="h5" component="h2">
								提出 (Python)
							</Typography>
							<input ref={fileInputRef} type="file" accept=".py,text/x-python,text/plain" class={styles.fileInput} onChange={handleFileChange}/>
							<Button
								variant="outlined"
								size="small"
								disabled={props.phase === 'finished' || submitStatus() === 'executing'}
								onClick={() => fileInputRef.click()}
							>
								ファイルから読み込む
							</Button>
						</Stack>
						<TextField
							label="提出コード"
							multiline
							minRows={10}
							value={currentCode()}
							onChange={(_event, value) => setCode(value)}
							disabled={props.phase === 'finished' || submitStatus() === 'executing'}
							class={styles.code}
							fullWidth
						/>
						<Show when={isCodeTooLarge()}>
							<Alert severity="error" sx={{my: 2}}>
								コードが長すぎます。提出できるコードは {MAX_CODE_SIZE} bytes までです。
							</Alert>
						</Show>
						<Show when={submitError()}>
							<Alert severity="error" sx={{my: 2}}>{submitError()}</Alert>
						</Show>
						<Show when={submitStatus() !== 'executing' && submission()} keyed>
							{(submissionData) => (
								<Switch>
									<Match when={submissionData.status === 'success'}>
										<Alert severity="success" sx={{my: 2}}>
											採点完了 - スコア: <strong>{submissionData.score}</strong>
											{' (公開ケース: '}{submissionData.publicScore}{') - '}
											<LinkUi
												href="#"
												underline="hover"
												onClick={(event) => {
													event.preventDefault();
													showSubmission(submissionData.id);
												}}
											>
												詳細と実行結果の再生
											</LinkUi>
										</Alert>
									</Match>
									<Match when={submissionData.status === 'invalid'}>
										<Alert severity="error" sx={{my: 2}}>
											提出は受け付けられませんでした - {submissionData.errorMessage}
										</Alert>
									</Match>
									<Match when={submissionData.status === 'error'}>
										<Alert severity="error" sx={{my: 2}}>
											採点中にエラーが発生しました
											{' - '}
											<LinkUi
												href="#"
												underline="hover"
												onClick={(event) => {
													event.preventDefault();
													showSubmission(submissionData.id);
												}}
											>
												詳細を見る
											</LinkUi>
										</Alert>
									</Match>
								</Switch>
							)}
						</Show>
						<Box sx={{mt: 2}}>
							<Switch>
								<Match when={props.phase === 'finished'}>
									<Button variant="contained" disabled size="large">
										競技は終了しました
									</Button>
								</Match>
								<Match when={submitStatus() === 'ready' && !workerStatus.isAvailable()}>
									<Button variant="contained" disabled size="large">
										提出停止中
									</Button>
								</Match>
								<Match when={submitStatus() === 'ready'}>
									<Button onClick={handleClickSubmit} variant="contained" size="large" disabled={isCodeTooLarge() || currentCode().length === 0}>
										送信
									</Button>
								</Match>
								<Match when={submitStatus() === 'executing'}>
									<Button variant="contained" disabled size="large">
										<CircularProgress color="secondary" sx={{color: 'inherit', width: '16px', height: '16px', mr: 1}}/>
										採点中
									</Button>
								</Match>
								<Match when={submitStatus() === 'throttled'}>
									<Button variant="contained" disabled size="large">
										<CircularProgress
											variant="determinate"
											value={(1 - throttleTime() / THROTTLE_DURATION) * 100}
											color="secondary"
											sx={{color: 'inherit', width: '16px', height: '16px', mr: 1}}
										/>
										待機中⋯⋯
									</Button>
								</Match>
							</Switch>
						</Box>
					</>
				);
			}}
		</Doc>
	);
};

const VisualizerTab = () => (
	<Stack gap={2}>
		<Alert severity="info">
			配布しているローカル採点器を <code>--trace result.json</code> オプション付きで実行し、出力された JSON ファイルを読み込むと、
			公開ケースのシミュレーション結果を再生できます。ファイルはブラウザ内で読み込むだけで、サーバーには送信されません。
			提出の実行結果は、提出一覧の各提出の詳細ページで再生できます。
		</Alert>
		<ControlVisualizer datasets={[]} allowUpload/>
	</Stack>
);

interface SubmissionTraceProps {
	gameId: string,
	submissionId: string,
}

// Rendered only when the user is permitted to read the trace
const SubmissionTrace = (props: SubmissionTraceProps) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);

	const traceRef = doc(db, 'games', props.gameId, 'submissionTraces', props.submissionId) as DocumentReference<ControlContestSubmissionTrace>;
	const traceData = useFirestore(traceRef);

	const datasets = createMemo(() => {
		const trace = traceData.data?.trace;
		if (!trace) {
			return null;
		}
		try {
			return [{name: 'この提出', file: parseControlTraceFile(JSON.parse(trace))}];
		} catch {
			return null;
		}
	});

	return (
		<Switch>
			<Match when={traceData.loading}>
				<CircularProgress size={24}/>
			</Match>
			<Match when={datasets()} keyed>
				{(items) => <ControlVisualizer datasets={items} allowUpload/>}
			</Match>
			<Match when>
				<Typography color="text.secondary">再生できる実行結果がありません。</Typography>
			</Match>
		</Switch>
	);
};

interface SubmissionsTabProps {
	submissions: Submissions,
	isRevealed: boolean,
}

const SubmissionsTab = (props: SubmissionsTabProps) => {
	const [searchParams, setSearchParams] = useSearchParams();

	const user = useUser();

	const handleClickSubmission = (submissionId: string, event: MouseEvent) => {
		event.preventDefault();
		setSearchParams({submissionId});
	};

	return (
		<Switch>
			<Match when={typeof searchParams.submissionId === 'string' && searchParams.submissionId} keyed>
				{(submissionId) => {
					const submission = createMemo(() => (
						props.submissions?.data?.find(({id}) => submissionId === id)
					));

					const isTraceVisible = createMemo(() => {
						const submissionData = submission();
						return submissionData !== undefined && (props.isRevealed || submissionData.userId === user()?.uid);
					});

					return (
						<div class={styles.submission}>
							<LinkUi
								href="#"
								underline="hover"
								onClick={(event) => {
									event.preventDefault();
									setSearchParams({submissionId: undefined});
								}}
							>
								提出一覧に戻る
							</LinkUi>
							<Show when={submission()} keyed fallback={<Typography sx={{my: 2}}>提出が見つかりません。</Typography>}>
								{(submissionData) => (
									<>
										<Typography variant="h4" component="h2" my={1}>Author</Typography>
										<Username userId={submissionData.userId}/>
										<Typography variant="h4" component="h2" my={1}>Date</Typography>
										<p>{dayjs(submissionData.createdAt?.toDate()).format('YYYY-MM-DD HH:mm:ss')}</p>
										<Typography variant="h4" component="h2" my={1}>Status</Typography>
										<p>{submissionData.status}</p>
										<Typography variant="h4" component="h2" my={1}>Score</Typography>
										<p>
											<strong>{submissionData.score ?? '-'}</strong>
											<Show when={submissionData.hiddenSummary} keyed>
												{(summary) => (
													<Show when={summary.count > 0}>
														{` (非公開ケース ${summary.count} 件の合計`}
														{summary.failedCount > 0 ? `、うち ${summary.failedCount} 件で失敗` : ''}
														)
													</Show>
												)}
											</Show>
										</p>
										<Show when={submissionData.errorMessage}>
											<Typography variant="h4" component="h2" my={1}>Error</Typography>
											<pre class={styles.output}>{submissionData.errorMessage}</pre>
										</Show>
										<Typography variant="h4" component="h2" my={1}>
											公開ケース
											<Show when={submissionData.publicScore !== null}>
												{` (合計 ${submissionData.publicScore})`}
											</Show>
										</Typography>
										<TableContainer component={Paper}>
											<Table size="small">
												<TableHead>
													<TableRow>
														<TableCell>Name</TableCell>
														<TableCell align="right">Score</TableCell>
														<TableCell>Result</TableCell>
														<TableCell align="right">Time</TableCell>
														<TableCell>Stderr</TableCell>
													</TableRow>
												</TableHead>
												<TableBody>
													<For each={submissionData.testcases}>
														{(testcase) => (
															<TableRow>
																<TableCell>{testcase.name}</TableCell>
																<TableCell align="right"><strong>{testcase.score ?? '-'}</strong></TableCell>
																<TableCell>{testcase.failed ? `失敗: ${testcase.error ?? ''}` : '完走'}</TableCell>
																<TableCell align="right">{testcase.duration === null ? '-' : `${testcase.duration}ms`}</TableCell>
																<TableCell>
																	<pre class={styles.output}>{testcase.stderr}</pre>
																</TableCell>
															</TableRow>
														)}
													</For>
												</TableBody>
											</Table>
										</TableContainer>
										<Show
											when={isTraceVisible()}
											fallback={<p>他の参加者の提出コードと実行結果は、競技終了後に公開されます。</p>}
										>
											<Typography variant="h4" component="h2" my={1}>実行結果の再生</Typography>
											<SubmissionTrace gameId={searchParams.gameId as string} submissionId={submissionId}/>
											<Typography variant="h4" component="h2" my={1}>Code</Typography>
											<pre class={styles.codeView}>{submissionData.code}</pre>
										</Show>
									</>
								)}
							</Show>
						</div>
					);
				}}
			</Match>
			<Match when>
				<TableContainer component={Paper}>
					<Table size="small">
						<TableHead>
							<TableRow>
								<TableCell>User</TableCell>
								<TableCell align="right">Score</TableCell>
								<TableCell align="right">公開ケース</TableCell>
								<TableCell align="right">Status</TableCell>
								<TableCell align="right">Date</TableCell>
							</TableRow>
						</TableHead>
						<TableBody>
							<Collection data={props.submissions}>
								{(submission) => (
									<TableRow sx={submission.userId === user()?.uid ? {backgroundColor: blue[50]} : {}}>
										<TableCell><Username userId={submission.userId}/></TableCell>
										<TableCell align="right"><strong>{submission.score ?? '-'}</strong></TableCell>
										<TableCell align="right">{submission.publicScore ?? '-'}</TableCell>
										<TableCell align="right">{submission.status}</TableCell>
										<TableCell align="right">
											<LinkUi
												href="#"
												underline="hover"
												class={styles.date}
												onClick={(event) => handleClickSubmission(submission.id, event)}
											>
												{dayjs(submission.createdAt?.toDate()).format('YYYY-MM-DD HH:mm:ss')}
											</LinkUi>
										</TableCell>
									</TableRow>
								)}
							</Collection>
						</TableBody>
					</Table>
				</TableContainer>
			</Match>
		</Switch>
	);
};

const RankingTab = () => {
	const [searchParams] = useSearchParams();
	const gameId = searchParams.gameId;

	const app = useFirebaseApp();
	const db = getFirestore(app);

	const user = useUser();

	const rankingRef = collection(db, `games/${gameId}/ranking`) as CollectionReference<ControlContestRanking>;
	const rankingDocs = useFirestore(query(rankingRef, orderBy('score', 'desc'), orderBy('createdAt', 'asc')));

	return (
		<TableContainer component={Paper}>
			<Table>
				<TableHead>
					<TableRow>
						<TableCell>#</TableCell>
						<TableCell>User</TableCell>
						<TableCell align="right">Score</TableCell>
						<TableCell align="right">Date</TableCell>
					</TableRow>
				</TableHead>
				<TableBody>
					<ArenaRankingRows gameId={String(gameId)} data={rankingDocs} columns={4}>
						{(row) => {
							const isMe = () => user()?.uid === row.userId;

							return (
								<TableRow sx={isMe() ? {backgroundColor: blue[50]} : {}}>
									<TableCell>{row.rank ?? '—'}</TableCell>
									<TableCell>
										<Stack direction="row" alignItems="center" gap={1}>
											<Username userId={row.userId}/>
											<Show when={row.rank === null}>
												<PostFreezeChip/>
											</Show>
										</Stack>
									</TableCell>
									<TableCell align="right"><strong>{row.ranking?.score ?? row.frozenScore?.rawScore ?? '—'}</strong></TableCell>
									<TableCell align="right">
										<span class={styles.date}>
											{dayjs(row.ranking?.createdAt.toDate() ?? row.frozenScore?.tiebreakScore).format('YYYY-MM-DD HH:mm:ss')}
										</span>
									</TableCell>
								</TableRow>
							);
						}}
					</ArenaRankingRows>
				</TableBody>
			</Table>
		</TableContainer>
	);
};

const TABS = new Set(['main', 'visualizer', 'submissions', 'ranking']);

const ControlContest = () => {
	const [searchParams, setSearchParams] = useSearchParams();
	if (typeof searchParams.gameId !== 'string') {
		throw new PageNotFoundError();
	}

	const gameId = searchParams.gameId;

	const app = useFirebaseApp();
	const db = getFirestore(app);

	const user = useUser();
	const [submissions, setSubmissions] = createSignal<Submissions>(null);

	const gameRef = doc(db, 'games', gameId) as DocumentReference<Game>;
	const gameData = useFirestore(gameRef);

	const [now, setNow] = createSignal(Date.now());
	const timer = setInterval(() => setNow(Date.now()), 1000);
	onCleanup(() => clearInterval(timer));

	// Games with `duration` are played in per-participant runs. The others are open to everyone until `endAt`.
	const usesParticipation = createMemo(() => typeof gameData.data?.duration === 'number');
	const participation = useParticipation(() => gameId, () => gameData.data ?? undefined);

	const [athlonData, setAthlonData] = createSignal<UseFireStoreReturn<Athlon | null | undefined> | null>(null);
	const athlonPath = createMemo(() => gameData.data?.athlon.path);
	createEffect(() => {
		const path = athlonPath();
		if (path) {
			setAthlonData(useFirestore(doc(db, path) as DocumentReference<Athlon>));
		}
	});

	const published = createMemo(() => (gameData.data ? isGamePublished(gameData.data, now()) : false));
	const isAdmin = createMemo(() => {
		const uid = user()?.uid;
		return uid !== undefined && (gameData.data?.admins ?? []).includes(uid);
	});
	const isGameEnded = createMemo(() => {
		const endAt = gameData.data?.endAt;
		return endAt ? endAt.toMillis() <= now() : false;
	});

	// Whether the codes and traces submitted by the others can be read (must agree with firestore.rules)
	const isRevealed = createMemo(() => {
		const game = gameData.data;
		const athlon = athlonData()?.data;
		if (!game || !athlon) {
			return false;
		}
		const revealTime = getSubmissionRevealTime(game, athlon);
		return revealTime !== null && revealTime <= now();
	});

	const phase = createMemo<Phase>(() => {
		if (!gameData.data) {
			return 'loading';
		}
		if (!published() && !isAdmin()) {
			return 'waiting';
		}
		if (!usesParticipation()) {
			return isGameEnded() ? 'finished' : 'playing';
		}
		if (participation.loading()) {
			return 'loading';
		}
		if (participation.isFinished() || isGameEnded()) {
			return 'finished';
		}
		return participation.isStarted() ? 'playing' : 'ready';
	});

	// The problem stays hidden until the participant starts their run
	const isProblemVisible = createMemo(() => !usesParticipation() || participation.isStarted());

	createEffect(() => {
		const uid = user()?.uid;
		if (!uid || phase() === 'loading' || phase() === 'waiting') {
			return;
		}
		const submissionsRef = collection(gameRef, 'submissions') as CollectionReference<ControlContestSubmission>;
		setSubmissions(useFirestore(
			isRevealed()
				? query(submissionsRef, orderBy('createdAt', 'desc'))
				: query(submissionsRef, where('userId', '==', uid), orderBy('createdAt', 'desc')),
		));
	});

	createEffect(() => {
		const submissionsData = submissions();
		const uid = user()?.uid;
		if (submissionsData && Array.isArray(submissionsData.data)) {
			const scores = submissionsData.data
				.filter(({status, userId}) => status === 'success' && userId === uid)
				.map(({score}) => score)
				.filter((score) => typeof score === 'number');
			setHeaderText(scores.length === 0 ? 'スコア: -' : `スコア: ${Math.max(...scores)}`);
		}
	});

	createEffect(() => {
		const tab = Array.isArray(searchParams.tab) ? searchParams.tab[0] : searchParams.tab;
		if (!TABS.has(tab ?? '')) {
			setSearchParams({tab: 'main'});
		}
	});

	createEffect(() => {
		if (gameData.loading) {
			return;
		}

		if (!gameData.data || gameData.error) {
			throw new PageNotFoundError();
		}

		if (gameData.data.rule.path !== 'gameRules/control-contest') {
			throw new PageNotFoundError();
		}
	});

	const tabButton = (tab: string, label: string) => (
		<Button
			variant={searchParams.tab === tab ? 'contained' : 'outlined'}
			onClick={() => setSearchParams({tab, submissionId: undefined})}
		>
			{label}
		</Button>
	);

	return (
		<Switch>
			<Match when={phase() === 'waiting'}>
				<Typography
					variant="h3"
					component="p"
					textAlign="center"
					py={6}
				>
					競技開始までしばらくお待ち下さい。
				</Typography>
			</Match>
			<Match when={phase() === 'ready' || phase() === 'playing' || phase() === 'finished'}>
				<main>
					<Container maxWidth="lg" sx={{py: 3}}>
						<Show when={!published() && isAdmin()}>
							<Alert severity="warning" sx={{mb: 2}}>
								この競技はまだ公開されていません。管理者としてプレビューしています。
							</Alert>
						</Show>
						<Alert severity="info">
							外乱を受ける物体を、観測値だけを頼りに制御する Python プログラムを提出してください。
							非公開ケースでの合計スコアが最も高い提出が、あなたの記録になります。
						</Alert>
						<Show when={phase() !== 'finished'}>
							<WorkerStatusAlert/>
						</Show>
						<Show when={usesParticipation() && !(isGameEnded() && !participation.isStarted()) && gameData.data}>
							{(game) => <ParticipationGate game={game()} participation={participation}/>}
						</Show>
						<Box textAlign="center" my={1}>
							<ButtonGroup variant="outlined" size="large">
								{tabButton('main', '問題')}
								{tabButton('visualizer', 'ビジュアライザ')}
								<Button
									variant={searchParams.tab === 'submissions' ? 'contained' : 'outlined'}
									onClick={() => setSearchParams({tab: 'submissions'})}
								>
									提出一覧
								</Button>
								{tabButton('ranking', 'ランキング')}
							</ButtonGroup>
						</Box>
						<Switch>
							<Match when={searchParams.tab === 'main'}>
								<Show
									when={isProblemVisible()}
									fallback={
										<Typography textAlign="center" py={6}>
											{phase() === 'finished' ? '競技は終了しました。' : '問題は競技を開始すると表示されます。'}
										</Typography>
									}
								>
									<MainTab submissions={submissions()} phase={phase()}/>
								</Show>
							</Match>
							<Match when={searchParams.tab === 'visualizer'}>
								<VisualizerTab/>
							</Match>
							<Match when={searchParams.tab === 'submissions'}>
								<SubmissionsTab submissions={submissions()} isRevealed={isRevealed()}/>
							</Match>
							<Match when={searchParams.tab === 'ranking'}>
								<RankingTab/>
							</Match>
						</Switch>
					</Container>
				</main>
			</Match>
		</Switch>
	);
};

export default ControlContest;
