import {useSearchParams} from '@solidjs/router';
import {
	Alert,
	Button,
	Chip,
	CircularProgress,
	FormControlLabel,
	Link,
	Paper,
	Radio,
	RadioGroup,
	Stack,
	TextField,
	Typography,
} from '@suid/material';
import dayjs from 'dayjs';
import {getAuth} from 'firebase/auth';
import {collection, CollectionReference, deleteDoc, doc, DocumentReference, getFirestore, query, serverTimestamp, setDoc, where} from 'firebase/firestore';
import {getFunctions, httpsCallable} from 'firebase/functions';
import {useAuth, useFirebaseApp, useFirestore} from 'solid-firebase';
import {createEffect, createMemo, createSignal, For, Match, onCleanup, Show, Switch} from 'solid-js';
import styles from './tahoiya.module.css';
import {isGamePublished} from '~/../lib/advent';
import {DEFAULT_MAX_DECOYS, getMeaningId, getRegistrationEndAt, MAX_MEANING_LENGTH, TAHOIYA_POINTS} from '~/../lib/tahoiya';
import Doc from '~/components/Doc';
import Username from '~/components/Username';
import PageNotFoundError from '~/lib/PageNotFoundError';
import {setArenaTitle, setHeaderText} from '~/lib/arenaHeader';
import type {
	Game,
	Score,
	TahoiyaConfiguration,
	TahoiyaGuessView,
	TahoiyaMeaning,
	TahoiyaOverview,
	TahoiyaWord,
	UseFireStoreReturn,
} from '~/lib/schema';

const EXAMPLES = [
	{ruby: 'たほいや', word: 'たほい屋', meaning: '静岡県などで、イノシシなどを追うための番小屋。'},
	{ruby: 'こんぴゅーた', word: 'コンピュータ', meaning: '計算機。特に電子回路を利用して、演算やデータの蓄積・検索・加工などを高速度で行なう電子計算機をいう。'},
	{ruby: 'あんどけんさく', word: 'AND検索', meaning: 'データベースやサーチエンジンで検索をする際の、条件指定の方法の一。'},
];

const formatDateTime = (millis: number) => dayjs(millis).format('M月D日 HH:mm');

const formatRemaining = (millis: number) => {
	const totalSeconds = Math.max(0, Math.floor(millis / 1000));
	const days = Math.floor(totalSeconds / 86400);
	const hours = Math.floor((totalSeconds % 86400) / 3600);
	const minutes = Math.floor((totalSeconds % 3600) / 60);
	const seconds = totalSeconds % 60;
	const pad = (n: number) => n.toString().padStart(2, '0');
	return `${days > 0 ? `${days}日 ` : ''}${hours}:${pad(minutes)}:${pad(seconds)}`;
};

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

const useOwnMeanings = (gameId: string, uid: () => string | undefined) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);
	const [meaningsData, setMeaningsData] = createSignal<UseFireStoreReturn<TahoiyaMeaning[] | null | undefined> | null>(null);
	createEffect(() => {
		const userId = uid();
		if (userId) {
			const meaningsRef = collection(db, 'games', gameId, 'tahoiyaMeanings') as CollectionReference<TahoiyaMeaning>;
			setMeaningsData(useFirestore(query(meaningsRef, where('userId', '==', userId))));
		}
	});
	const meanings = createMemo(() => new Map((meaningsData()?.data ?? []).map((meaning) => [meaning.wordId, meaning.meaning])));
	const loading = createMemo(() => meaningsData() === null || meaningsData()?.loading === true);
	return {meanings, loading};
};

const Examples = () => (
	<Paper class={styles.examples}>
		<Typography variant="h6" component="h3">記入例</Typography>
		<For each={EXAMPLES}>
			{(example) => (
				<div>
					<Typography variant="body1" fontWeight="bold">「{example.ruby} ({example.word})」</Typography>
					<Typography variant="body2">{example.meaning}</Typography>
				</div>
			)}
		</For>
	</Paper>
);

