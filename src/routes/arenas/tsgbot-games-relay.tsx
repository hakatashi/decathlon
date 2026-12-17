import {useSearchParams} from '@solidjs/router';
import {
	Alert, Button, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, LinearProgress, Paper, Stack,
	Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography,
} from '@suid/material';
import {getAuth} from 'firebase/auth';
import {arrayUnion, doc, DocumentReference, getFirestore, serverTimestamp, setDoc, updateDoc} from 'firebase/firestore';
import remarkGfm from 'remark-gfm';
import {useAuth, useFirebaseApp, useFirestore} from 'solid-firebase';
import {createEffect, createMemo, createSignal, For, onCleanup, Show} from 'solid-js';
import {SolidMarkdown} from 'solid-markdown';
import styles from './tsgbot-games-relay.module.css';
import {isGamePublished} from '~/../lib/advent';
import {
	computeRelayTotals,
	DEFAULT_INTERLUDE_SECONDS,
	FAILURE_PENALTY_SECONDS,
	getFailedStageSeconds,
	getStageSeconds,
	getStageTimeLimit,
	MAX_TIME_LIMIT_SECONDS,
	replayStage,
} from '~/../lib/tsgbotGamesRelay';
import type {ChatEntry, RelayContext} from '~/../lib/tsgbotGamesRelay';
import {DEFAULT_EMOJIS} from '~/../lib/tsgbotGamesRelay/emojis';
import Doc from '~/components/Doc';
import ParticipationGate from '~/components/ParticipationGate';
import SlackChat from '~/components/tsgbotGamesRelay/SlackChat';
import Stats from '~/components/tsgbotGamesRelay/Stats';
import PageNotFoundError from '~/lib/PageNotFoundError';
import {setHeaderText} from '~/lib/arenaHeader';
import type {
	Game,
	Score,
	TsgbotGamesRelayConfiguration,
	TsgbotGamesRelayProgress,
	TsgbotGamesRelayShogiReply,
	TsgbotGamesRelayStage,
	TsgbotGamesRelayStageResult,
	TsgbotGamesRelayStageStatus,
	UseFireStoreReturn,
	User,
} from '~/lib/schema';
import useParticipation from '~/lib/useParticipation';

const STATUS_LABELS: Record<TsgbotGamesRelayStageStatus, string> = {
	cleared: 'クリア',
	failed: '失敗',
	skipped: 'スキップ',
};

const STATUS_COLORS: Record<TsgbotGamesRelayStageStatus, 'success' | 'error' | 'warning'> = {
	cleared: 'success',
	failed: 'error',
	skipped: 'warning',
};

const formatSeconds = (seconds: number) => {
	const minutes = Math.floor(seconds / 60);
	const rest = seconds - minutes * 60;
	return minutes > 0 ? `${minutes}分${rest.toFixed(1).padStart(4, '0')}秒` : `${rest.toFixed(1)}秒`;
};

const stageSecondsOf = (stage: TsgbotGamesRelayStage, result: TsgbotGamesRelayStageResult | undefined) => (
	result ? getStageSeconds(stage, result) : getFailedStageSeconds(stage)
);

/** Upper bound of the penalties of a cleared stage, mirrored in firestore.rules */
const MAX_PENALTY_SECONDS = 600;

const formatClock = (ms: number) => {
	const seconds = Math.max(0, Math.ceil(ms / 1000));
	return `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, '0')}`;
};

// The AI's replies of shogi stages, by URL
const shogiRepliesCache = new Map<string, Promise<Record<string, TsgbotGamesRelayShogiReply>>>();
const loadShogiReplies = (url: string) => {
	let promise = shogiRepliesCache.get(url);
	if (!promise) {
		promise = fetch(url).then((response) => {
			if (!response.ok) {
				throw new Error(`Failed to load ${url}`);
			}
			return response.json() as Promise<Record<string, TsgbotGamesRelayShogiReply>>;
		});
		promise.catch(() => shogiRepliesCache.delete(url));
		shogiRepliesCache.set(url, promise);
	}
	return promise;
};

