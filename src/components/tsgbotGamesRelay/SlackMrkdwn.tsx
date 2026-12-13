import {For, JSX, Match, Show, Switch} from 'solid-js';
import styles from './SlackChat.module.css';

// A renderer of the subset of Slack mrkdwn used by the bots

interface EmojiProps {
	name: string,
	emojis: Record<string, string>,
}

export const Emoji = (props: EmojiProps) => {
	const value = () => props.emojis[props.name];
	return (
		<Switch fallback={<span>:{props.name}:</span>}>
			<Match when={value()?.startsWith('http')}>
				<img class={styles.emoji} src={value()} alt={`:${props.name}:`} title={`:${props.name}:`}/>
			</Match>
			<Match when={value()}>
				<span class={styles.emojiText} title={`:${props.name}:`}>{value()}</span>
			</Match>
		</Switch>
	);
};

type Token =
	{type: 'text', text: string} |
	{type: 'code', text: string} |
	{type: 'link', url: string, label: string} |
	{type: 'mention', user: string} |
	{type: 'emoji', name: string} |
	{type: 'bold' | 'italic' | 'strike', text: string};

const INLINE_PATTERN = new RegExp([
	'`(?<code>[^`\\n]+)`',
	'<(?<linkUrl>https?:[^>|]+)\\|(?<linkLabel>[^>]+)>',
	'<(?<bareUrl>https?:[^>]+)>',
	'<@(?<mention>[^>]+)>',
	':(?<emoji>[\\w+\'-]+):',
	'\\*(?<bold>[^*\\n]+)\\*',
	'(?<![\\w:])_(?<italic>[^_\\n]+)_(?![\\w:])',
	'~(?<strike>[^~\\n]+)~',
].join('|'), 'g');

export const tokenizeMrkdwn = (text: string): Token[] => {
	const tokens: Token[] = [];
	let last = 0;
	for (const match of text.matchAll(INLINE_PATTERN)) {
		const index = match.index ?? 0;
		if (index > last) {
			tokens.push({type: 'text', text: text.slice(last, index)});
		}
		const {code, linkUrl, linkLabel, bareUrl, mention, emoji, bold, italic, strike} = match.groups ?? {};
		if (code !== undefined) {
			tokens.push({type: 'code', text: code});
		} else if (linkUrl !== undefined) {
			tokens.push({type: 'link', url: linkUrl, label: linkLabel});
		} else if (bareUrl !== undefined) {
			tokens.push({type: 'link', url: bareUrl, label: bareUrl});
		} else if (mention !== undefined) {
			tokens.push({type: 'mention', user: mention});
		} else if (emoji !== undefined) {
			tokens.push({type: 'emoji', name: emoji});
		} else if (bold !== undefined) {
			tokens.push({type: 'bold', text: bold});
		} else if (italic !== undefined) {
			tokens.push({type: 'italic', text: italic});
		} else if (strike !== undefined) {
			tokens.push({type: 'strike', text: strike});
		}
		last = index + match[0].length;
	}
	if (last < text.length) {
		tokens.push({type: 'text', text: text.slice(last)});
	}
	return tokens;
};

interface InlineProps {
	text: string,
	emojis: Record<string, string>,
	userName: string,
}

const Inline = (props: InlineProps): JSX.Element => (
	<For each={tokenizeMrkdwn(props.text)}>
		{(token) => (
			<Switch>
				<Match when={token.type === 'text' && token}>
					{(t) => t().text}
				</Match>
				<Match when={token.type === 'code' && token}>
					{(t) => <code class={styles.inlineCode}>{t().text}</code>}
				</Match>
				<Match when={token.type === 'link' && token}>
					{(t) => <a href={t().url} target="_blank" rel="noopener noreferrer">{t().label}</a>}
				</Match>
				<Match when={token.type === 'mention' && token}>
					{(t) => <span class={styles.mention}>@{t().user === 'me' ? props.userName : t().user}</span>}
				</Match>
				<Match when={token.type === 'emoji' && token}>
					{(t) => <Emoji name={t().name} emojis={props.emojis}/>}
				</Match>
				<Match when={token.type === 'bold' && token}>
					{(t) => <strong><Inline text={t().text} emojis={props.emojis} userName={props.userName}/></strong>}
				</Match>
				<Match when={token.type === 'italic' && token}>
					{(t) => <em><Inline text={t().text} emojis={props.emojis} userName={props.userName}/></em>}
				</Match>
				<Match when={token.type === 'strike' && token}>
					{(t) => <s><Inline text={t().text} emojis={props.emojis} userName={props.userName}/></s>}
				</Match>
			</Switch>
		)}
	</For>
);

type Block = {type: 'code', text: string} | {type: 'quote', lines: string[]} | {type: 'lines', lines: string[]};

export const splitMrkdwnBlocks = (text: string): Block[] => {
	const blocks: Block[] = [];
	// Odd elements are the contents of code blocks
	// eslint-disable-next-line prefer-named-capture-group
	const parts = text.split(/```([\s\S]*?)```/);
	for (const [index, part] of parts.entries()) {
		if (index % 2 === 1) {
			blocks.push({type: 'code', text: part.replace(/^\n/, '')});
			continue;
		}
		if (part === '') {
			continue;
		}
		for (const line of part.replace(/^\n/, '').replace(/\n$/, '').split('\n')) {
			const quote = line.match(/^(?:>|&gt;) ?(?<content>.*)$/);
			const type = quote ? 'quote' : 'lines';
			const content = quote?.groups?.content ?? line;
			const lastBlock = blocks[blocks.length - 1];
			if (lastBlock && lastBlock.type === type) {
				lastBlock.lines.push(content);
			} else {
				blocks.push({type, lines: [content]});
			}
		}
	}
	return blocks;
};

interface Props {
	text: string,
	emojis: Record<string, string>,
	userName: string,
}

const SlackMrkdwn = (props: Props) => (
	<div class={styles.mrkdwn}>
		<For each={splitMrkdwnBlocks(props.text)}>
			{(block) => (
				<Switch>
					<Match when={block.type === 'code' && block}>
						{(b) => <pre class={styles.codeBlock}>{b().text}</pre>}
					</Match>
					<Match when={block.type === 'quote' && block}>
						{(b) => (
							<blockquote class={styles.quote}>
								<For each={b().lines}>
									{(line, i) => (
										<>
											<Show when={i() > 0}><br/></Show>
											<Inline text={line} emojis={props.emojis} userName={props.userName}/>
										</>
									)}
								</For>
							</blockquote>
						)}
					</Match>
					<Match when={block.type === 'lines' && block}>
						{(b) => (
							<div>
								<For each={b().lines}>
									{(line, i) => (
										<>
											<Show when={i() > 0}><br/></Show>
											<Inline text={line} emojis={props.emojis} userName={props.userName}/>
										</>
									)}
								</For>
							</div>
						)}
					</Match>
				</Switch>
			)}
		</For>
	</div>
);

export default SlackMrkdwn;