interface WordRegistrationProps {
	word: TahoiyaWord,
	index: number,
	gameId: string,
	uid: string,
	saved: string | undefined,
}

const WordRegistration = (props: WordRegistrationProps) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);

	// null means "not edited", in which case the saved meaning is shown
	const [draft, setDraft] = createSignal<string | null>(null);
	const [busy, setBusy] = createSignal(false);
	const [error, setError] = createSignal<string | null>(null);

	const text = createMemo(() => draft() ?? props.saved ?? '');
	const trimmed = createMemo(() => text().trim());
	const isDirty = createMemo(() => trimmed() !== (props.saved ?? ''));
	const isTooLong = createMemo(() => trimmed().length > MAX_MEANING_LENGTH);

	const meaningRef = () => doc(db, 'games', props.gameId, 'tahoiyaMeanings', getMeaningId(props.uid, props.word.id)) as DocumentReference<TahoiyaMeaning>;

	const handleSave = async (event: Event) => {
		event.preventDefault();
		if (busy() || !isDirty() || isTooLong()) {
			return;
		}
		setBusy(true);
		setError(null);
		try {
			if (trimmed() === '') {
				await deleteDoc(meaningRef());
			} else {
				await setDoc(meaningRef(), {
					userId: props.uid,
					wordId: props.word.id,
					meaning: trimmed(),
					updatedAt: serverTimestamp(),
				});
			}
			setDraft(null);
		} catch (reason) {
			setError(`保存できませんでした: ${errorMessage(reason)}`);
		} finally {
			setBusy(false);
		}
	};

	return (
		<Paper class={styles.word}>
			<form class={styles.wordForm} onSubmit={handleSave}>
				<Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
					<Typography variant="body2" color="text.secondary">第{props.index + 1}問</Typography>
					<Typography variant="h5" component="h3" fontWeight="bold">「{props.word.ruby}」</Typography>
					<Switch>
						<Match when={isDirty() && props.saved !== undefined}>
							<Chip size="small" color="warning" label="未保存の変更あり"/>
						</Match>
						<Match when={props.saved !== undefined}>
							<Chip size="small" color="success" label="登録済み"/>
						</Match>
						<Match when>
							<Chip size="small" label="未登録"/>
						</Match>
					</Switch>
				</Stack>
				<TextField
					multiline
					minRows={2}
					fullWidth
					label="意味"
					placeholder="辞書の語釈のように書いてください"
					value={text()}
					error={isTooLong()}
					helperText={`${trimmed().length} / ${MAX_MEANING_LENGTH} 文字`}
					onChange={(_event, value) => setDraft(value)}
				/>
				<div>
					<Button type="submit" variant="contained" disabled={busy() || !isDirty() || isTooLong()}>
						{trimmed() === '' && props.saved !== undefined ? '登録を取り消す' : '保存する'}
					</Button>
				</div>
				<Show when={error()}>
					<Alert severity="error">{error()}</Alert>
				</Show>
			</form>
		</Paper>
	);
};

const VoterList = (props: {userIds: string[], uid: string}) => (
	<Show
		when={props.userIds.length > 0}
		fallback={<Typography variant="body2" color="text.secondary">投票した人はいません</Typography>}
	>
		<div class={styles.voters}>
			<Typography variant="body2" color="text.secondary">投票した人:</Typography>
			<For each={props.userIds}>
				{(userId) => (
					<span class={userId === props.uid ? styles.ownVoter : ''}>
						<Username userId={userId} size="small"/>
					</span>
				)}
			</For>
		</div>
	</Show>
);

type OverviewWord = TahoiyaOverview['words'][number];