interface ResultsProps {
	stages: TsgbotGamesRelayStage[],
	progress: TsgbotGamesRelayProgress | null,
}

const Results = (props: ResultsProps) => {
	const results = () => props.progress?.results ?? {};
	const totals = createMemo(() => computeRelayTotals(props.stages, results()));
	return (
		<Stack spacing={2}>
			<Typography variant="h5" component="h2">結果</Typography>
			<Typography>
				合計タイム: <strong>{formatSeconds(totals().totalSeconds)}</strong>
				{' '}・ クリア数: <strong>{totals().clearedCount}</strong> / {props.stages.length}
			</Typography>
			<Typography variant="body2" color="text.secondary">
				失敗・スキップ・未到達のbotは、そのbotの制限時間に {FAILURE_PENALTY_SECONDS} 秒を加えたタイムとして計算しています。順位は合計タイムのみで決まります。
			</Typography>
			<TableContainer component={Paper} variant="outlined">
				<Table size="small">
					<TableHead>
						<TableRow>
							<TableCell>#</TableCell>
							<TableCell>bot</TableCell>
							<TableCell>結果</TableCell>
							<TableCell align="right">タイム</TableCell>
						</TableRow>
					</TableHead>
					<TableBody>
						<For each={props.stages}>
							{(stage, index) => {
								const result = () => results()[String(index())];
								return (
									<TableRow>
										<TableCell>{index() + 1}</TableCell>
										<TableCell>{stage.title}</TableCell>
										<TableCell>
											<Show when={result()} fallback={<Chip size="small" label="未到達"/>}>
												{(r) => <Chip size="small" color={STATUS_COLORS[r().status]} label={STATUS_LABELS[r().status]}/>}
											</Show>
										</TableCell>
										<TableCell align="right">
											{formatSeconds(stageSecondsOf(stage, result()))}
										</TableCell>
									</TableRow>
								);
							}}
						</For>
					</TableBody>
				</Table>
			</TableContainer>
		</Stack>
	);
};

interface ArenaProps {
	game: Game,
	gameId: string,
}

