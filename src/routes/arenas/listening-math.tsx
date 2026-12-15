import {A, useSearchParams} from '@solidjs/router';
import {Alert, Button, Checkbox, FormControlLabel, LinearProgress, Stack, Typography} from '@suid/material';
import {doc, DocumentReference, getFirestore} from 'firebase/firestore';
import {useFirebaseApp, useFirestore} from 'solid-firebase';
import {createEffect, createMemo, createSignal, For, Match, onCleanup, Show, Switch} from 'solid-js';
import styles from './listening-math.module.css';
import {isGamePublished} from '~/../lib/advent';
import Doc from '~/components/Doc';
import MathText from '~/components/MathText';
import PageNotFoundError from '~/lib/PageNotFoundError';
import {setArenaTitle, setHeaderText} from '~/lib/arenaHeader';
import {getGamePath} from '~/lib/const';
import {buildSchedule, DEFAULT_FINISH_DELAY_SECONDS, DEFAULT_INTERVAL_SECONDS, getPosition} from '~/lib/listeningMath';
import type {Game, ListeningMathConfiguration} from '~/lib/schema';
import useParticipation from '~/lib/useParticipation';

const storageKey = (gameId: string, name: string) => `listening-math_${gameId}_${name}`;

const readStorage = (key: string) => {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
};

const writeStorage = (key: string, value: string | null) => {
	try {
		if (value === null) {
			localStorage.removeItem(key);
		} else {
			localStorage.setItem(key, value);
		}
	} catch {
		// ストレージが使えなくても競技は続けられる
	}
};

export const reset = (gameId: string) => {
	for (const name of ['origin', 'notes', 'correct']) {
		writeStorage(storageKey(gameId, name), null);
	}
};

const formatSeconds = (ms: number) => Math.max(0, Math.ceil(ms / 1000));