const OverviewWordCard = (props: {word: OverviewWord, index: number, uid: string}) => {
	const ownMeaning = createMemo(() => props.word.meanings.find((meaning) => meaning.userId === props.uid));

	return (
		<Paper class={styles.word}>
			<Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
				<Typography variant="body2" color="text.secondary">第{props.index + 1}問</Typography>
				<Typography variant="h5" component="h3" fontWeight="bold">
					「{props.word.ruby}」<Show when={props.word.word}>({props.word.word})</Show>
				</Typography>
			</Stack>
			<Show when={ownMeaning()}>
				{(meaning) => (
					<Alert severity={meaning().voterIds.length > 0 ? 'success' : 'info'}>
						<Show
							when={meaning().voterIds.length > 0}
							fallback="あなたの意味にはまだ誰も投票していません。"
						>
							<div class={styles.voters}>
								<span>あなたの意味に投票した人 ({meaning().voterIds.length} 人):</span>
								<For each={meaning().voterIds}>
									{(userId) => <Username userId={userId} size="small"/>}
								</For>
							</div>
						</Show>
					</Alert>
				)}
			</Show>
			<ul class={styles.choiceList}>
				<li class={styles.trueChoice}>
					<Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
						<Chip size="small" color="success" label="正しい意味"/>
						<Chip size="small" variant="outlined" label={`${props.word.trueVoterIds.length} 票`}/>
						<Show when={props.word.trueVoterIds.includes(props.uid)}>
							<Chip size="small" color="primary" label="あなたの回答"/>
						</Show>
					</Stack>
					<Typography variant="body2">{props.word.meaning}</Typography>
					<Typography variant="caption" color="text.secondary">
						出典:{' '}
						<Show when={props.word.sourceUrl} fallback={props.word.source}>
							{(url) => (
								<Link href={url()} target="_blank" rel="noopener noreferrer">{props.word.source}</Link>
							)}
						</Show>
					</Typography>
					<VoterList userIds={props.word.trueVoterIds} uid={props.uid}/>
				</li>
				<For
					each={props.word.meanings}
					fallback={<Typography variant="body2" color="text.secondary">登録された意味はありません</Typography>}
				>
					{(meaning) => (
						<li class={meaning.userId === props.uid ? styles.ownChoice : ''}>
							<Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
								<Username userId={meaning.userId} size="small"/>
								<Show when={meaning.userId === props.uid}>
									<Chip size="small" color="secondary" label="あなたの意味"/>
								</Show>
								<Chip size="small" variant="outlined" label={`${meaning.voterIds.length} 票`}/>
								<Show when={meaning.voterIds.includes(props.uid)}>
									<Chip size="small" color="primary" label="あなたの回答"/>
								</Show>
								<Typography variant="caption" color="text.secondary">選択肢として表示: {meaning.exposureCount} 回</Typography>
							</Stack>
							<Typography variant="body2">{meaning.meaning}</Typography>
							<VoterList userIds={meaning.voterIds} uid={props.uid}/>
						</li>
					)}
				</For>
			</ul>
		</Paper>
	);
};

