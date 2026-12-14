import {useSearchParams} from '@solidjs/router';
import {Alert, Button, Chip, Link, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography} from '@suid/material';
import dayjs from 'dayjs';
import {getAuth} from 'firebase/auth';
import {doc, DocumentReference, getFirestore, serverTimestamp, setDoc} from 'firebase/firestore';
import {useAuth, useFirebaseApp, useFirestore} from 'solid-firebase';
import {createEffect, createMemo, createSignal, For, onCleanup, Show} from 'solid-js';
import styles from './atcoder.module.css';
import {isGamePublished} from '~/../lib/advent';
import {
	calculateAtcoderVirtualScore,
	fetchAtcoderSubmissions,
	filterVirtualSubmissions,
	getAtcoderProblemUrl,
	getAtcoderSubmissionUrl,
	isValidAtcoderUserId,
} from '~/../lib/atcoderVirtual';
import type {AtcoderSubmission} from '~/../lib/atcoderVirtual';
import Doc from '~/components/Doc';
import PageNotFoundError from '~/lib/PageNotFoundError';
import {setArenaTitle, setHeaderText} from '~/lib/arenaHeader';
import type {AtcoderVirtualConfiguration, AtcoderVirtualParticipation, Game, Score, UseFireStoreReturn} from '~/lib/schema';

/** Cooldown of the refresh button, to reduce the load on the AtCoder Problems API */
const REFRESH_COOLDOWN_MS = 10 * 1000;

const formatDuration = (totalSeconds: number) => {
	const hours = Math.floor(totalSeconds / 3600);
	const minutes = Math.floor((totalSeconds % 3600) / 60);
	const seconds = totalSeconds % 60;
	const pad = (n: number) => n.toString().padStart(2, '0');
	return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
};

const resultColor = (result: string) => {
	if (result === 'AC') {
		return 'success';
	}
	if (result === 'CE' || result === 'WJ' || result === 'WR' || (/^\d+\/\d+$/).test(result)) {
		return 'default';
	}
	return 'warning';
};

const formatTime = (millis: number) => dayjs(millis).format('YYYY/MM/DD HH:mm:ss');

interface VirtualContestProps {
	game: Game,
	gameId: string,
	uid: string,
	atcoderUserId: string,
	startedAt: number,
	now: number,
	scoreData: UseFireStoreReturn<Score | null | undefined> | null,
}

