import {A, useSearchParams} from '@solidjs/router';
import {Alert, Box, Button, ButtonGroup, CircularProgress, Container, Link as LinkUi, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography} from '@suid/material';
import {blue} from '@suid/material/colors';
import dayjs from 'dayjs';
import {addDoc, collection, CollectionReference, doc, DocumentReference, getFirestore, orderBy, query, serverTimestamp, where} from 'firebase/firestore';
import {getStorage, ref} from 'firebase/storage';
import {useDownloadURL, useFirebaseApp, useFirestore} from 'solid-firebase';
import {createEffect, createMemo, createSignal, For, Match, onCleanup, Show, Switch} from 'solid-js';
import {useUser} from '../arenas';
import styles from './reversing-diff.module.css';
import {getSubmissionRevealTime, isGamePublished} from '~/../lib/advent';
import ArenaRankingRows from '~/components/ArenaRankingRows';
import Collection from '~/components/Collection';
import Doc from '~/components/Doc';
import MarkdownWithMath from '~/components/MarkdownWithMath';
import ParticipationGate from '~/components/ParticipationGate';
import PostFreezeChip from '~/components/PostFreezeChip';
import Username from '~/components/Username';
import WorkerStatusAlert from '~/components/WorkerStatusAlert';
import PageNotFoundError from '~/lib/PageNotFoundError';
import {setHeaderText} from '~/lib/arenaHeader';
import {Athlon, DiffConfiguration, Game, ReversingDiffRanking, ReversingDiffSubmission, UseFireStoreReturn} from '~/lib/schema';
import useParticipation from '~/lib/useParticipation';
import useWorkerStatus from '~/lib/useWorkerStatus';

const DEFAULT_CPP_CODE = `
#include <iostream>
int main() {
  std::cout << "Hello, World!" << std::endl;
  return 0;
}
`.trim();

const DEFAULT_PYTHON_CODE = `
print('Hello, World!')
`.trim();

// 'ready': published, but the participant has not started their own run yet (only for games with `duration`)
type Phase = 'loading' | 'waiting' | 'ready' | 'playing' | 'finished';

interface MainTabProps {
	submissions: UseFireStoreReturn<ReversingDiffSubmission[] | null | undefined> | null,
	phase: Phase,
}