/** All the registered meanings and who picked which choice. Shown after answering, to game admins and after the game ends */
const Overview = (props: {gameId: string, uid: string, isAdminPreview: boolean}) => {
	const app = useFirebaseApp();
	const functions = getFunctions(app);
	const getTahoiyaOverview = httpsCallable<{gameId: string}, TahoiyaOverview>(functions, 'getTahoiyaOverview');

	const [overview, setOverview] = createSignal<TahoiyaOverview | null>(null);
	const [loading, setLoading] = createSignal(false);
	const [error, setError] = createSignal<string | null>(null);

	const load = async () => {
		if (loading()) {
			return;
		}
		setLoading(true);
		setError(null);
		try {
			const result = await getTahoiyaOverview({gameId: props.gameId});
			setOverview(result.data);
		} catch (reason) {
			setError(`読み込めませんでした: ${errorMessage(reason)}`);
		} finally {
			setLoading(false);
		}
	};

	load();

	return (
		<Stack spacing={2}>
			<Stack direction="row" spacing={2} alignItems="center" justifyContent="space-between">
				<Typography variant="h5" component="h2">全参加者の意味と投票</Typography>
				<Button variant="outlined" onClick={load} disabled={loading()}>
					{loading() ? '読み込み中…' : '最新の情報に更新'}
				</Button>
			</Stack>
			<Show when={props.isAdminPreview}>
				<Alert severity="warning">
					競技の管理者として閲覧しています。この情報は回答を送信した参加者にのみ表示されます。
				</Alert>
			</Show>
			<Show when={error()}>
				<Alert severity="error">{error()}</Alert>
			</Show>
			<Show when={overview()} fallback={<Show when={loading()}><CircularProgress/></Show>}>
				{(data) => (
					<>
						<Typography variant="body2">
							回答済みの参加者: {data().answeredCount} 人。投票の状況は回答が送信されるたびに変わります。
						</Typography>
						<For each={data().words}>
							{(word, index) => <OverviewWordCard word={word} index={index()} uid={props.uid}/>}
						</For>
					</>
				)}
			</Show>
		</Stack>
	);
};

const RegistrationPhase = (props: {game: Game, gameId: string, uid: string, registrationEndAt: number, isGameAdmin: boolean}) => {
	const config = createMemo(() => props.game.configuration as TahoiyaConfiguration);
	const {meanings, loading} = useOwnMeanings(props.gameId, () => props.uid);

	return (
		<Stack spacing={3}>
			<Alert severity="info">
				現在は<strong>意味を登録するフェーズ</strong>です ({formatDateTime(props.registrationEndAt)} まで)。
				以下のお題の単語について、文字列だけから意味を推測し、辞書の語釈のような説明文を登録してください。
				登録した意味は、意味を当てるフェーズで他の参加者に誤答の選択肢として出題されます。
				フェーズが終わるまでは何度でも書き換えられます。
			</Alert>
			<Typography variant="body2">
				意味を当てるフェーズでは、正しい意味を選ぶと {TAHOIYA_POINTS} 点、
				あなたの登録した意味を他の参加者が選ぶたびに {TAHOIYA_POINTS} 点が入ります。
				意味を登録しなくても、意味を当てるフェーズには参加できます。
			</Typography>
			<Examples/>
			<Show when={!loading()} fallback={<CircularProgress/>}>
				<For each={config().words}>
					{(word, index) => (
						<WordRegistration
							word={word}
							index={index()}
							gameId={props.gameId}
							uid={props.uid}
							saved={meanings().get(word.id)}
						/>
					)}
				</For>
			</Show>
			<Show when={props.isGameAdmin}>
				<Overview gameId={props.gameId} uid={props.uid} isAdminPreview/>
			</Show>
		</Stack>
	);
};

const AnsweringForm = (props: {view: Extract<TahoiyaGuessView, {status: 'answering'}>, onSubmit: (answers: number[]) => Promise<void>}) => {
	const [answers, setAnswers] = createSignal<(number | null)[]>(props.view.questions.map(() => null));
	const [busy, setBusy] = createSignal(false);
	const isComplete = createMemo(() => answers().every((answer) => answer !== null));

	const handleSubmit = async (event: Event) => {
		event.preventDefault();
		if (!isComplete() || busy()) {
			return;
		}
		if (!confirm('この回答で送信します。送信後は回答を変更できません。よろしいですか？')) {
			return;
		}
		setBusy(true);
		try {
			await props.onSubmit(answers() as number[]);
		} finally {
			setBusy(false);
		}
	};

	return (
		<form class={styles.questions} onSubmit={handleSubmit}>
			<For each={props.view.questions}>
				{(question, index) => (
					<Paper class={styles.word}>
						<Stack direction="row" spacing={1} alignItems="center">
							<Typography variant="body2" color="text.secondary">第{index() + 1}問</Typography>
							<Typography variant="h5" component="h3" fontWeight="bold">「{question.ruby}」</Typography>
						</Stack>
						<RadioGroup
							value={answers()[index()]?.toString() ?? ''}
							onChange={(_event, value) => {
								setAnswers((previous) => previous.map((answer, i) => (i === index() ? Number.parseInt(value) : answer)));
							}}
						>
							<For each={question.choices}>
								{(choice, choiceIndex) => (
									<FormControlLabel
										class={styles.choice}
										value={choiceIndex().toString()}
										control={<Radio/>}
										label={choice}
									/>
								)}
							</For>
						</RadioGroup>
					</Paper>
				)}
			</For>
			<div>
				<Button type="submit" variant="contained" size="large" disabled={!isComplete() || busy()}>
					{busy() ? '送信中…' : '回答を送信する'}
				</Button>
			</div>
		</form>
	);
};

