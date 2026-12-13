import {Avatar, Button, TextField} from '@suid/material';
import {createEffect, createSignal, For, Match, on, Show, Switch} from 'solid-js';
import RicochetBoard from './RicochetBoard';
import ShogiBoard from './ShogiBoard';
import styles from './SlackChat.module.css';
import SlackMrkdwn, {Emoji} from './SlackMrkdwn';
import type {ChatEntry} from '~/../lib/tsgbotGamesRelay';

const formatOffset = (ms: number) => {
	const seconds = Math.max(0, Math.floor(ms / 1000));
	return `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, '0')}`;
};

interface Props {
	entries: ChatEntry[],
	emojis: Record<string, string>,
	botName: string,
	botIcon: string,
	userName: string,
	userIcon: string,

	/** Whether the participant can post */
	canPost: boolean,
	placeholder?: string,
	onPost: (text: string) => void,
}

const BotIcon = (props: {icon: string, emojis: Record<string, string>}) => {
	const emojiName = () => props.icon.match(/^:(?<name>[\w+'-]+):$/)?.groups?.name;
	return (
		<Show
			when={emojiName()}
			fallback={<img class={styles.avatarImage} src={props.icon} alt=""/>}
		>
			{(name) => (
				<span class={styles.avatarEmoji}>
					<Emoji name={name()} emojis={props.emojis}/>
				</span>
			)}
		</Show>
	);
};

/** A chat in the style of a Slack thread */
const SlackChat = (props: Props) => {
	const [input, setInput] = createSignal('');
	let listRef: HTMLDivElement | undefined;
	let inputRef: HTMLInputElement | undefined;

	// Follow the latest message
	createEffect(on(() => props.entries.length, () => {
		queueMicrotask(() => {
			if (listRef) {
				listRef.scrollTop = listRef.scrollHeight;
			}
		});
	}));

	createEffect(on(() => props.canPost, (canPost) => {
		if (canPost) {
			queueMicrotask(() => inputRef?.focus());
		}
	}));

	const submit = (event: Event) => {
		event.preventDefault();
		const text = input().trim();
		if (text === '' || !props.canPost) {
			return;
		}
		props.onPost(text);
		setInput('');
	};

	return (
		<div class={styles.chat}>
			<div class={styles.messages} ref={listRef} aria-live="polite">
				<For each={props.entries}>
					{(entry) => (
						<div class={styles.message} classList={{[styles.system]: entry.kind === 'system'}}>
							<div class={styles.avatar}>
								<Switch>
									<Match when={entry.kind === 'user'}>
										<Avatar src={props.userIcon} alt="" sx={{width: 36, height: 36}} variant="rounded"/>
									</Match>
									<Match when={entry.kind === 'bot'}>
										<BotIcon icon={props.botIcon} emojis={props.emojis}/>
									</Match>
								</Switch>
							</div>
							<div class={styles.body}>
								<Show when={entry.kind !== 'system'}>
									<div class={styles.header}>
										<span class={styles.name}>{entry.kind === 'user' ? props.userName : props.botName}</span>
										<Show when={entry.kind === 'bot'}><span class={styles.appBadge}>APP</span></Show>
										<span class={styles.time}>{formatOffset(entry.at)}</span>
									</div>
								</Show>
								<Show when={entry.message.text !== ''}>
									<SlackMrkdwn text={entry.message.text} emojis={props.emojis} userName={props.userName}/>
								</Show>
								<For each={entry.message.images ?? []}>
									{(image) => <img class={styles.image} src={image.url} alt={image.alt ?? ''} loading="lazy"/>}
								</For>
								<Switch>
									<Match when={entry.message.attachment?.type === 'ricochet-robots' && entry.message.attachment}>
										{(view) => <RicochetBoard view={view() as Parameters<typeof RicochetBoard>[0]['view']}/>}
									</Match>
									<Match when={entry.message.attachment?.type === 'shogi' && entry.message.attachment}>
										{(view) => <ShogiBoard view={view() as Parameters<typeof ShogiBoard>[0]['view']}/>}
									</Match>
								</Switch>
								<Show when={entry.reactions.length > 0}>
									<div class={styles.reactions}>
										<For each={entry.reactions}>
											{(reaction) => (
												<span class={styles.reaction}>
													<Emoji name={reaction} emojis={props.emojis}/>
													<span>1</span>
												</span>
											)}
										</For>
									</div>
								</Show>
							</div>
						</div>
					)}
				</For>
			</div>
			<form class={styles.composer} onSubmit={submit}>
				<TextField
					inputRef={(el) => {
						inputRef = el;
					}}
					value={input()}
					onChange={(_event, value) => setInput(value)}
					placeholder={props.placeholder ?? 'メッセージを送信'}
					disabled={!props.canPost}
					size="small"
					fullWidth
					autoComplete="off"
					inputProps={{'aria-label': 'メッセージ'}}
				/>
				<Button type="submit" variant="contained" disabled={!props.canPost || input().trim() === ''}>
					送信
				</Button>
			</form>
		</div>
	);
};

export default SlackChat;