const VirtualContest = (props: VirtualContestProps) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);

	const config = createMemo(() => props.game.configuration as AtcoderVirtualConfiguration);
	const problems = createMemo(() => config().problems ?? []);
	const wrongPenaltySeconds = createMemo(() => config().wrongPenaltySeconds ?? 0);

	const startSecond = createMemo(() => Math.floor(props.startedAt / 1000));
	const endSecond = createMemo(() => startSecond() + config().durationSeconds);
	const timeRange = createMemo(() => ({startSecond: startSecond(), endSecond: endSecond()}));
	const remainingSeconds = createMemo(() => Math.max(0, endSecond() - Math.floor(props.now / 1000)));
	const isTimeUp = createMemo(() => remainingSeconds() <= 0);

	const [submissions, setSubmissions] = createSignal<AtcoderSubmission[] | null>(null);
	const [fetchedAt, setFetchedAt] = createSignal<number | null>(null);
	const [isFetching, setIsFetching] = createSignal(false);
	const [fetchError, setFetchError] = createSignal<string | null>(null);

	const [isRegistering, setIsRegistering] = createSignal(false);
	const [registerError, setRegisterError] = createSignal<string | null>(null);

	const refresh = async () => {
		if (isFetching()) {
			return;
		}
		setIsFetching(true);
		setFetchError(null);
		try {
			const items = await fetchAtcoderSubmissions(props.atcoderUserId, startSecond(), endSecond());
			setSubmissions(items);
			setFetchedAt(Date.now());
		} catch (error) {
			setFetchError(`提出状況を取得できませんでした: ${String(error)}`);
		} finally {
			setIsFetching(false);
		}
	};

	// Fetch only once when the page is opened (AtCoder Problems lags behind AtCoder, so the participant refreshes manually afterwards)
	refresh();

	const canRefresh = createMemo(() => {
		const lastFetchedAt = fetchedAt();
		return !isFetching() && (lastFetchedAt === null || props.now - lastFetchedAt >= REFRESH_COOLDOWN_MS);
	});

	const score = createMemo(() => {
		const items = submissions();
		if (items === null) {
			return null;
		}
		return calculateAtcoderVirtualScore(config(), items, timeRange());
	});

	const virtualSubmissions = createMemo(() => filterVirtualSubmissions(config(), submissions() ?? [], timeRange()));

	const problemOf = (problemId: string) => problems().find((problem) => problem.problemId === problemId);

	const storedScore = createMemo(() => props.scoreData?.data ?? null);
	const isRegistered = createMemo(() => {
		const current = score();
		const stored = storedScore();
		return current !== null && stored !== null && stored.rawScore === current.rawScore && stored.tiebreakScore === current.tiebreakScore;
	});

	const handleRegister = async () => {
		const current = score();
		if (current === null || !isTimeUp()) {
			return;
		}
		const stored = storedScore();
		const message = stored === null
			? `得点 ${current.rawScore} 点、最終正解時間 ${formatDuration(current.tiebreakScore)} でスコアを登録します。よろしいですか？`
			: `登録済みのスコア (${stored.rawScore} 点) を、得点 ${current.rawScore} 点、最終正解時間 ${formatDuration(current.tiebreakScore)} で上書きします。よろしいですか？`;
		if (!confirm(message)) {
			return;
		}
		setIsRegistering(true);
		setRegisterError(null);
		try {
			await setDoc(doc(db, 'games', props.gameId, 'scores', props.uid) as DocumentReference<Score>, {
				athlon: props.game.athlon,
				rawScore: current.rawScore,
				tiebreakScore: current.tiebreakScore,
				user: props.uid,
			});
		} catch (error) {
			setRegisterError(`スコアを登録できませんでした: ${String(error)}`);
		} finally {
			setIsRegistering(false);
		}
	};

	createEffect(() => {
		setHeaderText(isTimeUp() ? '終了' : `残り ${formatDuration(remainingSeconds())}`);
	});
	onCleanup(() => setHeaderText(''));

	return (
		<Stack spacing={3}>
			<Paper class={styles.status}>
				<Typography variant="body2">AtCoder ID: <strong>{props.atcoderUserId}</strong></Typography>
				<Typography variant="body2">
					開始: {formatTime(props.startedAt)} / 終了: {formatTime(endSecond() * 1000)}
				</Typography>
				<Typography class={styles.remaining} component="div">
					{isTimeUp() ? '競技終了' : `残り ${formatDuration(remainingSeconds())}`}
				</Typography>
			</Paper>

			<Stack spacing={1}>
				<Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap">
					<Button variant="contained" onClick={refresh} disabled={!canRefresh()}>
						{isFetching() ? '取得中…' : '提出状況を更新'}
					</Button>
					<Show when={fetchedAt()}>
						{(at) => <Typography variant="body2">最終更新: {formatTime(at())}</Typography>}
					</Show>
				</Stack>
				<Typography variant="caption">
					提出状況は AtCoder Problems から取得しています。AtCoder に提出してから反映されるまで、数分から数十分ほどかかることがあります。
					制限時間内 (終了時刻より前) の提出だけが集計され、制限時間が過ぎてからも更新できます。
				</Typography>
				<Show when={fetchError()}>
					<Alert severity="error">{fetchError()}</Alert>
				</Show>
			</Stack>

			<Stack spacing={1}>
				<Typography variant="h5" component="h2">問題</Typography>
				<TableContainer component={Paper}>
					<Table size="small">
						<TableHead>
							<TableRow>
								<TableCell>問題</TableCell>
								<TableCell align="right">配点</TableCell>
								<TableCell align="center">結果</TableCell>
							</TableRow>
						</TableHead>
						<TableBody>
							<For each={problems()}>
								{(problem) => {
									const result = () => score()?.results.get(problem.problemId);
									const acceptedAt = () => result()?.acceptedAt ?? null;
									return (
										<TableRow class={acceptedAt() === null ? '' : styles.accepted}>
											<TableCell>
												<Link href={getAtcoderProblemUrl(problem)} target="_blank" rel="noopener noreferrer">
													{problem.label}. {problem.title}
												</Link>
											</TableCell>
											<TableCell align="right">{problem.score}</TableCell>
											<TableCell align="center">
												<Show
													when={acceptedAt()}
													fallback={
														<Show when={(result()?.wrongCount ?? 0) > 0}>
															<Typography variant="body2" color="error">({result()?.wrongCount})</Typography>
														</Show>
													}
												>
													{(at) => (
														<>
															<Typography variant="body2" color="success.main" fontWeight="bold">
																{formatDuration(at() - startSecond())}
															</Typography>
															<Show when={(result()?.wrongCount ?? 0) > 0}>
																<Typography variant="caption" color="error">({result()?.wrongCount})</Typography>
															</Show>
														</>
													)}
												</Show>
												<Show when={(result()?.pendingCount ?? 0) > 0}>
													<Chip size="small" label="ジャッジ中"/>
												</Show>
											</TableCell>
										</TableRow>
									);
								}}
							</For>
						</TableBody>
					</Table>
				</TableContainer>
				<Typography variant="caption">
					結果欄には AC した時刻 (開始からの経過時間) と、括弧内に AC するまでの誤答数を表示します。
					<Show when={wrongPenaltySeconds() > 0}>
						AC した問題の誤答 1 回につき、最終正解時間に {formatDuration(wrongPenaltySeconds())} が加算されます。
					</Show>
					CE は誤答に数えません。
				</Typography>
			</Stack>

			<Stack spacing={1}>
				<Typography variant="h5" component="h2">結果</Typography>
				<Show when={score()} fallback={<Typography>提出状況を取得していません。</Typography>}>
					{(current) => (
						<Typography>
							得点: <strong>{current().rawScore}</strong> 点 /
							最終正解時間 (ペナルティ込み): <strong>{current().rawScore > 0 ? formatDuration(current().tiebreakScore) : '-'}</strong>
						</Typography>
					)}
				</Show>
				<Show when={storedScore()}>
					{(stored) => (
						<Typography variant="body2">
							登録済みのスコア: {stored().rawScore} 点 / {stored().rawScore > 0 ? formatDuration(stored().tiebreakScore) : '-'}
						</Typography>
					)}
				</Show>
				<div>
					<Button
						variant="contained"
						color="secondary"
						onClick={handleRegister}
						disabled={!isTimeUp() || score() === null || isRegistering() || isRegistered()}
					>
						{isRegistered() ? 'スコア登録済み' : 'このスコアを登録する'}
					</Button>
				</div>
				<Typography variant="caption">
					制限時間の終了後に、現在の計算結果をスコアとして登録できます。
					終了直前の提出が反映されていない場合は、提出状況を更新してから登録し直してください。
				</Typography>
				<Show when={registerError()}>
					<Alert severity="error">{registerError()}</Alert>
				</Show>
			</Stack>

			<Stack spacing={1}>
				<Typography variant="h5" component="h2">提出一覧</Typography>
				<Show
					when={virtualSubmissions().length > 0}
					fallback={<Typography variant="body2">制限時間内の提出はまだありません。</Typography>}
				>
					<TableContainer component={Paper}>
						<Table size="small">
							<TableHead>
								<TableRow>
									<TableCell>経過時間</TableCell>
									<TableCell>問題</TableCell>
									<TableCell>言語</TableCell>
									<TableCell>結果</TableCell>
								</TableRow>
							</TableHead>
							<TableBody>
								<For each={[...virtualSubmissions()].reverse()}>
									{(submission) => (
										<TableRow>
											<TableCell>
												<Link href={getAtcoderSubmissionUrl(submission)} target="_blank" rel="noopener noreferrer">
													{formatDuration(submission.epoch_second - startSecond())}
												</Link>
											</TableCell>
											<TableCell>{problemOf(submission.problem_id)?.label ?? submission.problem_id}</TableCell>
											<TableCell>{submission.language}</TableCell>
											<TableCell>
												<Chip
													size="small"
													label={submission.result}
													color={resultColor(submission.result)}
												/>
											</TableCell>
										</TableRow>
									)}
								</For>
							</TableBody>
						</Table>
					</TableContainer>
				</Show>
			</Stack>
		</Stack>
	);
};