interface ResultsProps {
	view: Extract<TahoiyaGuessView, {status: 'answered'}>,
	ownMeanings: Map<string, string>,
	scoreData: UseFireStoreReturn<Score | null | undefined> | null,
}

const Results = (props: ResultsProps) => (
	<Stack spacing={3}>
		<Paper class={styles.summary}>
			<Typography variant="body1">
				正解数: <strong>{props.view.correctCount}</strong> / {props.view.results.length}
			</Typography>
			<Typography variant="body1">
				あなたの意味が選ばれた回数: <strong>{props.view.pickedCount}</strong> 回 (回答送信時点)
			</Typography>
			<Doc data={props.scoreData} fallback={<span/>}>
				{(score) => (
					<Typography variant="h5" component="p">現在の素点: <strong>{score.rawScore}</strong> 点</Typography>
				)}
			</Doc>
			<Typography variant="caption">
				他の参加者があなたの意味を選ぶと、素点はこれからも増えていきます。
			</Typography>
		</Paper>
		<For each={props.view.results}>
			{(result, index) => {
				const isCorrect = () => result.choices[result.answer]?.userId === null;
				return (
					<Paper class={`${styles.word} ${isCorrect() ? styles.correct : styles.wrong}`}>
						<Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
							<Typography variant="body2" color="text.secondary">第{index() + 1}問</Typography>
							<Typography variant="h5" component="h3" fontWeight="bold">
								「{result.ruby}」({result.word})
							</Typography>
							<Chip size="small" color={isCorrect() ? 'success' : 'error'} label={isCorrect() ? '正解' : '不正解'}/>
						</Stack>
						<div>
							<Typography variant="body1">{result.meaning}</Typography>
							<Typography variant="body2" color="text.secondary">
								出典:{' '}
								<Show when={result.sourceUrl} fallback={result.source}>
									{(url) => (
										<Link href={url()} target="_blank" rel="noopener noreferrer">{result.source}</Link>
									)}
								</Show>
							</Typography>
						</div>
						<ul class={styles.choiceList}>
							<For each={result.choices}>
								{(choice, choiceIndex) => (
									<li class={choice.userId === null ? styles.trueChoice : ''}>
										<Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
											<Show when={choiceIndex() === result.answer}>
												<Chip size="small" color="primary" label="あなたの回答"/>
											</Show>
											<Show
												when={choice.userId}
												fallback={<Chip size="small" color="success" label="正しい意味"/>}
											>
												{(userId) => <Username userId={userId()} size="small"/>}
											</Show>
										</Stack>
										<Typography variant="body2">{choice.text}</Typography>
									</li>
								)}
							</For>
						</ul>
						<Show when={props.ownMeanings.get(result.wordId)}>
							{(meaning) => (
								<Typography variant="body2" color="text.secondary">あなたが登録した意味: {meaning()}</Typography>
							)}
						</Show>
					</Paper>
				);
			}}
		</For>
	</Stack>
);

