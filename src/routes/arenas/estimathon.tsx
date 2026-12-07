import {useSearchParams} from '@solidjs/router';
import {Alert, Button, Chip, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography} from '@suid/material';
import {getAuth} from 'firebase/auth';
import {doc, DocumentReference, getFirestore, increment, serverTimestamp, setDoc, updateDoc} from 'firebase/firestore';
import {useAuth, useFirebaseApp, useFirestore} from 'solid-firebase';
import {createEffect, createMemo, createSignal, For, onCleanup, Show} from 'solid-js';
import {setArenaTitle, setHeaderText} from '../arenas';
import styles from './estimathon.module.css';
import {isGamePublished} from '~/../lib/advent';
import {
	calculateEstimathonScore,
	calculateOptimisticEstimathonScore,
	exponentToValue,
	formatEstimathonNumber,
	formatEstimathonNumberAuto,
	getIntervalScore,
	isValidInterval,
	parseEstimathonNumber,
	SLIDER_MAX_EXPONENT,
	SLIDER_MIN_EXPONENT,
	valueToExponent,
} from '~/../lib/estimathon';
import type {Interval, NumberNotation} from '~/../lib/estimathon';
import Doc from '~/components/Doc';
import MarkdownWithMath from '~/components/MarkdownWithMath';
import ParticipationGate from '~/components/ParticipationGate';
import PageNotFoundError from '~/lib/PageNotFoundError';
import type {EstimathonAnswers, EstimathonConfiguration, EstimathonProblem, Game, Score, UseFireStoreReturn} from '~/lib/schema';
import useParticipation from '~/lib/useParticipation';

const SLIDER_STEP = 0.01;
const SLIDER_TICKS = [-5, 0, 5, 10, 15];

const DEFAULT_INTERVAL: Interval = {min: 1, max: 1000};

const formatScore = (value: number) => (value < 1e15 ? value.toLocaleString('en-US') : value.toExponential(3));

const formatInterval = (interval: Interval, notation: NumberNotation | 'auto') => {
	const format = (value: number) => (notation === 'auto' ? formatEstimathonNumberAuto(value) : formatEstimathonNumber(value, notation));
	return `[${format(interval.min)}, ${format(interval.max)}]`;
};

const toPercent = (exponent: number) => (exponent - SLIDER_MIN_EXPONENT) / (SLIDER_MAX_EXPONENT - SLIDER_MIN_EXPONENT) * 100;

interface RangeSliderProps {
	interval: Interval,
	disabled: boolean,
	label: string,
	onChange: (interval: Interval) => void,
}

/** A slider with two thumbs on the logarithmic scale from 1e-5 to 1e15 */
const RangeSlider = (props: RangeSliderProps) => {
	const minExponent = createMemo(() => valueToExponent(props.interval.min));
	const maxExponent = createMemo(() => valueToExponent(props.interval.max));

	const handleMinInput = (event: InputEvent & {currentTarget: HTMLInputElement}) => {
		const exponent = Math.min(Number(event.currentTarget.value), maxExponent());
		event.currentTarget.value = String(exponent);
		const min = exponentToValue(exponent);
		props.onChange({min: Math.min(min, props.interval.max), max: props.interval.max});
	};

	const handleMaxInput = (event: InputEvent & {currentTarget: HTMLInputElement}) => {
		const exponent = Math.max(Number(event.currentTarget.value), minExponent());
		event.currentTarget.value = String(exponent);
		const max = exponentToValue(exponent);
		props.onChange({min: props.interval.min, max: Math.max(max, props.interval.min)});
	};

	return (
		<div class={styles.slider}>
			<div class={styles.sliderTrack}>
				<div
					class={styles.sliderRange}
					style={{left: `${toPercent(minExponent())}%`, width: `${toPercent(maxExponent()) - toPercent(minExponent())}%`}}
				/>
				<input
					type="range"
					class={styles.sliderInput}
					min={SLIDER_MIN_EXPONENT}
					max={SLIDER_MAX_EXPONENT}
					step={SLIDER_STEP}
					value={minExponent()}
					// When the thumbs overlap, the one which can move is put on top
					style={{'z-index': minExponent() > (SLIDER_MIN_EXPONENT + SLIDER_MAX_EXPONENT) / 2 ? 2 : 1}}
					disabled={props.disabled}
					aria-label={`${props.label}の最小値`}
					onInput={handleMinInput}
				/>
				<input
					type="range"
					class={styles.sliderInput}
					min={SLIDER_MIN_EXPONENT}
					max={SLIDER_MAX_EXPONENT}
					step={SLIDER_STEP}
					value={maxExponent()}
					style={{'z-index': minExponent() > (SLIDER_MIN_EXPONENT + SLIDER_MAX_EXPONENT) / 2 ? 1 : 2}}
					disabled={props.disabled}
					aria-label={`${props.label}の最大値`}
					onInput={handleMaxInput}
				/>
			</div>
			<div class={styles.sliderTicks}>
				<For each={SLIDER_TICKS}>
					{(tick) => (
						<span class={styles.sliderTick} style={{left: `${toPercent(tick)}%`}}>
							10<sup>{tick}</sup>
						</span>
					)}
				</For>
			</div>
		</div>
	);
};