const StartForm = (props: {game: Game, gameId: string, uid: string}) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);

	const config = createMemo(() => props.game.configuration as AtcoderVirtualConfiguration);

	const [atcoderUserId, setAtcoderUserId] = createSignal('');
	const [isStarting, setIsStarting] = createSignal(false);
	const [error, setError] = createSignal<string | null>(null);

	const trimmedId = createMemo(() => atcoderUserId().trim());
	const isValid = createMemo(() => isValidAtcoderUserId(trimmedId()));

	const handleStart = async (event: Event) => {
		event.preventDefault();
		if (!isValid() || isStarting()) {
			return;
		}
		const minutes = Math.round(config().durationSeconds / 60);
		if (!confirm(`AtCoder ID「${trimmedId()}」で競技を開始します。制限時間は ${minutes} 分です。開始後は AtCoder ID の変更ややり直しはできません。よろしいですか？`)) {
			return;
		}
		setIsStarting(true);
		setError(null);
		try {
			await setDoc(doc(db, 'games', props.gameId, 'atcoderParticipations', props.uid), {
				atcoderUserId: trimmedId(),
				startedAt: serverTimestamp(),
			});
		} catch (reason) {
			setError(`競技を開始できませんでした: ${String(reason)}`);
			setIsStarting(false);
		}
	};

	return (
		<Paper class={styles.startForm}>
			<Typography variant="h5" component="h2">バーチャル参加</Typography>
			<Typography>
				AtCoder の過去問 {config().problems?.length ?? 0} 問を、制限時間 {Math.round(config().durationSeconds / 60)} 分で解きます。
				開始ボタンを押すと問題が表示されるので、AtCoder 上で解答を提出してください。
				<Show when={(config().wrongPenaltySeconds ?? 0) > 0}>
					誤答 1 回につき、最終正解時間に {formatDuration(config().wrongPenaltySeconds ?? 0)} が加算されます。
				</Show>
			</Typography>
			<Typography variant="body2">
				競技を開始できるのは 1 回だけです。提出する AtCoder アカウントの ID を正しく入力してください。
			</Typography>
			<form class={styles.startRow} onSubmit={handleStart}>
				<TextField
					size="small"
					label="AtCoder ID"
					value={atcoderUserId()}
					error={trimmedId().length > 0 && !isValid()}
					helperText={trimmedId().length > 0 && !isValid() ? 'AtCoder ID は半角英数字とアンダースコアからなる 3〜16 文字です' : ' '}
					onChange={(_event, value) => setAtcoderUserId(value)}
				/>
				<Button type="submit" variant="contained" size="large" disabled={!isValid() || isStarting()}>
					競技を開始する
				</Button>
			</form>
			<Show when={error()}>
				<Alert severity="error">{error()}</Alert>
			</Show>
		</Paper>
	);
};