const GuessPhase = (props: {game: Game, gameId: string, uid: string, isEnded: boolean, isGameAdmin: boolean}) => {
	const app = useFirebaseApp();
	const db = getFirestore(app);
	const functions = getFunctions(app);
	const getTahoiyaGuess = httpsCallable<{gameId: string, create: boolean}, TahoiyaGuessView | null>(functions, 'getTahoiyaGuess');
	const submitTahoiyaGuess = httpsCallable<{gameId: string, answers: number[]}, TahoiyaGuessView>(functions, 'submitTahoiyaGuess');

	const config = createMemo(() => props.game.configuration as TahoiyaConfiguration);
	const {meanings} = useOwnMeanings(props.gameId, () => props.uid);
	const scoreData = useFirestore(doc(db, 'games', props.gameId, 'scores', props.uid) as DocumentReference<Score>);

	const [view, setView] = createSignal<TahoiyaGuessView | null>(null);
	const [loading, setLoading] = createSignal(true);
	const [busy, setBusy] = createSignal(false);
	const [error, setError] = createSignal<string | null>(null);

	// The overview is (re)loaded whenever the status of the caller changes, e.g. right after answering
	const overviewKey = createMemo(() => {
		if (loading()) {
			return null;
		}
		const status = view()?.status ?? 'none';
		return status === 'answered' || props.isGameAdmin || props.isEnded ? status : null;
	});

	const load = async (create: boolean) => {
		setError(null);
		try {
			const result = await getTahoiyaGuess({gameId: props.gameId, create});
			setView(result.data);
		} catch (reason) {
			setError(`読み込めませんでした: ${errorMessage(reason)}`);
		}
	};

	load(false).finally(() => setLoading(false));

	const handleStart = async () => {
		if (busy()) {
			return;
		}
		setBusy(true);
		await load(true);
		setBusy(false);
	};

	const handleSubmit = async (answers: number[]) => {
		setError(null);
		try {
			const result = await submitTahoiyaGuess({gameId: props.gameId, answers});
			setView(result.data);
			window.scrollTo({top: 0});
		} catch (reason) {
			setError(`送信できませんでした: ${errorMessage(reason)}`);
		}
	};

	return (
		<Stack spacing={3}>
			<Show when={error()}>
				<Alert severity="error">{error()}</Alert>
			</Show>
			<Switch>
				<Match when={loading()}>
					<CircularProgress/>
				</Match>
				<Match when={view()?.status === 'answered' ? view() as Extract<TahoiyaGuessView, {status: 'answered'}> : null}>
					{(answered) => <Results view={answered()} ownMeanings={meanings()} scoreData={scoreData}/>}
				</Match>
				<Match when={view()?.status === 'answering' ? view() as Extract<TahoiyaGuessView, {status: 'answering'}> : null}>
					{(answering) => (
						<>
							<Alert severity="info">
								それぞれの単語について、正しいと思う意味を選んでください。
								すべての単語を選んでから送信すると、その場で採点されます。
							</Alert>
							<AnsweringForm view={answering()} onSubmit={handleSubmit}/>
						</>
					)}
				</Match>
				<Match when={props.isEnded}>
					<Alert severity="info">この競技は終了しました。</Alert>
				</Match>
				<Match when>
					<Paper class={styles.start}>
						<Typography variant="h5" component="h2">意味を当てるフェーズ</Typography>
						<Typography>
							お題の単語 {config().words.length} 個について、
							正しい意味と他の参加者が登録した意味 (最大 {config().maxDecoys ?? DEFAULT_MAX_DECOYS} 個) がシャッフルされて表示されます。
							正しい意味を選ぶと 1 問につき {TAHOIYA_POINTS} 点、あなたが登録した意味を他の参加者が選ぶたびに {TAHOIYA_POINTS} 点が入ります。
						</Typography>
						<Typography variant="body2">
							回答できるのは 1 回だけです。回答を始めると出題される選択肢が確定します。時間制限はありません。
						</Typography>
						<div>
							<Button variant="contained" size="large" onClick={handleStart} disabled={busy()}>
								{busy() ? '準備中…' : '回答を始める'}
							</Button>
						</div>
					</Paper>
				</Match>
			</Switch>
			<Show when={overviewKey()} keyed>
				{(status) => (
					<Overview gameId={props.gameId} uid={props.uid} isAdminPreview={status !== 'answered' && !props.isEnded}/>
				)}
			</Show>
		</Stack>
	);
};