interface NumberFieldProps {
	label: string,
	value: number,
	notation: NumberNotation,
	disabled: boolean,
	onChange: (value: number) => void,
}

/** A text field for a positive number. The text is kept while it is edited and reformatted when the value changes elsewhere. */
const NumberField = (props: NumberFieldProps) => {
	const [text, setText] = createSignal(formatEstimathonNumber(props.value, props.notation));
	let editing = false;

	createEffect(() => {
		const formatted = formatEstimathonNumber(props.value, props.notation);
		if (!editing) {
			setText(formatted);
		}
	});

	const error = createMemo(() => {
		const value = parseEstimathonNumber(text());
		if (value === null) {
			return '数値を入力してください';
		}
		return value > 0 ? null : '正の数を入力してください';
	});

	return (
		<TextField
			class={styles.numberField}
			size="small"
			label={props.label}
			value={text()}
			disabled={props.disabled}
			error={error() !== null}
			helperText={error() ?? ' '}
			inputProps={{inputMode: 'decimal'}}
			onFocus={() => {
				editing = true;
			}}
			onBlur={() => {
				editing = false;
				setText(formatEstimathonNumber(props.value, props.notation));
			}}
			onChange={(_event, value) => {
				setText(value);
				const parsed = parseEstimathonNumber(value);
				if (parsed !== null && parsed > 0) {
					props.onChange(parsed);
				}
			}}
		/>
	);
};

interface ProblemCardProps {
	problem: EstimathonProblem,
	index: number,
	submitted: Interval | undefined,
	remainingSubmissions: number,
	onSubmit: (problem: EstimathonProblem, interval: Interval) => Promise<void>,
}