const RelayArena = (props: ArenaProps) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);
	const authState = useAuth(getAuth(app));

	const configuration = createMemo(() => props.game.configuration as TsgbotGamesRelayConfiguration);
	const stages = createMemo(() => configuration().stages ?? []);
	const emojis = createMemo(() => ({...DEFAULT_EMOJIS, ...configuration().emojis}));
	const interludeMs = createMemo(() => (configuration().interludeSeconds ?? DEFAULT_INTERLUDE_SECONDS) * 1000);

	const participation = useParticipation(() => props.gameId, () => props.game);

	const [now, setNow] = createSignal(Date.now());
	const timer = setInterval(() => setNow(Date.now()), 200);
	onCleanup(() => clearInterval(timer));

	const [progressData, setProgressData] = createSignal<UseFireStoreReturn<TsgbotGamesRelayProgress | null | undefined> | null>(null);
	const [scoreData, setScoreData] = createSignal<UseFireStoreReturn<Score | null | undefined> | null>(null);
	const [userData, setUserData] = createSignal<UseFireStoreReturn<User | null | undefined> | null>(null);
	createEffect(() => {
		const uid = authState.data?.uid;
		if (uid) {
			setProgressData(useFirestore(doc(db, 'games', props.gameId, 'tsgbotGamesRelayProgress', uid) as DocumentReference<TsgbotGamesRelayProgress>));
			setScoreData(useFirestore(doc(db, 'games', props.gameId, 'scores', uid) as DocumentReference<Score>));
			setUserData(useFirestore(doc(db, 'users', uid) as DocumentReference<User>));
		}
	});

	const progress = createMemo(() => progressData()?.data ?? null);
	const progressRef = () => {
		const uid = authState.data?.uid;
		return uid ? doc(db, 'games', props.gameId, 'tsgbotGamesRelayProgress', uid) : null;
	};

	const isAdmin = createMemo(() => {
		const uid = authState.data?.uid;
		return uid !== undefined && (props.game.admins ?? []).includes(uid);
	});
	const isPublished = createMemo(() => isGamePublished(props.game, now()));
	const isEnded = createMemo(() => Boolean(props.game.endAt && props.game.endAt.toMillis() <= now()));

	// Create the progress document once the run has started
	let creating = false;
	createEffect(() => {
		const uid = authState.data?.uid;
		const ref = progressRef();
		if (!uid || !ref || !participation.isPlaying() || progressData()?.loading !== false || progressData()?.data || creating) {
			return;
		}
		creating = true;
		setDoc(ref, {
			athlon: props.game.athlon,
			userId: uid,
			currentStage: 0,
			currentStageStartedAt: null,
			results: {},
			log: [],
			updatedAt: serverTimestamp(),
		}).finally(() => {
			creating = false;
		});
	});

	const isAllDone = createMemo(() => {
		const p = progress();
		return p !== null && p.currentStage >= stages().length;
	});

	// The statistics are open once the participant's own run is over
	const isRunOver = createMemo(() => participation.isStarted() && (isAllDone() || participation.isFinished()));

	const startedAtMs = createMemo(() => progress()?.currentStageStartedAt?.toMillis() ?? null);

	// The stage shown in the chat: the running stage, or the last ended one during the interlude
	const displayed = createMemo(() => {
		const p = progress();
		if (p === null) {
			return null;
		}
		const started = startedAtMs();
		if (started !== null && p.currentStage < stages().length) {
			return {index: p.currentStage, stage: stages()[p.currentStage], startedAt: started, endedAt: null as number | null, running: true};
		}
		const lastIndex = p.currentStage - 1;
		const result = p.results[String(lastIndex)];
		if (lastIndex < 0 || !result?.startedAt) {
			return null;
		}
		return {
			index: lastIndex,
			stage: stages()[lastIndex],
			startedAt: result.startedAt.toMillis(),
			endedAt: result.endedAt?.toMillis() ?? null,
			running: false,
		};
	});

	const [shogiReplies, setShogiReplies] = createSignal<{url: string, replies: Record<string, TsgbotGamesRelayShogiReply>} | null>(null);
	createEffect(() => {
		const p = progress();
		const index = p ? Math.min(p.currentStage, stages().length - 1) : 0;
		const stage = stages()[index];
		if (stage?.type === 'shogi' && shogiReplies()?.url !== stage.repliesUrl) {
			const url = stage.repliesUrl;
			loadShogiReplies(url).then((replies) => setShogiReplies({url, replies})).catch(() => undefined);
		}
	});

	const context = createMemo((): RelayContext => {
		const stage = displayed()?.stage;
		const loaded = shogiReplies();
		return stage?.type === 'shogi' && loaded?.url === stage.repliesUrl ? {shogiReplies: loaded.replies} : {};
	});

	const replay = createMemo(() => {
		const d = displayed();
		const p = progress();
		if (!d || !p) {
			return null;
		}
		const until = d.running ? now() - d.startedAt : (d.endedAt ?? now()) - d.startedAt;
		return replayStage(d.stage, {log: p.log, until, context: context()});
	});

	const entries = createMemo((): ChatEntry[] => {
		const r = replay();
		const d = displayed();
		const p = progress();
		if (!r || !d || !p) {
			return [];
		}
		const result = p.results[String(d.index)];
		if (!d.running && result?.status === 'skipped') {
			return [...r.entries, {key: 'skipped', kind: 'system', at: (d.endedAt ?? now()) - d.startedAt, message: {text: 'このbotをスキップしました'}, reactions: []}];
		}
		return r.entries;
	});

	const timeLimitMs = createMemo(() => {
		const d = displayed();
		return d ? getStageTimeLimit(d.stage) * 1000 : 0;
	});
	const remainingMs = createMemo(() => {
		const d = displayed();
		return d?.running ? Math.max(0, timeLimitMs() - (now() - d.startedAt)) : null;
	});

	const canPost = createMemo(() => {
		const d = displayed();
		return Boolean(d?.running) && replay()?.outcome === null && participation.isPlaying();
	});

	// Writes are serialized, so that a message is always written before the end of its stage
	let writeQueue: Promise<unknown> = Promise.resolve();
	const enqueue = (write: () => Promise<unknown>) => {
		writeQueue = writeQueue.then(write).catch((error) => {
			console.error(error);
		});
		return writeQueue;
	};

	const handlePost = (text: string) => {
		const ref = progressRef();
		const d = displayed();
		if (!ref || !d?.running || !canPost()) {
			return;
		}
		const at = Date.now() - d.startedAt;
		if (at >= timeLimitMs()) {
			return;
		}
		enqueue(() => updateDoc(ref, {log: arrayUnion({text, at}), updatedAt: serverTimestamp()}));
	};

	const endRequested = new Set<number>();
	const endStage = (status: TsgbotGamesRelayStageStatus, penaltySeconds = 0) => {
		const ref = progressRef();
		const p = progress();
		if (!ref || !p?.currentStageStartedAt || endRequested.has(p.currentStage)) {
			return;
		}
		const index = p.currentStage;
		endRequested.add(index);
		const startedAt = p.currentStageStartedAt;
		enqueue(() => updateDoc(ref, {
			currentStage: index + 1,
			currentStageStartedAt: null,
			[`results.${index}`]: {status, startedAt, endedAt: serverTimestamp(), penaltySeconds: Math.min(MAX_PENALTY_SECONDS, penaltySeconds)},
			updatedAt: serverTimestamp(),
		})).then(() => {
			endRequested.delete(index);
		});
	};

	// End the stage once it is cleared, failed or timed out
	createEffect(() => {
		const d = displayed();
		const r = replay();
		if (d?.running && r?.outcome && participation.isPlaying()) {
			endStage(r.outcome.status, r.penaltySeconds);
		}
	});

	// Start the next stage after the interlude
	const startRequested = new Set<number>();
	const nextStartAt = createMemo(() => {
		const p = progress();
		if (!p || p.currentStageStartedAt !== null || p.currentStage >= stages().length) {
			return null;
		}
		if (p.currentStage === 0) {
			const updatedAt = p.updatedAt?.toMillis();
			return updatedAt === undefined ? null : updatedAt + interludeMs();
		}
		const endedAt = p.results[String(p.currentStage - 1)]?.endedAt?.toMillis();
		return endedAt === undefined ? null : endedAt + interludeMs();
	});
	createEffect(() => {
		const p = progress();
		const ref = progressRef();
		const startAt = nextStartAt();
		if (!p || !ref || startAt === null || now() < startAt || !participation.isPlaying() || startRequested.has(p.currentStage)) {
			return;
		}
		const index = p.currentStage;
		startRequested.add(index);
		enqueue(() => updateDoc(ref, {currentStageStartedAt: serverTimestamp(), log: [], updatedAt: serverTimestamp()}).catch((error) => {
			startRequested.delete(index);
			throw error;
		}));
	});

	// Finish the run when all the stages are over
	createEffect(() => {
		if (isAllDone() && participation.isPlaying()) {
			participation.finish().catch(() => undefined);
		}
	});

	// The score: rawScore is always 1 and tiebreakScore is the total seconds (the unended stages count as the maximum)
	let lastWritten: string | null = null;
	createEffect(() => {
		const uid = authState.data?.uid;
		const p = progress();
		if (!uid || !p || scoreData()?.loading !== false) {
			return;
		}
		const results = Object.values(p.results);
		if (results.length === 0 || results.some((result) => !result.endedAt)) {
			return;
		}
		const {totalSeconds} = computeRelayTotals(stages(), p.results);
		const stored = scoreData()?.data;
		if (stored && stored.rawScore === 1 && stored.tiebreakScore === totalSeconds) {
			return;
		}
		const key = String(totalSeconds);
		if (lastWritten === key) {
			return;
		}
		lastWritten = key;
		setDoc(doc(db, 'games', props.gameId, 'scores', uid), {
			athlon: props.game.athlon,
			rawScore: 1,
			tiebreakScore: totalSeconds,
			user: uid,
		}).catch(() => {
			lastWritten = null;
		});
	});

	const [skipDialogOpen, setSkipDialogOpen] = createSignal(false);
	const skipSeconds = () => {
		const stage = displayed()?.stage;
		return stage ? getFailedStageSeconds(stage) : null;
	};

	// The stage whose rules are shown: the running stage, or the next one during the interlude
	const ruleStage = createMemo(() => {
		const p = progress();
		if (!p) {
			return stages()[0] ?? null;
		}
		return stages()[Math.min(p.currentStage, stages().length - 1)] ?? null;
	});

	createEffect(() => {
		const p = progress();
		const remaining = remainingMs();
		if (participation.isPlaying() && p && !isAllDone()) {
			const stageText = `bot ${Math.min(p.currentStage + 1, stages().length)} / ${stages().length}`;
			setHeaderText(remaining === null ? stageText : `${stageText} ・ 残り ${formatClock(remaining)}`);
		} else {
			setHeaderText('');
		}
	});
	onCleanup(() => setHeaderText(''));

	const userName = () => userData()?.data?.displayName ?? 'あなた';
	const userIcon = () => userData()?.data?.photoURL ?? '';

	const stageList = () => (
		<ol class={styles.stageList}>
			<For each={stages()}>
				{(stage, index) => {
					const result = () => progress()?.results[String(index())];
					const isCurrent = () => progress()?.currentStage === index() && !isAllDone();
					return (
						<li classList={{[styles.currentStage]: isCurrent()}}>
							<span>{stage.title}</span>
							<Show when={result()}>
								{(r) => (
									<Chip
										size="small"
										color={STATUS_COLORS[r().status]}
										label={`${STATUS_LABELS[r().status]}${r().endedAt ? ` ${formatSeconds(stageSecondsOf(stage, r()))}` : ''}`}
									/>
								)}
							</Show>
						</li>
					);
				}}
			</For>
		</ol>
	);

	const relay = () => (
		<div class={styles.layout}>
			<div class={styles.main}>
				<Show
					when={displayed()}
					fallback={(
						<Paper variant="outlined" class={styles.waiting}>
							<Typography>まもなく最初のbotが起動します…</Typography>
							<LinearProgress/>
						</Paper>
					)}
				>
					{(d) => (
						<Stack spacing={1}>
							<Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
								<Typography variant="h6" component="h2">
									{d().index + 1}. {d().stage.title}
								</Typography>
								<Show when={remainingMs() !== null}>
									<Typography class={styles.timer} classList={{[styles.timerUrgent]: (remainingMs() ?? 0) <= 30_000}}>
										残り {formatClock(remainingMs() ?? 0)}
									</Typography>
								</Show>
							</Stack>
							<Show when={d().running}>
								<LinearProgress variant="determinate" value={100 * (remainingMs() ?? 0) / timeLimitMs()}/>
							</Show>
							<Show when={!d().running && nextStartAt() !== null}>
								<Alert severity="info">
									まもなく次のbot「{ruleStage()?.title}」が起動します（{formatClock((nextStartAt() ?? 0) - now())}）
								</Alert>
							</Show>
							<SlackChat
								entries={entries()}
								emojis={emojis()}
								botName={d().stage.botName}
								botIcon={d().stage.botIcon}
								userName={userName()}
								userIcon={userIcon()}
								canPost={canPost()}
								onPost={handlePost}
							/>
						</Stack>
					)}
				</Show>
			</div>
			<aside class={styles.side}>
				<Show when={ruleStage()}>
					{(stage) => (
						<Paper variant="outlined" class={styles.rules}>
							<Typography variant="overline">ルール</Typography>
							<Typography variant="h6" component="h3">{stage().title}</Typography>
							<SolidMarkdown class="markdown" children={stage().rules} remarkPlugins={[remarkGfm]} linkTarget="_blank"/>
							<Typography variant="body2" color="text.secondary">
								制限時間: {getStageTimeLimit(stage())} 秒
							</Typography>
						</Paper>
					)}
				</Show>
				<Show when={displayed()?.running}>
					<Button variant="outlined" color="warning" onClick={() => setSkipDialogOpen(true)} disabled={!canPost()}>
						このbotをスキップ
					</Button>
				</Show>
				<Paper variant="outlined" class={styles.progress}>
					<Typography variant="overline">進行状況</Typography>
					{stageList()}
				</Paper>
			</aside>
			<Dialog open={skipDialogOpen()} onClose={() => setSkipDialogOpen(false)}>
				<DialogTitle>このbotをスキップしますか？</DialogTitle>
				<DialogContent>
					<DialogContentText>
						スキップしたbotのタイムは、制限時間に {FAILURE_PENALTY_SECONDS} 秒を加えた {skipSeconds()} 秒として計算されます。この操作は取り消せません。
					</DialogContentText>
				</DialogContent>
				<DialogActions>
					<Button onClick={() => setSkipDialogOpen(false)}>キャンセル</Button>
					<Button
						color="warning"
						onClick={() => {
							setSkipDialogOpen(false);
							endStage('skipped');
						}}
					>
						スキップする
					</Button>
				</DialogActions>
			</Dialog>
		</div>
	);

	return (
		<div class={styles.root}>
			<Show
				when={isPublished() || isAdmin()}
				fallback={<Alert severity="info">この競技はまだ公開されていません。</Alert>}
			>
				<Show when={!isPublished() && isAdmin()}>
					<Alert severity="warning">この競技はまだ公開されていません。管理者としてプレビューしています。</Alert>
				</Show>
				<Show when={stages().length > 0} fallback={<Alert severity="info">競技開始まで少々お待ちください。</Alert>}>
					<Show when={!participation.isStarted()}>
						<Paper variant="outlined" class={styles.intro}>
							<Typography>
								以下の {stages().length} 個のbotの課題を順番にクリアし、合計タイムを競います。
								各botの制限時間は元のbotと同じ (最大 {MAX_TIME_LIMIT_SECONDS / 60} 分) です。
								クリアできなかったbotやスキップしたbotは、そのbotの制限時間に {FAILURE_PENALTY_SECONDS} 秒を加えたタイムとして計算されます。
							</Typography>
							{stageList()}
						</Paper>
					</Show>
					<ParticipationGate game={props.game} participation={participation}>
						<Show when={!isAllDone()}>
							{relay()}
						</Show>
					</ParticipationGate>
					<Show when={participation.isStarted() && (isAllDone() || participation.isFinished())}>
						<Results stages={stages()} progress={progress()}/>
					</Show>
					<Show when={authState.data?.uid ? isAdmin() || isRunOver() || isEnded() : null}>
						<Stats
							gameId={props.gameId}
							uid={authState.data?.uid ?? ''}
							stages={stages()}
							isAdminPreview={isAdmin() && !isRunOver() && !isEnded()}
						/>
					</Show>
				</Show>
			</Show>
		</div>
	);
};

const TsgbotGamesRelay = () => {
	const [searchParams] = useSearchParams();
	if (typeof searchParams.gameId !== 'string') {
		throw new PageNotFoundError();
	}

	const gameId = searchParams.gameId;

	const app = useFirebaseApp();
	const db = getFirestore(app);
	const gameRef = doc(db, 'games', gameId) as DocumentReference<Game>;
	const gameData = useFirestore(gameRef);

	createEffect(() => {
		if (gameData.data === null || gameData.error) {
			throw new PageNotFoundError();
		}
		if (gameData.data && gameData.data.rule.path !== 'gameRules/tsgbot-games-relay') {
			throw new PageNotFoundError();
		}
	});

	return (
		<Doc data={gameData}>
			{(game) => <RelayArena game={game} gameId={gameId}/>}
		</Doc>
	);
};

export default TsgbotGamesRelay;