const TahoiyaArena = (props: {game: Game, gameId: string}) => {
	const app = useFirebaseApp();
	const authState = useAuth(getAuth(app));

	const [now, setNow] = createSignal(Date.now());
	const timer = setInterval(() => setNow(Date.now()), 1000);
	onCleanup(() => clearInterval(timer));

	const config = createMemo(() => props.game.configuration as TahoiyaConfiguration);
	const registrationEndAt = createMemo(() => getRegistrationEndAt(config()));
	const isReady = createMemo(() => registrationEndAt() !== null && (config().words?.length ?? 0) > 0);
	const isRegistration = createMemo(() => {
		const endAt = registrationEndAt();
		return endAt !== null && now() < endAt;
	});
	const isEnded = createMemo(() => Boolean(props.game.endAt && props.game.endAt.toMillis() <= now()));
	const isGameAdmin = createMemo(() => {
		const uid = authState.data?.uid;
		return uid !== undefined && (props.game.admins ?? []).includes(uid);
	});

	createEffect(() => {
		const endAt = registrationEndAt();
		if (!isReady() || endAt === null) {
			setHeaderText('');
		} else if (isRegistration()) {
			setHeaderText(`意味登録フェーズ 残り ${formatRemaining(endAt - now())}`);
		} else {
			setHeaderText(isEnded() ? '終了' : '意味当てフェーズ');
		}
	});
	onCleanup(() => setHeaderText(''));

	return (
		<div class={styles.root}>
			<Switch>
				<Match when={!isReady()}>
					<Alert severity="info">競技開始まで少々お待ちください。</Alert>
				</Match>
				<Match when={!authState.loading && !authState.data}>
					<Alert severity="info">競技に参加するにはログインしてください。</Alert>
				</Match>
				<Match when={authState.data?.uid}>
					{(uid) => (
						<Switch>
							<Match when={isRegistration()}>
								<RegistrationPhase
									game={props.game}
									gameId={props.gameId}
									uid={uid()}
									registrationEndAt={registrationEndAt() as number}
									isGameAdmin={isGameAdmin()}
								/>
							</Match>
							<Match when={!isGamePublished(props.game, now())}>
								<Alert severity="info">この競技はまだ公開されていません。</Alert>
							</Match>
							<Match when>
								<GuessPhase game={props.game} gameId={props.gameId} uid={uid()} isEnded={isEnded()} isGameAdmin={isGameAdmin()}/>
							</Match>
						</Switch>
					)}
				</Match>
			</Switch>
		</div>
	);
};

const Tahoiya = () => {
	const [searchParams] = useSearchParams();
	if (typeof searchParams.gameId !== 'string') {
		throw new PageNotFoundError();
	}

	const gameId = searchParams.gameId;

	const app = useFirebaseApp();
	const db = getFirestore(app);
	const gameRef = doc(db, 'games', gameId) as DocumentReference<Game>;
	const gameData = useFirestore(gameRef);

	setArenaTitle('たほいや');

	createEffect(() => {
		if (gameData.data === null || gameData.error) {
			throw new PageNotFoundError();
		}
		if (gameData.data && gameData.data.rule.path !== 'gameRules/tahoiya') {
			throw new PageNotFoundError();
		}
	});

	return (
		<Doc data={gameData}>
			{(game) => <TahoiyaArena game={game} gameId={gameId}/>}
		</Doc>
	);
};

export default Tahoiya;