const ProblemCard = (props: ProblemCardProps) => {
	const [interval, setCurrentInterval] = createSignal<Interval>(props.submitted ?? DEFAULT_INTERVAL);
	const [notation, setNotation] = createSignal<NumberNotation>('standard');
	const [busy, setBusy] = createSignal(false);
	const [message, setMessage] = createSignal<{severity: 'success' | 'error', text: string} | null>(null);

	const isValid = createMemo(() => isValidInterval(interval()));
	const intervalScore = createMemo(() => (isValid() ? getIntervalScore(interval()) : null));
	const isSameAsSubmitted = createMemo(() => (
		props.submitted !== undefined && props.submitted.min === interval().min && props.submitted.max === interval().max
	));
	const canSubmit = createMemo(() => isValid() && !busy() && props.remainingSubmissions > 0 && !isSameAsSubmitted());

	const handleSubmit = async (event: Event) => {
		event.preventDefault();
		if (!canSubmit()) {
			return;
		}
		setBusy(true);
		setMessage(null);
		try {
			await props.onSubmit(props.problem, interval());
			setMessage({severity: 'success', text: '提出しました'});
		} catch (reason) {
			setMessage({severity: 'error', text: `提出できませんでした: ${String(reason)}`});
		} finally {
			setBusy(false);
		}
	};

	return (
		<section class={`${styles.problem} ${props.submitted ? styles.problemSubmitted : ''}`}>
			<div class={styles.problemHeader}>
				<Typography variant="h5" component="h3">
					{props.index + 1}. {props.problem.title}
				</Typography>
				<Show when={props.submitted} fallback={<Chip label="未提出" size="small"/>}>
					<Chip label="提出済み" color="primary" size="small"/>
				</Show>
			</div>
			<MarkdownWithMath content={props.problem.statement}/>
			<form class={styles.answerForm} onSubmit={handleSubmit}>
				<RangeSlider
					interval={interval()}
					disabled={busy()}
					label={props.problem.title}
					onChange={setCurrentInterval}
				/>
				<div class={styles.inputs}>
					<NumberField
						label="最小値"
						value={interval().min}
						notation={notation()}
						disabled={busy()}
						onChange={(min) => setCurrentInterval((current) => ({...current, min}))}
					/>
					<NumberField
						label="最大値"
						value={interval().max}
						notation={notation()}
						disabled={busy()}
						onChange={(max) => setCurrentInterval((current) => ({...current, max}))}
					/>
					<ToggleButtonGroup
						size="small"
						exclusive
						value={notation()}
						onChange={(_event, value) => {
							if (value === 'standard' || value === 'scientific') {
								setNotation(value);
							}
						}}
					>
						<ToggleButton value="standard">通常表記</ToggleButton>
						<ToggleButton value="scientific">指数表記</ToggleButton>
					</ToggleButtonGroup>
				</div>
				<div class={styles.submitRow}>
					<Typography>
						<Show when={intervalScore() !== null} fallback="最小値は最大値以下の正の数にしてください">
							この区間のスコア: <strong class={styles.intervalScore}>{formatScore(intervalScore() ?? 0)}</strong>
							<span class={styles.formula}> (⌊最大値 / 最小値⌋)</span>
						</Show>
					</Typography>
					<Button type="submit" variant="contained" disabled={!canSubmit()}>
						{props.submitted ? '再提出' : '提出'}
					</Button>
				</div>
			</form>
			<Show when={props.submitted}>
				{(submitted) => (
					<Typography variant="body2">
						提出済みの区間: {formatInterval(submitted(), notation())} (スコア {formatScore(getIntervalScore(submitted()))})
					</Typography>
				)}
			</Show>
			<Show when={message()}>
				{(current) => <Alert severity={current().severity}>{current().text}</Alert>}
			</Show>
		</section>
	);
};

interface ResultsProps {
	configuration: EstimathonConfiguration,
	answers: Record<string, Interval>,
}

const Results = (props: ResultsProps) => {
	const score = createMemo(() => calculateEstimathonScore(props.configuration, props.answers));

	return (
		<Stack spacing={2}>
			<Typography variant="h5" component="h2">結果</Typography>
			<Typography>
				スコア: <strong>{formatScore(score().rawScore)}</strong>
				{' '}= ({props.configuration.baseScore ?? 10} + {formatScore(score().correctSum)}) × 2<sup>{score().missedCount}</sup>
			</Typography>
			<TableContainer component={Paper}>
				<Table size="small">
					<TableHead>
						<TableRow>
							<TableCell>問題</TableCell>
							<TableCell align="right">正解</TableCell>
							<TableCell align="right">提出した区間</TableCell>
							<TableCell>結果</TableCell>
							<TableCell align="right">区間のスコア</TableCell>
						</TableRow>
					</TableHead>
					<TableBody>
						<For each={props.configuration.problems}>
							{(problem, index) => {
								const result = () => score().results[index()];
								return (
									<TableRow>
										<TableCell>{index() + 1}. {problem.title}</TableCell>
										<TableCell align="right">{formatEstimathonNumberAuto(problem.answer)}</TableCell>
										<TableCell align="right">
											<Show when={result()?.interval} fallback="-">
												{(interval) => formatInterval(interval(), 'auto')}
											</Show>
										</TableCell>
										<TableCell>
											<Show
												when={result()?.interval}
												fallback={<Chip size="small" label="未提出"/>}
											>
												<Chip
													size="small"
													label={result()?.isCorrect ? '正解' : '不正解'}
													color={result()?.isCorrect ? 'success' : 'error'}
												/>
											</Show>
										</TableCell>
										<TableCell align="right">{result()?.isCorrect ? formatScore(result()?.intervalScore ?? 0) : '-'}</TableCell>
									</TableRow>
								);
							}}
						</For>
					</TableBody>
				</Table>
			</TableContainer>
			<For each={props.configuration.problems.filter((problem) => problem.explanation)}>
				{(problem) => (
					<div>
						<Typography variant="subtitle1" component="h3">{problem.title} の解説</Typography>
						<MarkdownWithMath content={problem.explanation ?? ''}/>
					</div>
				)}
			</For>
		</Stack>
	);
};