const MainTab = (props: MainTabProps) => {
	const [searchParams, setSearchParams] = useSearchParams();

	const gameId = Array.isArray(searchParams.gameId) ? searchParams.gameId[0] : searchParams.gameId;

	const app = useFirebaseApp();
	const db = getFirestore(app);
	const storage = getStorage(app);

	const user = useUser();

	const gameRef = doc(db, 'games', gameId ?? '') as DocumentReference<Game>;
	const gameData = useFirestore(gameRef);

	const [code, setCode] = createSignal<string | null>(null);
	const [submitError, setSubmitError] = createSignal<string | null>(null);
	const workerStatus = useWorkerStatus();
	const [submitStatus, setSubmitStatus] = createSignal<'ready' | 'executing' | 'throttled'>('ready');
	const [submission, setSubmission] = createSignal<UseFireStoreReturn<ReversingDiffSubmission | null | undefined> | null>(null);
	const [lastSubmissionTime, setLastSubmissionTime] = createSignal<number | null>(null);
	const [throttleTime, setThrottleTime] = createSignal<number>(0);

	const handleClickSubmit = async () => {
		const userData = user();
		if (!gameData.data || !userData?.uid) {
			return;
		}

		setSubmission(null);
		setSubmitError(null);
		setSubmitStatus('executing');

		let codeData = code();
		if (codeData === null) {
			const language = (gameData.data.configuration as DiffConfiguration).language;
			if (language === 'cpp') {
				codeData = DEFAULT_CPP_CODE;
			} else if (language === 'python') {
				codeData = DEFAULT_PYTHON_CODE;
			}
			if (codeData === null) {
				return;
			}
		}

		try {
			const submissionRef = await addDoc(
				collection(gameRef, 'submissions') as CollectionReference<ReversingDiffSubmission>,
				{
					athlon: gameData.data.athlon,
					userId: userData.uid,
					status: 'pending',
					language: 'cpp',
					code: codeData,
					stdout: null,
					stderr: null,
					duration: null,
					score: null,
					createdAt: serverTimestamp(),
					executedAt: null,
				},
			);

			setLastSubmissionTime(Date.now());
			setSubmission(useFirestore(submissionRef));
		} catch (error) {
			// e.g. rejected by the rules because the time is up
			setSubmitError(`送信に失敗しました: ${error}`);
			setSubmitStatus('ready');
		}
	};

	createEffect(() => {
		const submissionDoc = submission();
		if (submitStatus() === 'executing') {
			const status = submissionDoc?.data?.status;
			if (status === 'success' || status === 'error' || status === 'invalid') {
				setSubmitStatus('throttled');
			}
		}
	});

	const intervalId = setInterval(() => {
		const lastSubmissionTimeData = lastSubmissionTime();
		if (lastSubmissionTimeData === null) {
			setThrottleTime(0);
			return;
		}

		const newThrottleTime = Math.max(0, 30000 - (Date.now() - lastSubmissionTimeData));
		setThrottleTime(newThrottleTime);
		if (newThrottleTime === 0 && submitStatus() === 'throttled') {
			setSubmitStatus('ready');
		}
	}, 1000);
	onCleanup(() => {
		clearInterval(intervalId);
	});

	createEffect(() => {
		const submissionsData = props.submissions;
		const userData = user();
		if (submissionsData && Array.isArray(submissionsData.data)) {
			const successSubmissions = submissionsData.data.filter(({status, userId}) => (
				status === 'success' && userId === userData?.uid
			));
			if (successSubmissions.length === 0) {
				setHeaderText('スコア: -');
			} else {
				const minScore = Math.min(...successSubmissions.map(({score}) => score!));
				setHeaderText(`スコア: ${minScore}`);
			}
		}
	});

	return (
		<Doc data={gameData}>
			{(game) => {
				const config = game.configuration as DiffConfiguration;

				const defaultCode = (() => {
					switch (config.language) {
						case 'cpp':
							return DEFAULT_CPP_CODE;
						case 'python':
							return DEFAULT_PYTHON_CODE;
						default:
							return '';
					}
				})();

				return (
					<>
						<Typography variant="body1">
							<MarkdownWithMath content={config.rule}/>
						</Typography>
						<Stack gap={2} direction="row" flexWrap="wrap">
							<For each={config.files}>
								{(file) => {
									const urlData = useDownloadURL(ref(storage, `assets/reversing-diff/${file.filename}`));

									return (
										<Show when={urlData.latest} keyed>
											{(url) => (
												<Button
													variant={file.isMain ? 'contained' : 'outlined'}
													size="large"
													component={A}
													href={url}
													color="secondary"
												>
													{file.label}をダウンロードする
												</Button>
											)}
										</Show>
									);
								}}
							</For>
						</Stack>
						<TextField
							label="提出コード"
							multiline
							minRows={4}
							value={code() === null ? defaultCode : code()}
							onChange={(_event, value) => setCode(value)}
							disabled={props.phase === 'finished' || submitStatus() === 'executing'}
							// @ts-expect-error: type error
							sx={{
								mt: 5,
								mb: 2,
								width: '100%',
								'& textarea': {
									'font-family': 'monospace',
									'line-height': '1em',
								},
							}}
						/>
						<Show when={submitStatus() !== 'executing' && submission() !== null}>
							<Doc data={submission()}>
								{(submissionData) => (
									<Switch>
										<Match when={submissionData.status === 'invalid'}>
											<Alert severity="error" sx={{my: 2}}>
												提出は受け付けられませんでした - {submissionData.errorMessage}
											</Alert>
										</Match>
										<Match when={submissionData.status === 'success'}>
											<Alert severity="info" sx={{my: 2}}>
												提出成功 - Diffスコア: {submissionData.score}
											</Alert>
										</Match>
										<Match when={submissionData.status === 'error'}>
											<Alert severity="error" sx={{my: 2}}>
												提出失敗
												{' - '}
												<LinkUi
													href="#"
													underline="hover"
													onClick={() => setSearchParams({tab: 'submissions', submissionId: submissionData.id})}
												>
													詳細を見る
												</LinkUi>
											</Alert>
										</Match>
									</Switch>
								)}
							</Doc>
						</Show>
						<Show when={submitError()}>
							<Alert severity="error" sx={{my: 2}}>{submitError()}</Alert>
						</Show>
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
								<Button onClick={handleClickSubmit} variant="contained" size="large">
									送信
								</Button>
							</Match>
							<Match when={submitStatus() === 'executing'}>
								<Button variant="contained" disabled size="large">
									<CircularProgress color="secondary" sx={{color: 'inherit', width: '16px', height: '16px', mr: 1}}/>
									実行中
								</Button>
							</Match>
							<Match when={submitStatus() === 'throttled'}>
								<Button variant="contained" disabled size="large">
									<CircularProgress variant="determinate" value={(1 - throttleTime() / 30000) * 100} color="secondary" sx={{color: 'inherit', width: '16px', height: '16px', mr: 1}}/>
									待機中⋯⋯
								</Button>
							</Match>
						</Switch>
					</>
				);
			}}
		</Doc>
	);
};