const AtcoderArena = (props: {game: Game, gameId: string}) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);
	const authState = useAuth(getAuth(app));

	const [now, setNow] = createSignal(Date.now());
	const timer = setInterval(() => setNow(Date.now()), 1000);
	onCleanup(() => clearInterval(timer));

	const [participationData, setParticipationData] = createSignal<UseFireStoreReturn<AtcoderVirtualParticipation | null | undefined> | null>(null);
	const [scoreData, setScoreData] = createSignal<UseFireStoreReturn<Score | null | undefined> | null>(null);
	createEffect(() => {
		const uid = authState.data?.uid;
		if (uid) {
			setParticipationData(useFirestore(doc(db, 'games', props.gameId, 'atcoderParticipations', uid) as DocumentReference<AtcoderVirtualParticipation>));
			setScoreData(useFirestore(doc(db, 'games', props.gameId, 'scores', uid) as DocumentReference<Score>));
		}
	});

	const config = createMemo(() => props.game.configuration as AtcoderVirtualConfiguration);

	return (
		<div class={styles.root}>
			<Show
				when={isGamePublished(props.game, now())}
				fallback={<Alert severity="info">この競技はまだ公開されていません。</Alert>}
			>
				<Show
					when={(config().problems?.length ?? 0) > 0 && typeof config().durationSeconds === 'number'}
					fallback={<Alert severity="info">競技開始まで少々お待ちください。</Alert>}
				>
					<Show
						when={authState.data?.uid}
						fallback={<Alert severity="info">競技に参加するにはログインしてください。</Alert>}
					>
						{(uid) => (
							<Doc
								data={participationData()}
								fallback={<StartForm game={props.game} gameId={props.gameId} uid={uid()}/>}
							>
								{(participation) => (
									<Show
										when={participation.startedAt}
										fallback={<Typography>競技を開始しています…</Typography>}
									>
										{(startedAt) => (
											<VirtualContest
												game={props.game}
												gameId={props.gameId}
												uid={uid()}
												atcoderUserId={participation.atcoderUserId}
												startedAt={startedAt().toMillis()}
												now={now()}
												scoreData={scoreData()}
											/>
										)}
									</Show>
								)}
							</Doc>
						)}
					</Show>
				</Show>
			</Show>
		</div>
	);
};

const Atcoder = () => {
	const [searchParams] = useSearchParams();
	if (typeof searchParams.gameId !== 'string') {
		throw new PageNotFoundError();
	}

	const gameId = searchParams.gameId;

	const app = useFirebaseApp();
	const db = getFirestore(app);
	const gameRef = doc(db, 'games', gameId) as DocumentReference<Game>;
	const gameData = useFirestore(gameRef);

	setArenaTitle('競技プログラミング');

	createEffect(() => {
		if (gameData.data === null || gameData.error) {
			throw new PageNotFoundError();
		}
		if (gameData.data && gameData.data.rule.path !== 'gameRules/atcoder') {
			throw new PageNotFoundError();
		}
	});

	return (
		<Doc data={gameData}>
			{(game) => <AtcoderArena game={game} gameId={gameId}/>}
		</Doc>
	);
};

export default Atcoder;