const EstimathonArena = (props: {game: Game, gameId: string}) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);
	const authState = useAuth(getAuth(app));
	const gameId = props.gameId;

	const configuration = createMemo(() => props.game.configuration as EstimathonConfiguration);
	const problems = createMemo(() => configuration().problems ?? []);

	const participation = useParticipation(() => gameId, () => props.game);

	const [now, setNow] = createSignal(Date.now());
	const timer = setInterval(() => setNow(Date.now()), 1000);
	onCleanup(() => clearInterval(timer));

	const [answersData, setAnswersData] = createSignal<UseFireStoreReturn<EstimathonAnswers | null | undefined> | null>(null);
	const [scoreData, setScoreData] = createSignal<UseFireStoreReturn<Score | null | undefined> | null>(null);
	createEffect(() => {
		const uid = authState.data?.uid;
		if (uid) {
			setAnswersData(useFirestore(doc(db, 'games', gameId, 'estimathonAnswers', uid) as DocumentReference<EstimathonAnswers>));
			setScoreData(useFirestore(doc(db, 'games', gameId, 'scores', uid) as DocumentReference<Score>));
		}
	});

	const answers = createMemo((): Record<string, Interval> => {
		const intervals = answersData()?.data?.answers ?? {};
		return Object.fromEntries(Object.entries(intervals).map(([problemId, {min, max}]) => [problemId, {min, max}]));
	});
	const submissionCount = createMemo(() => answersData()?.data?.submissionCount ?? 0);
	const remainingSubmissions = createMemo(() => Math.max(0, configuration().maxSubmissions - submissionCount()));
	const answeredCount = createMemo(() => problems().filter((problem) => answers()[problem.id]).length);
	const optimisticScore = createMemo(() => calculateOptimisticEstimathonScore(configuration(), answers()));

	const handleSubmit = async (problem: EstimathonProblem, interval: Interval) => {
		const uid = authState.data?.uid;
		if (!uid) {
			throw new Error('ログインしてください');
		}
		if (!isValidInterval(interval)) {
			throw new Error('区間が正しくありません');
		}
		if (remainingSubmissions() <= 0) {
			throw new Error('提出回数の上限に達しています');
		}
		const ref = doc(db, 'games', gameId, 'estimathonAnswers', uid);
		const submitted = {min: interval.min, max: interval.max, submittedAt: serverTimestamp()};
		if (answersData()?.data) {
			await updateDoc(ref, {
				[`answers.${problem.id}`]: submitted,
				submissionCount: increment(1),
				lastProblemId: problem.id,
				updatedAt: serverTimestamp(),
			});
		} else {
			await setDoc(ref, {
				athlon: props.game.athlon,
				userId: uid,
				answers: {[problem.id]: submitted},
				submissionCount: 1,
				lastProblemId: problem.id,
				updatedAt: serverTimestamp(),
			});
		}
	};

	const isGameEnded = createMemo(() => props.game.endAt !== null && props.game.endAt.toMillis() <= now());
	const isOver = createMemo(() => participation.isFinished() || isGameEnded());

	// Once the run is over, the score is written to `scores` (it is not written during the run, since it tells whether the intervals are correct).
	// tiebreakScore is the seconds from the start to the last submission.
	let lastWritten: string | null = null;
	createEffect(() => {
		const uid = authState.data?.uid;
		const data = answersData()?.data;
		const startedAt = participation.participation()?.startedAt?.toMillis();
		if (!uid || !isOver() || !data?.updatedAt || startedAt === undefined || scoreData()?.loading !== false) {
			return;
		}
		const {rawScore} = calculateEstimathonScore(configuration(), answers());
		const tiebreakScore = Math.max(0, Math.round((data.updatedAt.toMillis() - startedAt) / 1000));
		const stored = scoreData()?.data;
		if (stored && stored.rawScore === rawScore && stored.tiebreakScore === tiebreakScore) {
			return;
		}
		const key = `${rawScore}/${tiebreakScore}`;
		if (lastWritten === key) {
			return;
		}
		lastWritten = key;
		setDoc(doc(db, 'games', gameId, 'scores', uid), {
			athlon: props.game.athlon,
			rawScore,
			tiebreakScore,
			user: uid,
		}).catch(() => {
			lastWritten = null;
		});
	});

	createEffect(() => {
		if (participation.isPlaying()) {
			setHeaderText(`残り提出回数: ${remainingSubmissions()} / ${configuration().maxSubmissions}`);
		} else {
			setHeaderText('');
		}
	});
	onCleanup(() => setHeaderText(''));

	const status = () => (
		<Paper class={styles.status} variant="outlined">
			<Typography>
				提出回数: <strong>{submissionCount()}</strong> / {configuration().maxSubmissions}
				{' '}(残り {remainingSubmissions()} 回)・提出済みの問題: <strong>{answeredCount()}</strong> / {problems().length}
			</Typography>
			<Typography variant="body2">
				提出した区間がすべて正解を含んでいた場合のスコア: <strong>{formatScore(optimisticScore())}</strong>
				<Show when={answeredCount() < problems().length}> (未提出の問題は不正解として計算)</Show>
			</Typography>
			<Typography variant="body2" color="text.secondary">
				スコアは制限時間の終了後 (または「終了」ボタンを押した後) に計算され、このページを開いているときに記録されます。
			</Typography>
		</Paper>
	);

	return (
		<div class={styles.root}>
			<Show
				when={isGamePublished(props.game, now())}
				fallback={<Alert severity="info">この競技はまだ公開されていません。</Alert>}
			>
				<Show
					when={problems().length > 0}
					fallback={<Alert severity="info">競技開始まで少々お待ちください。</Alert>}
				>
					<ParticipationGate game={props.game} participation={participation}>
						{status()}
						<Show when={answersData()?.data !== undefined}>
							<For each={problems()}>
								{(problem, index) => (
									<ProblemCard
										problem={problem}
										index={index()}
										submitted={answers()[problem.id]}
										remainingSubmissions={remainingSubmissions()}
										onSubmit={handleSubmit}
									/>
								)}
							</For>
						</Show>
					</ParticipationGate>
					<Show when={isOver() && participation.isStarted()}>
						<Results configuration={configuration()} answers={answers()}/>
					</Show>
				</Show>
			</Show>
		</div>
	);
};

const Estimathon = () => {
	const [searchParams] = useSearchParams();
	if (typeof searchParams.gameId !== 'string') {
		throw new PageNotFoundError();
	}

	const gameId = searchParams.gameId;

	const app = useFirebaseApp();
	const db = getFirestore(app);
	const gameRef = doc(db, 'games', gameId) as DocumentReference<Game>;
	const gameData = useFirestore(gameRef);

	setArenaTitle('Estimathon');

	createEffect(() => {
		if (gameData.data === null || gameData.error) {
			throw new PageNotFoundError();
		}
		if (gameData.data && gameData.data.rule.path !== 'gameRules/estimathon') {
			throw new PageNotFoundError();
		}
	});

	return (
		<Doc data={gameData}>
			{(game) => <EstimathonArena game={game} gameId={gameId}/>}
		</Doc>
	);
};

export default Estimathon;