interface SubmissionsTabProps {
	submissions: UseFireStoreReturn<ReversingDiffSubmission[] | null | undefined> | null,
}

const SubmissionsTab = (props: SubmissionsTabProps) => {
	const [searchParams, setSearchParams] = useSearchParams();

	const handleClickSubmission = (submissionId: string, event: MouseEvent) => {
		event.preventDefault();
		setSearchParams({submissionId});
	};

	return (
		<Switch>
			<Match when={searchParams.submissionId} keyed>
				{(submissionId) => {
					const submission = createMemo(() => (
						props.submissions?.data?.find(({id}) => submissionId === id)
					));

					return (
						<div class={styles.submission}>
							<LinkUi
								href="#"
								underline="hover"
								onClick={() => setSearchParams({submissionId: undefined})}
							>
								提出一覧に戻る
							</LinkUi>
							<Typography variant="h4" component="h2" my={1}>Author</Typography>
							<Show when={submission()} keyed>
								{({userId}) => (
									<Username userId={userId}/>
								)}
							</Show>
							<Typography variant="h4" component="h2" my={1}>Date</Typography>
							<Show when={submission()} keyed>
								{({createdAt}) => (
									<p>{dayjs(createdAt.toDate()).format('YYYY-MM-DD HH:mm:ss')}</p>
								)}
							</Show>
							<Typography variant="h4" component="h2" my={1}>Execution Time</Typography>
							<p>{submission()?.duration}ms</p>
							<Typography variant="h4" component="h2" my={1}>Score</Typography>
							<p>{submission()?.score ?? '-'}</p>
							<Typography variant="h4" component="h2" my={1}>Code</Typography>
							<pre>{submission()?.code}</pre>
							<Show when={submission()?.errorMessage}>
								<Typography variant="h4" component="h2" my={1}>Validation Message</Typography>
								<pre>{submission()?.errorMessage}</pre>
							</Show>
							<Show when={submission()?.stderr}>
								<Typography variant="h4" component="h2" my={1}>Error</Typography>
								<pre>{submission()?.stderr}</pre>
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
								<TableCell align="right">Status</TableCell>
								<TableCell align="right">Date</TableCell>
							</TableRow>
						</TableHead>
						<TableBody>
							<Collection data={props.submissions}>
								{(submission) => (
									<TableRow>
										<TableCell><Username userId={submission.userId}/></TableCell>
										<TableCell align="right"><strong>{submission.score ?? '-'}</strong></TableCell>
										<TableCell align="right">{submission.status}</TableCell>
										<TableCell align="right">
											<LinkUi
												href="#"
												underline="hover"
												sx={{display: 'inline-box', whiteSpace: 'pre'}}
												onClick={(event) => handleClickSubmission(submission.id, event)}
											>
												{dayjs(submission.createdAt.toDate()).format('YYYY-MM-DD HH:mm:ss')}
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

	const rankingRef = collection(db, `games/${gameId}/ranking`) as CollectionReference<ReversingDiffRanking>;
	const rankingDocs = useFirestore(query(rankingRef, orderBy('score', 'asc'), orderBy('createdAt', 'asc')));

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
									<TableCell align="right"><strong>{row.ranking?.score ?? '—'}</strong></TableCell>
									<TableCell align="right">
										<Box component="span" sx={{display: 'inline-box', whiteSpace: 'pre'}}>
											{dayjs(row.ranking?.createdAt.toDate() ?? row.frozenScore?.tiebreakScore).format('YYYY-MM-DD HH:mm:ss')}
										</Box>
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

const ReversingDiff = () => {
	const [searchParams, setSearchParams] = useSearchParams();
	if (typeof searchParams.gameId !== 'string') {
		throw new PageNotFoundError();
	}

	const gameId = searchParams.gameId;

	const app = useFirebaseApp();
	const db = getFirestore(app);

	const user = useUser();
	const [submissions, setSubmissions] = createSignal<UseFireStoreReturn<ReversingDiffSubmission[] | null | undefined> | null>(null);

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

	// Whether the codes submitted by the others can be read (must agree with firestore.rules)
	const isRevealed = createMemo(() => {
		if (!usesParticipation()) {
			return published() && isGameEnded();
		}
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
		if (!usesParticipation()) {
			if (!published()) {
				return 'waiting';
			}
			return isGameEnded() ? 'finished' : 'playing';
		}
		if (!published() && !isAdmin()) {
			return 'waiting';
		}
		if (participation.loading()) {
			return 'loading';
		}
		if (participation.isFinished() || isGameEnded()) {
			return 'finished';
		}
		return participation.isStarted() ? 'playing' : 'ready';
	});

	// The problem (rule and target files) stays hidden until the participant starts their run
	const isProblemVisible = createMemo(() => !usesParticipation() || participation.isStarted());

	createEffect(() => {
		const uid = user()?.uid;
		if (!uid || phase() === 'loading' || phase() === 'waiting') {
			return;
		}
		const submissionsRef = collection(gameRef, 'submissions') as CollectionReference<ReversingDiffSubmission>;
		setSubmissions(useFirestore(
			isRevealed()
				? query(submissionsRef, orderBy('createdAt', 'desc'))
				: query(submissionsRef, where('userId', '==', uid), orderBy('createdAt', 'desc')),
		));
	});

	createEffect(() => {
		const tab = Array.isArray(searchParams.tab) ? searchParams.tab[0] : searchParams.tab;
		if (!(['main', 'submissions', 'ranking'] as (string | undefined)[]).includes(tab)) {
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

		if (gameData.data.rule.path !== 'gameRules/reversing-diff') {
			throw new PageNotFoundError();
		}
	});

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
				<main class={styles.app}>
					<Container maxWidth="lg" sx={{py: 3}}>
						<Show when={!published() && isAdmin()}>
							<Alert severity="warning" sx={{mb: 2}}>
								この競技はまだ公開されていません。管理者としてプレビューしています。
							</Alert>
						</Show>
						<Alert severity="info">
							与えられた実行ファイルを解析し、これになるべく近いファイルにビルドされるようなソースコードを提出してください。
						</Alert>
						<Show when={phase() !== 'finished'}>
							<WorkerStatusAlert/>
						</Show>
						<Show when={usesParticipation() && !(isGameEnded() && !participation.isStarted()) && gameData.data}>
							{(game) => <ParticipationGate game={game()} participation={participation}/>}
						</Show>
						<Box textAlign="center" my={1}>
							<ButtonGroup variant="outlined" size="large">
								<Button
									variant={searchParams.tab === 'main' ? 'contained' : 'outlined'}
									onClick={() => setSearchParams({tab: 'main', submissionId: undefined})}
								>
									問題
								</Button>
								<Button
									variant={searchParams.tab === 'submissions' ? 'contained' : 'outlined'}
									onClick={() => setSearchParams({tab: 'submissions'})}
								>
									提出一覧
								</Button>
								<Button
									variant={searchParams.tab === 'ranking' ? 'contained' : 'outlined'}
									onClick={() => setSearchParams({tab: 'ranking', submissionId: undefined})}
								>
									ランキング
								</Button>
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
							<Match when={searchParams.tab === 'submissions'}>
								<SubmissionsTab submissions={submissions()}/>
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

export default ReversingDiff;