const ListeningMathArena = (props: {game: Game, gameId: string}) => {
	const config = createMemo(() => props.game.configuration as ListeningMathConfiguration);
	const questions = createMemo(() => config().questions ?? []);
	const gameId = props.gameId;

	const participation = useParticipation(() => gameId, () => props.game);

	const player = new Audio();
	player.preload = 'auto';
	let audioContext: AudioContext | null = null;
	let playingIndex = -1;
	let playToken = 0;
	let beeped = false;

	onCleanup(() => {
		player.pause();
		audioContext?.close().catch(() => undefined);
	});

	const ensureAudioContext = () => {
		audioContext ??= new AudioContext();
		audioContext.resume().catch(() => undefined);
		return audioContext;
	};

	// 各問題の音声の長さ。先に全部読み込んでおき、再生中に待たされないようにする
	const [durations, setDurations] = createSignal<(number | undefined)[]>([]);
	createEffect(() => {
		const urls = questions().map((question) => question.audioUrl);
		setDurations(urls.map(() => undefined));
		const loaders = urls.map((url, index) => {
			const audio = new Audio();
			audio.preload = 'auto';
			audio.addEventListener('loadedmetadata', () => {
				setDurations((previous) => previous.map((duration, i) => (i === index ? audio.duration : duration)));
			});
			audio.src = url;
			return audio;
		});
		onCleanup(() => {
			for (const loader of loaders) {
				loader.removeAttribute('src');
				loader.load();
			}
		});
	});

	const isLoaded = createMemo(() => questions().length > 0 && durations().every((duration) => duration !== undefined && Number.isFinite(duration)));

	const schedule = createMemo(() => {
		if (!isLoaded()) {
			return null;
		}
		return buildSchedule(
			durations().map((duration) => (duration as number) * 1000),
			(config().intervalSeconds ?? DEFAULT_INTERVAL_SECONDS) * 1000,
			(config().finishDelaySeconds ?? DEFAULT_FINISH_DELAY_SECONDS) * 1000,
		);
	});

	// 再生開始時刻。端末のローカルな時計で測り、他の端末で開いた場合だけサーバー時刻を使う
	const originKey = storageKey(gameId, 'origin');
	const [localOrigin, setLocalOrigin] = createSignal<number | null>(Number.parseInt(readStorage(originKey) ?? '') || null);
	const [starting, setStarting] = createSignal(false);
	const origin = createMemo(() => {
		if (!participation.isStarted()) {
			return null;
		}
		return localOrigin() ?? participation.participation()?.startedAt?.toMillis() ?? null;
	});

	// 管理者に参加記録を消されたときは、残っている開始時刻も捨てる
	createEffect(() => {
		if (!participation.loading() && !participation.isStarted() && localOrigin() !== null && !starting()) {
			writeStorage(originKey, null);
			setLocalOrigin(null);
		}
	});

	const [now, setNow] = createSignal(Date.now());
	const [gestureDone, setGestureDone] = createSignal(false);
	const [error, setError] = createSignal<string | null>(null);

	const elapsed = createMemo(() => {
		const o = origin();
		return o === null ? null : now() - o;
	});

	const position = createMemo(() => {
		const elapsedMs = elapsed();
		const s = schedule();
		if (elapsedMs === null || s === null) {
			return null;
		}
		return getPosition(s, elapsedMs);
	});

	const phase = createMemo(() => {
		if (participation.loading()) {
			return 'loading' as const;
		}
		if (participation.participation()?.status === 'finished' || participation.isFinished() || position()?.type === 'finished') {
			return 'finished' as const;
		}
		if (participation.isStarted()) {
			return 'playing' as const;
		}
		return 'waiting' as const;
	});

	const playQuestion = (index: number, offsetMs: number) => {
		playingIndex = index;
		const token = ++playToken;
		player.src = questions()[index].audioUrl;
		if (offsetMs > 300) {
			player.addEventListener('loadedmetadata', () => {
				if (token === playToken) {
					player.currentTime = offsetMs / 1000;
				}
			}, {once: true});
		}
		player.play().catch(() => {
			// 後続の再生で src が差し替えられたことによる中断は無視する
			if (token !== playToken) {
				return;
			}
			// 自動再生がブラウザに止められた。ボタンを押してもらう
			playingIndex = -1;
			setGestureDone(false);
		});
	};

	const playBeep = () => {
		const context = ensureAudioContext();
		const tones = [[880, 0, 0.25], [880, 0.4, 0.25], [880, 0.8, 0.25], [1320, 1.2, 0.8]];
		for (const [frequency, offset, length] of tones) {
			const oscillator = context.createOscillator();
			const gain = context.createGain();
			oscillator.frequency.value = frequency;
			oscillator.connect(gain);
			gain.connect(context.destination);
			const t = context.currentTime + offset;
			gain.gain.setValueAtTime(0.3, t);
			gain.gain.setValueAtTime(0, t + length);
			oscillator.start(t);
			oscillator.stop(t + length);
		}
	};

	const timer = setInterval(() => setNow(Date.now()), 250);
	onCleanup(() => clearInterval(timer));

	createEffect(() => {
		const current = position();
		if (phase() !== 'playing' || current === null || !gestureDone()) {
			return;
		}
		if (current.type === 'question' && playingIndex !== current.index) {
			playQuestion(current.index, current.offsetMs);
		}
	});

	// 回答終了の合図 (再読み込みで時間が大きく過ぎた後に開いたときは鳴らさない)
	createEffect(() => {
		const s = schedule();
		const elapsedMs = elapsed();
		if (s === null || elapsedMs === null || beeped || !gestureDone() || position()?.type !== 'finished') {
			return;
		}
		beeped = true;
		if (elapsedMs - s.finishAt < 3000) {
			playBeep();
		}
	});

	// 時間が来たら参加を終了済みにする
	createEffect(() => {
		if (position()?.type === 'finished' && participation.participation()?.status === 'playing') {
			participation.finish().catch(() => undefined);
		}
	});

	const [checkPlayed, setCheckPlayed] = createSignal(false);
	const [checkHeard, setCheckHeard] = createSignal(false);

	const handleCheckPlay = () => {
		const url = config().checkAudioUrl;
		if (!url) {
			return;
		}
		ensureAudioContext();
		playingIndex = -1;
		playToken++;
		player.src = url;
		player.play().then(() => setCheckPlayed(true)).catch((reason: unknown) => setError(`音声を再生できませんでした: ${String(reason)}`));
	};

	const handleCheckBeep = () => {
		playBeep();
	};

	const handleStart = async () => {
		setError(null);
		ensureAudioContext();
		setStarting(true);
		const t = Date.now();
		writeStorage(originKey, String(t));
		setLocalOrigin(t);
		setNow(t);
		setGestureDone(true);
		// ユーザー操作の中で再生を始めておかないと、モバイルのブラウザでは以降の自動再生が止められる
		playQuestion(0, 0);
		try {
			await participation.start();
		} catch (reason) {
			player.pause();
			playingIndex = -1;
			writeStorage(originKey, null);
			setLocalOrigin(null);
			setGestureDone(false);
			setError(`競技を開始できませんでした: ${String(reason)}`);
		} finally {
			setStarting(false);
		}
	};

	const handleResume = () => {
		ensureAudioContext();
		setGestureDone(true);
		const current = position();
		if (current?.type === 'question') {
			playQuestion(current.index, current.offsetMs);
		}
	};

	const [notes, setNotes] = createSignal(readStorage(storageKey(gameId, 'notes')) ?? '');
	createEffect(() => writeStorage(storageKey(gameId, 'notes'), notes()));

	const [correct, setCorrect] = createSignal<boolean[]>((() => {
		try {
			const saved = JSON.parse(readStorage(storageKey(gameId, 'correct')) ?? '[]') as unknown;
			return Array.isArray(saved) ? saved.map(Boolean) : [];
		} catch {
			return [];
		}
	})());
	createEffect(() => writeStorage(storageKey(gameId, 'correct'), JSON.stringify(correct())));
	const correctCount = createMemo(() => questions().filter((_, i) => correct()[i]).length);

	createEffect(() => {
		const current = position();
		const s = schedule();
		if (phase() === 'playing' && current !== null && s !== null) {
			if (current.type === 'question') {
				setHeaderText(`第${current.index + 1}問 / 全${questions().length}問`);
			} else if (current.type === 'gap') {
				setHeaderText(`第${current.nextIndex}問 / 全${questions().length}問`);
			} else if (current.type === 'answering') {
				setHeaderText(`回答終了まで ${formatSeconds(s.finishAt - (elapsed() ?? 0))} 秒`);
			}
		} else if (phase() === 'finished') {
			setHeaderText('回答終了');
		} else {
			setHeaderText('');
		}
	});
	onCleanup(() => setHeaderText(''));

	const notesArea = (
		<section>
			<Typography variant="h6" component="h2" gutterBottom>メモ</Typography>
			<textarea
				class={styles.notes}
				placeholder="答えなどのメモに自由に使えます (この端末のブラウザに自動で保存されます)"
				spellcheck={false}
				value={notes()}
				onInput={(event) => setNotes(event.currentTarget.value)}
			/>
		</section>
	);

	return (
		<div class={styles.root}>
			<Switch>
				<Match when={!isGamePublished(props.game, now())}>
					<Alert severity="info">この競技はまだ公開されていません。</Alert>
				</Match>
				<Match when={questions().length === 0}>
					<Alert severity="info">競技開始まで少々お待ちください。</Alert>
				</Match>
				<Match when={phase() === 'loading'}>
					<Typography>読み込み中⋯⋯</Typography>
				</Match>
				<Match when={phase() === 'waiting'}>
					<Stack spacing={2}>
						<Typography variant="h5" component="h2">リスニング数学</Typography>
						<Typography>
							開始ボタンを押すと、全{questions().length}問の問題が続けて読み上げられます。
							一度開始すると、一時停止や巻き戻しはできず、やり直すこともできません。
							最後の問題の読み上げが終わってから{config().finishDelaySeconds ?? DEFAULT_FINISH_DELAY_SECONDS}秒後に回答終了の合図が鳴り、
							答えと解説が表示されます。
							答えはメモ欄や手元のメモ用紙などに記録してください。
						</Typography>
						<Alert severity="warning">開始前に、下の音声チェックで音が聞こえることを確認してください。</Alert>
						<Stack spacing={1} alignItems="flex-start">
							<Typography variant="h6" component="h3">音声チェック</Typography>
							<Stack direction="row" spacing={1}>
								<Button variant="outlined" onClick={handleCheckPlay}>テスト音声を再生</Button>
								<Button variant="outlined" onClick={handleCheckBeep}>回答終了の合図を再生</Button>
							</Stack>
							<FormControlLabel
								label="音声が聞こえることを確認しました"
								control={
									<Checkbox
										checked={checkHeard()}
										disabled={!checkPlayed()}
										onChange={(_event, checked) => setCheckHeard(checked)}
									/>
								}
							/>
						</Stack>
						<Show when={error()}>
							<Alert severity="error">{error()}</Alert>
						</Show>
						<div>
							<Button
								variant="contained"
								size="large"
								disabled={!checkHeard() || !isLoaded() || starting()}
								onClick={handleStart}
							>
								{isLoaded() ? '再生を開始する' : '音声を読み込み中⋯⋯'}
							</Button>
						</div>
					</Stack>
					{notesArea}
				</Match>
				<Match when={phase() === 'playing'}>
					<Stack spacing={2}>
						<div class={styles.status}>
							<Show when={position()} fallback={<Typography>準備中⋯⋯</Typography>}>
								{(current) => (
									<div class={styles.statusMain}>
										<Switch>
											<Match when={current().type === 'question'}>
												第{(current() as {index: number}).index + 1}問 読み上げ中
											</Match>
											<Match when={current().type === 'gap'}>
												第{(current() as {nextIndex: number}).nextIndex}問 読み上げ終了
											</Match>
											<Match when={current().type === 'answering'}>
												回答時間です
											</Match>
										</Switch>
									</div>
								)}
							</Show>
						</div>
						<LinearProgress
							variant="determinate"
							value={Math.min(100, ((elapsed() ?? 0) / (schedule()?.finishAt ?? 1)) * 100)}
						/>
						<Show when={!gestureDone()}>
							<Alert severity="warning" action={<Button color="inherit" size="small" onClick={handleResume}>再生する</Button>}>
								音声の再生が止まっています。ボタンを押すと、現在の位置から再生を再開します。
							</Alert>
						</Show>
						<Show when={error()}>
							<Alert severity="error">{error()}</Alert>
						</Show>
					</Stack>
					{notesArea}
				</Match>
				<Match when={phase() === 'finished'}>
					<Alert severity="success">回答終了です。答え合わせをして、正答数を記録してください。</Alert>
					<Stack spacing={1} alignItems="flex-start">
						<Typography variant="h5" component="p">
							正答数: {correctCount()} / {questions().length}
						</Typography>
						<Typography variant="body2">
							各問題の「正解」にチェックを入れると、正答数が集計されます。
							競技ページの「スコアを記録する」から、正答数を入力してください。
						</Typography>
						<Button variant="contained" component={A} href={getGamePath(props.game.athlon.id, props.game)}>
							競技ページに戻る
						</Button>
					</Stack>
					<For each={questions()}>
						{(question, i) => (
							<section class={styles.question}>
								<div class={styles.questionHeader}>
									<Typography variant="h6" component="h3">第{i() + 1}問</Typography>
									<FormControlLabel
										label="正解"
										control={
											<Checkbox
												checked={correct()[i()] === true}
												onChange={(_event, checked) => {
													setCorrect((previous) => {
														const next = questions().map((_q, j) => previous[j] === true);
														next[i()] = checked;
														return next;
													});
												}}
											/>
										}
									/>
								</div>
								<Typography>{question.text}</Typography>
								<div class={styles.answer}>答え: {question.answer}</div>
								<Show when={question.explanation}>
									<MathText content={question.explanation}/>
								</Show>
								<Show when={question.source}>
									<div class={styles.source}>出典: {question.source}</div>
								</Show>
							</section>
						)}
					</For>
					{notesArea}
				</Match>
			</Switch>
		</div>
	);
};

const ListeningMath = () => {
	const [searchParams] = useSearchParams();
	if (typeof searchParams.gameId !== 'string') {
		throw new PageNotFoundError();
	}

	const gameId = searchParams.gameId;

	const app = useFirebaseApp();
	const db = getFirestore(app);
	const gameRef = doc(db, 'games', gameId) as DocumentReference<Game>;
	const gameData = useFirestore(gameRef);

	setArenaTitle('リスニング数学');

	createEffect(() => {
		if (gameData.data === null || gameData.error) {
			throw new PageNotFoundError();
		}
		if (gameData.data && gameData.data.rule.path !== 'gameRules/listening-math') {
			throw new PageNotFoundError();
		}
	});

	return (
		<Doc data={gameData}>
			{(game) => <ListeningMathArena game={game} gameId={gameId}/>}
		</Doc>
	);
};

export default ListeningMath;
